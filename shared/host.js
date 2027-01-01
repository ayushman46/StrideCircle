/** What the site says while nobody has told it who its host is. True anywhere, and never the wrong company. */
export const UNNAMED_HOST = 'Our hosting company'

/**
 * The company that runs the website, or null when the settings do not say. The privacy page and the consent text name
 * it, and so does the download, so the build and the server both ask here. Vercel says so by itself.
 */
export const hostName = (env) => (env.HOSTED_BY ?? '').trim() || (env.VERCEL ? 'Vercel' : null)
