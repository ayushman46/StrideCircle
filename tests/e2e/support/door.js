import { createServer, request } from 'node:http'
import { connect } from 'node:net'

/**
 * A proxy for the browsers that cannot be told where a host name lives (Firefox, WebKit). The brands' real names lead
 * to our fake, this machine's own address leads to itself, and every other address on the internet is refused.
 */
export async function startDoor({ hosts, securePort }) {
  const sockets = new Set()
  const keep = (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    return socket
  }

  // Plain http comes as a whole address. Only our own site is ever fetched this way.
  const server = createServer((req, res) => {
    const url = URL.canParse(req.url) ? new URL(req.url) : null
    if (url?.protocol !== 'http:' || url.hostname !== '127.0.0.1') return res.writeHead(502).end()
    const headers = { ...req.headers, ...(req.headers.cookie && { cookie: req.headers.cookie.replace(/(^|; )door-/g, '$1__Host-') }) }
    const out = request({
      host: '127.0.0.1', port: url.port, path: `${url.pathname}${url.search}`, method: req.method, headers,
    }, (back) => {
      // Chromium and Firefox take a Secure cookie from this machine's own address over plain http. WebKit does not. A
      // name with __Host- needs Secure, so it has another name inside the browser.
      const cookies = back.headers['set-cookie']?.map((cookie) => cookie.replace(/; Secure(?=;|$)/i, '').replace(/^__Host-/, 'door-'))
      res.writeHead(back.statusCode, cookies ? { ...back.headers, 'set-cookie': cookies } : back.headers)
      back.pipe(res)
    })
    out.on('error', () => res.destroy())
    req.on('error', () => out.destroy())
    return req.pipe(out)
  })

  // https asks for a tunnel to a host by name.
  server.on('connect', (req, socket, head) => {
    keep(socket)
    // A browser may drop a tunnel at any moment, also one that was refused. That is never an error of the test.
    let out = null
    socket.on('error', () => out?.destroy())
    const [host, port] = req.url.split(':')
    const to = hosts.includes(host) && port === '443' ? securePort : host === '127.0.0.1' ? Number(port) : null
    if (!to) return socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    out = keep(connect(to, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      out.write(head)
      out.pipe(socket)
      socket.pipe(out)
    }))
    out.on('error', () => socket.destroy())
    return undefined
  })

  server.on('clientError', (error, socket) => socket.destroy())

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return {
    server: `http://127.0.0.1:${server.address().port}`,
    stop: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy()
      server.close(resolve)
      server.closeAllConnections()
    }),
  }
}
