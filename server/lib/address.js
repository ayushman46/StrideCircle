import { isIP } from 'node:net'

const cleanIp = (value) => {
  const text = (value ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '')
  return isIP(text) ? text : null
}

/**
 * Reads TRUST_PROXY and returns a function that finds the visitor's address.
 * Empty: headers are ignored, because without a proxy the visitor wrote them. A number: that many proxies add to
 * X-Forwarded-For, counted from the end, because a visitor can only write at the start. A header name: the proxy sets that header itself.
 */
export const createAddressReader = (setting) => {
  const text = (setting ?? '').trim().toLowerCase()
  const hops = /^[1-9]$/.test(text) ? Number(text) : 0
  const header = /^[a-z0-9]+(-[a-z0-9]+)+$/.test(text) ? text : null
  if (text && text !== '0' && text !== 'false' && !hops && !header) {
    throw new Error('TRUST_PROXY must be the number of proxies in front of this server, or the name of the header that holds the visitor\'s address.')
  }
  return (req) => {
    const forwarded = hops ? cleanIp((req.headers['x-forwarded-for'] ?? '').split(',').at(-hops)) : header && cleanIp(req.headers[header])
    return forwarded || cleanIp(req.socket?.remoteAddress) || 'unknown'
  }
}
