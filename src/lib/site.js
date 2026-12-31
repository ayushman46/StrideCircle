// The pages a search engine may list. Everything else is a runner's own, or an address that leads nowhere.
const PUBLIC = new Set(['/', '/connect', '/accuracy', '/plan-check', '/privacy', '/terms'])

/** "https://example.com" from APP_BASE_URL, or null when it is not set or not the address of a site. */
export function siteOrigin(address) {
  const text = (address ?? '').trim()
  if (!URL.canParse(text)) return null
  const { protocol, origin } = new URL(text)
  return protocol === 'https:' || protocol === 'http:' ? origin : null
}

/**
 * The address the built pages give for themselves. Vercel names the site's real production domain in every build, and
 * that wins, because an APP_BASE_URL left over from an older address would send previews and search engines nowhere.
 */
export function builtOrigin(env) {
  const host = (env.VERCEL_PROJECT_PRODUCTION_URL ?? '').trim()
  return (host && siteOrigin(`https://${host}`)) || siteOrigin(env.APP_BASE_URL)
}

/** The one full address of a public page, whatever address it was opened at. Null for every other page. */
export function canonicalFor(origin, pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  return origin && PUBLIC.has(path) ? `${origin}${path}` : null
}
