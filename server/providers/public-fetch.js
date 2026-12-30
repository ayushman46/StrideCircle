import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { Readable } from 'node:stream'

// Every range that is not an ordinary address on the public internet, from the IANA special-purpose lists.
const NOT_PUBLIC = new BlockList()
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24',
  '224.0.0.0/4', '240.0.0.0/4',
]) NOT_PUBLIC.addSubnet(...split(range), 'ipv4')
// The first and the third of these can carry a private IPv4 address inside.
for (const range of ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) NOT_PUBLIC.addSubnet(...split(range), 'ipv6')

// All public IPv6 addresses are in here. That leaves out loopback, local, IPv4-mapped and translated ones.
const GLOBAL_IPV6 = new BlockList()
GLOBAL_IPV6.addSubnet('2000::', 3, 'ipv6')

function split(range) {
  const [address, bits] = range.split('/')
  return [address, Number(bits)]
}

export function isPublicAddress(address) {
  const family = isIP(address)
  if (family === 4) return !NOT_PUBLIC.check(address, 'ipv4')
  return family === 6 && GLOBAL_IPV6.check(address, 'ipv6') && !NOT_PUBLIC.check(address, 'ipv6')
}

const refused = () => Object.assign(new Error('That address is not public'), { code: 'ERR_NOT_PUBLIC' })

/**
 * A fetch for links someone else supplied. The name is looked up once, by the connection itself, and the
 * connection goes to the very addresses that were checked. So a name cannot point somewhere public for the
 * check and somewhere private for the request. Redirects are returned, not followed.
 */
export function createPublicFetch({ lookup = dns.lookup, transport = https, isAllowed = isPublicAddress } = {}) {
  const checkedLookup = (host, options, done) => {
    lookup(host, { ...options, all: true }, (error, found) => {
      if (error) return done(error)
      // One private address among public ones is an attack too: the connection may try them in turn.
      if (!found.length || !found.every(({ address }) => isAllowed(address))) return done(refused())
      return options.all ? done(null, found) : done(null, found[0].address, found[0].family)
    })
  }

  return (url, { method = 'GET', headers = {}, signal } = {}) => new Promise((resolve, reject) => {
    const target = new URL(url)
    // A literal address is connected to without a lookup, so it is checked here.
    const literal = target.hostname.replace(/^\[|\]$/g, '')
    if (isIP(literal) && !isAllowed(literal)) {
      reject(refused())
      return
    }
    const request = transport.request(target, {
      method,
      headers: { 'Accept-Encoding': 'identity', ...headers },
      signal,
      lookup: checkedLookup,
      agent: false, // a pooled connection would skip the lookup
    }, (reply) => {
      const { statusCode: status } = reply
      const empty = [204, 205, 304].includes(status) || method === 'HEAD'
      if (empty) reply.resume()
      try {
        // Both of these throw on a status or a header that is out of the ordinary.
        const kept = new Headers()
        for (const [name, value] of Object.entries(reply.headers)) kept.set(name, [value].flat().join(', '))
        resolve(new Response(empty ? null : Readable.toWeb(reply), { status, headers: kept }))
      } catch (error) {
        reply.destroy()
        reject(error)
      }
    })
    request.on('error', reject)
    request.end()
  })
}
