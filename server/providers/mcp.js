import { ProviderError } from './errors.js'
import { countFileBytes, failFor, isOk, readLimited } from './http.js'
import { resolveUrl } from './util.js'

/** The only COROS tools this app may call. mcp.tools also covers writes, so this list is the guard. */
export const ALLOWED_TOOLS = Object.freeze([
  'querySportRecords',
  'queryActivityFitFileDownloadUrls',
  'downloadActivityFitFiles',
  'querySleepOverview',
])

const PROTOCOL_VERSION = '2025-11-25'
const MAX_REPLY_BYTES = 512 * 1024 // lists and sleep: a few kilobytes of text in practice
const MAX_FILE_REPLY_BYTES = 40 * 1024 * 1024 // a base64 FIT file can come back inside a reply
/** Every call of these counts against the files COROS hands out in a day. */
export const FILE_TOOLS = new Set(['queryActivityFitFileDownloadUrls', 'downloadActivityFitFiles'])
const MAX_REDIRECTS = 3
const LIMIT_WORDS = /quota|allowance|too many|rate.?limit|limit\W+(\w+\W+){0,3}(reached|exceeded|used)|(daily|download|usage|call|file)s?\W+limit|exceed\w*\W+(\w+\W+){0,4}limit/i

export function isCorosUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    (url.hostname === 'coros.com' || url.hostname.endsWith('.coros.com'))
}

/** Activity ids can be longer than JavaScript numbers can hold, so they are read as strings. */
export const parseWithBigIds = (text) =>
  JSON.parse(text.replace(/("(?:label_?id|activity_?id)"\s*:\s*)(\d{15,})/gi, '$1"$2"'))

function readReply(text, id) {
  let messages
  try {
    messages = [parseWithBigIds(text)].flat()
  } catch {
    return null
  }
  return messages.find((message) => message && String(message.id) === String(id) && ('result' in message || 'error' in message)) ?? null
}

/** Reads server-sent events until the answer to request `id` arrives, then hangs up. */
async function readEvents(response, id, maxBytes) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let line = [] // pieces of the line that has not ended yet, joined once, so a long line costs no more than its length
  let data = [] // data lines of the event that has not ended yet
  const endEvent = () => {
    const text = data.join('\n')
    data = []
    return text ? readReply(text, id) : null
  }
  /** Returns the answer when this line, the blank one after an event, completes it. */
  const endLine = () => {
    const text = line.join('').replace(/\r$/, '')
    line = []
    if (text === '') return endEvent()
    if (text.startsWith('data:')) data.push(text.slice(text[5] === ' ' ? 6 : 5))
    return null
  }
  for (;;) {
    const { done, value } = await reader.read()
    size += value?.byteLength ?? 0
    if (size > maxBytes) {
      reader.cancel().catch(() => {})
      throw new ProviderError('temporary', 'The reply was too large')
    }
    try {
      countFileBytes(value?.byteLength ?? 0)
    } catch (error) {
      reader.cancel().catch(() => {})
      throw error
    }
    const pieces = decoder.decode(value, { stream: !done }).split('\n')
    for (const [i, piece] of pieces.entries()) {
      if (i > 0) {
        const reply = endLine()
        if (reply) {
          reader.cancel().catch(() => {})
          return reply
        }
      }
      line.push(piece)
    }
    if (done) return endLine() ?? endEvent()
  }
}

/** For a request that never got as far as a tool. */
const unreached = (code, message) => Object.assign(new ProviderError(code, message), { unreached: true })

/**
 * A small MCP client over streamable HTTP. It can only initialise and call allow-listed read tools.
 * `meter` is asked before each request for a tool, repeats included, and returns an error to stop it. It is told
 * when a request surely did not get as far as the tool.
 */
export function createMcpClient({ http, url, accessToken = null, brand = 'COROS', meter = null }) {
  if (!isCorosUrl(url)) throw new ProviderError('denied', 'That is not a COROS address')
  let currentUrl = url
  let sessionId = null
  let version = null
  let nextId = 1

  async function send(message, { retry, onRetry, maxBytes = MAX_REPLY_BYTES }) {
    const { id } = message
    const body = JSON.stringify({ jsonrpc: '2.0', ...message })
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`
      if (version) headers['MCP-Protocol-Version'] = version
      if (sessionId) headers['Mcp-Session-Id'] = sessionId
      const result = await http.request(currentUrl, {
        method: 'POST',
        headers,
        body,
        retry,
        onRetry,
        maxBytes,
        readBody: async (response) => {
          if (!response.body) return null
          if (response.status < 200 || response.status >= 300 || id === undefined) {
            response.body.cancel().catch(() => {})
            return null
          }
          if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
            return readEvents(response, id, maxBytes)
          }
          return readReply((await readLimited(response, maxBytes)).toString('utf8'), id)
        },
      })
      if (result.status !== 307 && result.status !== 308) return result
      const location = result.headers.get('location')
      const target = location ? resolveUrl(location, currentUrl) : ''
      if (target === null) throw unreached('temporary', 'COROS sent us to an address we could not read')
      // Checked before anything is sent: the token only ever goes to coros.com over https.
      if (!isCorosUrl(target)) throw unreached('denied', 'COROS sent us to an address we do not trust')
      currentUrl = target
      sessionId = null
    }
    throw unreached('temporary', 'COROS redirected too many times')
  }

  async function open() {
    const id = nextId++
    const result = await send({
      id,
      method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'stride-circle', version: '2.0.0' } },
    }, { retry: true })
    if (!isOk(result)) return result
    version = result.body?.result?.protocolVersion ?? PROTOCOL_VERSION
    sessionId = result.headers.get('mcp-session-id')
    // An error here means a stateless server that no longer needs initialize. Tool calls still work.
    if (result.body?.result) {
      // A courtesy message with no answer. If it is lost, the next call shows whether anything is wrong.
      await send({ method: 'notifications/initialized' }, { retry: false }).catch((error) => {
        if (error.code === 'denied') throw error
      })
    }
    return result
  }

  /** One request for a tool, with the meter told what became of it. */
  async function askTool(name, args) {
    const refusal = meter?.ask(name)
    if (refusal) throw refusal
    const onRetry = ({ missed }) => {
      if (meter?.ask(name)) return false
      if (missed) meter?.missed()
      return true
    }
    let result
    try {
      result = await send({ id: nextId++, method: 'tools/call', params: { name, arguments: args } }, {
        retry: true, onRetry, maxBytes: FILE_TOOLS.has(name) ? MAX_FILE_REPLY_BYTES : MAX_REPLY_BYTES,
      })
    } catch (error) {
      if (error.unreached) meter?.missed()
      throw error
    }
    if (!isOk(result)) meter?.missed()
    return result
  }

  async function callTool(name, args = {}) {
    if (!ALLOWED_TOOLS.includes(name)) throw new ProviderError('denied', 'That COROS tool is not on our read-only list')
    for (let attempt = 0; ; attempt += 1) {
      if (!version) {
        const opened = await open()
        if (!isOk(opened)) throw failFor(opened, brand)
      }
      const result = await askTool(name, args)
      if (result.status === 404 && sessionId && attempt === 0) {
        // The server forgot our session. Start one new one.
        version = null
        sessionId = null
        continue
      }
      if (!isOk(result)) throw failFor(result, brand)
      const reply = result.body
      const text = (reply?.result?.content ?? []).map((part) => part?.text ?? '').join('\n')
      if (!reply || reply.error || reply.result?.isError) {
        // Only the start: these patterns are not made for a long text, and a limit is said at once.
        const words = `${String(reply?.error?.message ?? '').slice(0, 1000)} ${text.slice(0, 1000)}`
        if (LIMIT_WORDS.test(words)) throw new ProviderError('rate_limited', `${brand} asked us to slow down`)
        const error = new ProviderError('temporary', `${brand} could not answer that right now`)
        error.refusedByTool = Boolean(reply)
        throw error
      }
      return reply.result ?? {}
    }
  }

  return { open, callTool, get url() { return currentUrl } }
}
