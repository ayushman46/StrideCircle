// A very small Postgres client, so that these tests need no driver package: start-up, the three password
// methods a local or CI Postgres asks for (clear, md5, SCRAM-SHA-256) and the simple query protocol. Text results only.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import net from 'node:net'

const frame = (type, body) => {
  const head = Buffer.alloc(5)
  head.write(type)
  head.writeInt32BE(4 + body.length, 1)
  return Buffer.concat([head, body])
}
const hmac = (key, words) => createHmac('sha256', key).update(words).digest()

const cstr = (buf, at) => { const end = buf.indexOf(0, at); return [buf.toString('utf8', at, end), end + 1] }

export class Conn {
  static connect({ host = '127.0.0.1', port, user = 'postgres', password = '', database }) {
    return new Promise((resolve, reject) => {
      const conn = new Conn()
      const sock = net.connect({ host, port })
      conn.sock = sock
      conn.login = { user, password }
      conn.buf = Buffer.alloc(0)
      conn.waiting = null
      conn.dead = null
      conn.ready = { resolve: () => resolve(conn), reject }
      sock.on('connect', () => {
        const params = Buffer.from(`user\0${user}\0database\0${database}\0client_encoding\0UTF8\0\0`)
        const head = Buffer.alloc(8)
        head.writeInt32BE(8 + params.length, 0)
        head.writeInt32BE(196608, 4)
        sock.write(Buffer.concat([head, params]))
      })
      sock.on('data', (chunk) => { conn.buf = Buffer.concat([conn.buf, chunk]); conn.read() })
      const fail = (error) => {
        if (conn.dead) return
        conn.dead = Object.assign(new Error(error?.message ?? 'connection closed'), { code: 'CONN' })
        conn.ready?.reject(conn.dead); conn.ready = null
        conn.waiting?.reject(conn.pendingError ?? conn.dead); conn.waiting = null
      }
      sock.on('error', fail)
      sock.on('close', () => fail())
    })
  }

  read() {
    while (this.buf.length >= 5) {
      const type = String.fromCharCode(this.buf[0])
      const len = this.buf.readInt32BE(1)
      if (this.buf.length < 1 + len) return
      const body = this.buf.subarray(5, 1 + len)
      this.buf = this.buf.subarray(1 + len)
      this.message(type, body)
    }
  }

  message(type, body) {
    if (type === 'R') return this.authenticate(body)
    if (type === 'T') {
      const n = body.readInt16BE(0); let at = 2; this.fields = []
      for (let i = 0; i < n; i += 1) { const [name, next] = cstr(body, at); this.fields.push(name); at = next + 18 }
      this.rows = []
    } else if (type === 'D') {
      const n = body.readInt16BE(0); let at = 2; const row = {}
      for (let i = 0; i < n; i += 1) {
        const len = body.readInt32BE(at); at += 4
        if (len < 0) row[this.fields[i]] = null
        else { row[this.fields[i]] = body.toString('utf8', at, at + len); at += len }
      }
      this.rows.push(row)
    } else if (type === 'C') {
      const [tag] = cstr(body, 0)
      this.results.push({ rows: this.rows ?? [], tag }); this.rows = null
    } else if (type === 'E') {
      const fields = {}; let at = 0
      while (body[at] !== 0) { const key = String.fromCharCode(body[at]); const [value, next] = cstr(body, at + 1); fields[key] = value; at = next }
      const error = Object.assign(new Error(fields.M), { code: fields.C, detail: fields.D ?? null, hint: fields.H ?? null, severity: fields.S })
      if (this.ready) { this.ready.reject(error); this.ready = null } else this.pendingError ??= error
    } else if (type === 'Z') {
      this.txn = String.fromCharCode(body[0])
      if (this.ready) { this.ready.resolve(); this.ready = null; return }
      const waiting = this.waiting; this.waiting = null
      const error = this.pendingError; this.pendingError = null
      if (waiting) error ? waiting.reject(error) : waiting.resolve(this.results)
    }
  }

  authenticate(body) {
    const kind = body.readInt32BE(0)
    const { user, password } = this.login
    if (kind === 0) return
    if (kind === 3) return this.sock.write(frame('p', Buffer.from(`${password}\0`)))
    if (kind === 5) {
      const md5 = (value) => createHash('md5').update(value).digest('hex')
      return this.sock.write(frame('p', Buffer.from(`md5${md5(Buffer.concat([Buffer.from(md5(password + user)), body.subarray(4, 8)]))}\0`)))
    }
    if (kind === 10) {
      this.scram = { nonce: randomBytes(18).toString('base64') }
      const first = Buffer.from(`n,,n=,r=${this.scram.nonce}`)
      const size = Buffer.alloc(4)
      size.writeInt32BE(first.length)
      return this.sock.write(frame('p', Buffer.concat([Buffer.from('SCRAM-SHA-256\0'), size, first])))
    }
    if (kind === 11) {
      const serverFirst = body.toString('utf8', 4)
      const parts = Object.fromEntries(serverFirst.split(',').map((part) => [part[0], part.slice(2)]))
      const salted = pbkdf2Sync(password.normalize('NFKC'), Buffer.from(parts.s, 'base64'), Number(parts.i), 32, 'sha256')
      const clientKey = hmac(salted, 'Client Key')
      const bare = `c=biws,r=${parts.r}`
      const signature = hmac(createHash('sha256').update(clientKey).digest(), `n=,r=${this.scram.nonce},${serverFirst},${bare}`)
      const proof = Buffer.from(clientKey.map((byte, index) => byte ^ signature[index])).toString('base64')
      return this.sock.write(frame('p', Buffer.from(`${bare},p=${proof}`)))
    }
    if (kind === 12) return // the server's own proof: on this machine we take its word
    this.sock.destroy(new Error(`Postgres asks for a way of signing in (${kind}) that this client does not know`))
  }

  /** Every statement's result. Rejects with the first error, whose `code` is the SQLSTATE, or CONN when the link broke. */
  query(sql) {
    if (this.dead) return Promise.reject(this.dead)
    if (this.waiting) return Promise.reject(new Error('busy'))
    return new Promise((resolve, reject) => {
      this.results = []; this.rows = null; this.pendingError = null
      this.waiting = { resolve, reject }
      this.sock.write(frame('Q', Buffer.from(`${sql}\0`)))
    })
  }

  end() { this.sock.destroy() }
}

/** At most `max` connections to one database. */
const IDLE_MS = 500
export const createPool = (options, max = 4) => {
  const idle = []; const queue = []; let open = 0; let closed = false
  const acquire = async () => {
    for (;;) {
      const conn = idle.pop()
      if (!conn) break
      clearTimeout(conn.idleTimer)
      if (!conn.dead) return conn
      open -= 1
    }
    if (open < max) {
      open += 1
      try { return await Conn.connect(options) } catch (error) { open -= 1; throw error }
    }
    return new Promise((resolve, reject) => queue.push({ resolve, reject }))
  }
  const release = (conn) => {
    if (conn.dead || closed) { conn.end(); open -= 1; const next = queue.shift(); if (next) acquire().then(next.resolve, next.reject); return }
    const next = queue.shift()
    if (next) { next.resolve(conn); return }
    idle.push(conn)
    // An idle link is closed after a moment, so hundreds of test databases do not use up the server's connections.
    conn.idleTimer = setTimeout(() => { const at = idle.indexOf(conn); if (at >= 0) { idle.splice(at, 1); conn.end(); open -= 1 } }, IDLE_MS)
  }
  return {
    async use(work) { const conn = await acquire(); try { return await work(conn) } finally { release(conn) } },
    async query(sql) { return this.use((conn) => conn.query(sql)) },
    close() { closed = true; for (const conn of idle.splice(0)) conn.end(); for (const next of queue.splice(0)) next.reject(Object.assign(new Error('closed'), { code: 'CONN' })) },
  }
}
