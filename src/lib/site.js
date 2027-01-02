const SITE = 'Stride Circle'

/** The title of the front page, which index.html holds as well. A test compares the two. */
export const FRONT_TITLE = `${SITE}: a second opinion on your running plan`

/** The title of a page in the browser. Without a name of its own it is the front page. */
export const titleFor = (name) => (name ? `${name} | ${SITE}` : FRONT_TITLE)

/** The name of a page again, from its title. */
export const nameIn = (title) => title.replace(` | ${SITE}`, '')

/**
 * What a shared link to Plan check, or a search result, says about it. The build writes this into plan-check.html
 * (vite.config.js, drawnFront). `name` is what the page itself gives to useTitle: a test compares the two.
 */
export const PLAN_CHECK = {
  path: '/plan-check',
  name: 'Plan check',
  heading: 'Check a plan before you run it',
  description: 'Paste a running plan from any app, book or coach. See which runs jump too far, and the smallest change that would fit.',
  picture: '/social-plan-check.png',
  pictureAlt: 'Does any run jump too far? Three weeks of a plan as bars. The run of 18 km in week 3 goes past the guide.',
}

/**
 * The same for the page that reads a runner's own files, in my-runs.html. It has no picture of its own, so it shows the one of
 * the front page.
 */
export const MY_RUNS = {
  path: '/my-runs',
  name: 'Your own runs',
  heading: 'Your own runs, from your own files',
  description: 'Choose the files your watch or running app exported. See how far is sensible today, your honest records and a race range. Your browser reads them, and nothing is sent.',
  picture: '/social.png',
  pictureAlt: 'Your plan says 14 km. Is that too far today? A track lane shows the plan going past the limit.',
}

// The pages a search engine may list. Everything else is a runner's own, or an address that leads nowhere.
const PUBLIC = new Set(['/', '/connect', '/accuracy', PLAN_CHECK.path, MY_RUNS.path, '/privacy', '/terms'])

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

/** The public pages for a search engine, as a sitemap. It takes full addresses only, so the address of the site must be known. */
export const sitemapFor = (origin) => [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...[...PUBLIC].map((path) => `  <url><loc>${canonicalFor(origin, path)}</loc></url>`),
  '</urlset>',
  '',
].join('\n')
