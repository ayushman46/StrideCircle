// The pages a search engine may list. Everything else is a runner's own, or an address that leads nowhere.
const PUBLIC = new Set(['/', '/connect', '/accuracy', '/privacy', '/terms'])

/** "https://example.com" from APP_BASE_URL, or null when it is not set or not the address of a site. */
export function siteOrigin(address) {
  const text = (address ?? '').trim()
  if (!URL.canParse(text)) return null
  const { protocol, origin } = new URL(text)
  return protocol === 'https:' || protocol === 'http:' ? origin : null
}

/** The one full address of a public page, whatever address it was opened at. Null for every other page. */
export function canonicalFor(origin, pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  return origin && PUBLIC.has(path) ? `${origin}${path}` : null
}
