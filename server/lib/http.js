// Small helpers over Node's request and response, so the same code runs on Vercel and Express.

export class HttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
    this.headers = headers
  }
}

export const badRequest = (message, code = 'bad_request') => new HttpError(400, code, message)
export const notFound = (message = 'We could not find that.') => new HttpError(404, 'not_found', message)

const tooLarge = () => new HttpError(413, 'too_large', 'That request is too large.', { Connection: 'close' })
const badJson = () => badRequest('We could not read that request.', 'bad_json')

const readStream = async (req, limitBytes) => {
  if (req.readableEnded || req.destroyed || typeof req[Symbol.asyncIterator] !== 'function') return ''
  const chunks = []
  let size = 0
  // Leaving the loop early must not close the socket, or the caller never sees the 413.
  for await (const chunk of req.iterator ? req.iterator({ destroyOnReturn: false }) : req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limitBytes) throw tooLarge()
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const parseJson = (text) => {
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw badJson()
  }
}

/** Reads a JSON body whether or not the platform already parsed it. An empty body is `{}`. */
export const readJsonBody = async (req, limitBytes) => {
  if (Number(req.headers?.['content-length']) > limitBytes) throw tooLarge()
  let parsed
  try {
    parsed = req.body // Vercel's getter throws on invalid JSON.
  } catch {
    throw badJson()
  }
  let body
  if (parsed === undefined || parsed === null) {
    body = parseJson(await readStream(req, limitBytes))
  } else if (typeof parsed === 'string' || Buffer.isBuffer(parsed)) {
    if (Buffer.byteLength(parsed) > limitBytes) throw tooLarge()
    body = parseJson(parsed.toString('utf8'))
  } else {
    if (Buffer.byteLength(JSON.stringify(parsed)) > limitBytes) throw tooLarge()
    body = parsed
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('We expected a JSON object.', 'bad_json')
  }
  return body
}

/** Route results. A route returns one of these; `app.js` writes it out. */
export const json = (body, { status = 200, headers = {} } = {}) => ({ status, headers, body })
/**
 * A JSON answer too large to hold in one piece: `parts` yields the text bit by bit. What can fail should fail
 * before the first part, while an error can still be answered properly.
 */
export const jsonParts = (parts, { headers = {} } = {}) => ({ status: 200, headers, parts })
export const redirect = (location, headers = {}) => ({ status: 302, headers: { ...headers, Location: location } })
