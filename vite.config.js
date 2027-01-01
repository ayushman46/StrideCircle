import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { hostName } from './shared/host.js'
import { builtOrigin } from './src/lib/site.js'

// The two font files every first screen needs: the words of the page, and the one sentence in the coach's voice.
// Latin only: the latin-ext files are fetched by the few pages that use a letter from them.
const FIRST_FONTS = [/hanken-grotesk-latin-wght-normal-[\w-]+\.woff2$/, /instrument-serif-latin-400-normal-[\w-]+\.woff2$/]

/** Tells the browser about those fonts in the HTML itself, so they are on their way before the stylesheet is read. */
const preloadFonts = () => ({
  name: 'preload-fonts',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      if (!bundle) return html
      const files = Object.keys(bundle)
      return FIRST_FONTS.map((font) => files.find((file) => font.test(file)))
        .filter(Boolean)
        .map((file) => ({
          tag: 'link',
          attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${file}`, crossorigin: '' },
          injectTo: 'head',
        }))
    },
  },
})

/**
 * Many sites that show a preview of a shared link only take a full address for its picture. The address of the site is
 * known when it is built for real (see builtOrigin); without it the short one in index.html stays.
 */
const fullPreviewAddress = (origin) => ({
  name: 'full-preview-address',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => (origin ? html.replace('content="/social.png"', `content="${origin}/social.png"`) : html),
  },
})

/**
 * The build leaves two pages (docs/ARCHITECTURE.md, "The front page in the HTML"):
 *   app.html    the empty page that the scripts fill, for every address. It is what index.html was.
 *   front.html  what a visitor without a session gets at "/". On a site that has only the sample runner (`sampleOnly`)
 *               the front page stands in it as HTML, so it can be read before any script has run. On any other site
 *               it is a copy of app.html: what the front page says there depends on answers only the server has.
 * There is no index.html, or Vercel would serve it at "/" before it looks at the rewrites in vercel.json.
 */
const drawnFront = (sampleOnly) => {
  let config
  return {
    name: 'drawn-front',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved
    },
    async generateBundle(_, bundle) {
      const page = bundle['index.html']
      if (!page) return
      delete bundle['index.html']
      const empty = String(page.source)
      this.emitFile({ type: 'asset', fileName: 'app.html', source: empty })
      this.emitFile({ type: 'asset', fileName: 'front.html', source: sampleOnly ? await drawInto(empty, bundle, config) : empty })
    },
  }
}

const ROOT = '<div id="root"></div>'

async function drawInto(empty, bundle, { root, mode, envDir }) {
  // The pages as they are written, loaded the way tests/web/draw-page.js does it. Vite only turns the JSX into JavaScript.
  // React is loaded into this process for it. Its two builds, for visitors and for development, cannot be mixed, so a
  // process that builds twice with different NODE_ENV fails here ("dispatcher.getOwner is not a function").
  // It keeps its files in a folder of its own: two builds at once would otherwise write to the same one, and one fails.
  const cacheDir = await mkdtemp(join(tmpdir(), 'stride-front-'))
  const vite = await createServer({
    root, mode, envDir, cacheDir, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  let drawn
  try {
    drawn = await (await vite.ssrLoadModule('/src/front.jsx')).drawFront()
  } finally {
    await vite.close()
    await rm(cacheDir, { recursive: true, force: true })
  }
  // What the page needs is asked for in the HTML: its styles before it is shown, and its scripts together with the
  // main one instead of after it.
  const chunks = Object.values(bundle).filter((file) => file.type === 'chunk')
  const needed = new Set()
  const add = (chunk) => {
    if (!chunk || chunk.isEntry || needed.has(chunk)) return
    needed.add(chunk)
    chunk.imports.forEach((name) => add(bundle[name]))
  }
  add(chunks.find((chunk) => chunk.facadeModuleId?.endsWith('/src/pages/Landing.jsx')))
  const styles = [...needed].flatMap((chunk) => [...(chunk.viteMetadata?.importedCss ?? [])])
  const links = [
    ...styles.map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`),
    ...[...needed].map((chunk) => `<link rel="modulepreload" crossorigin href="/${chunk.fileName}">`),
  ]
  if (!needed.size || !styles.length || !empty.includes(ROOT) || /<script|<style|\sstyle=/.test(drawn)) {
    throw new Error('The front page could not be drawn into the HTML: see drawnFront in vite.config.js.')
  }
  return empty.replace('</head>', `  ${links.join('\n    ')}\n  </head>`).replace(ROOT, () => `<div id="root">${drawn}</div>`)
}

// Read from the environment only, never from an .env file: those can hold live keys.
const origin = builtOrigin(process.env)

/**
 * The oldest browsers the site is built and tested for: docs/ARCHITECTURE.md, "Browsers", says why these. Scripts and
 * styles are written out for them and nothing older, so change both places together.
 */
export const OLDEST_BROWSERS = ['chrome111', 'edge111', 'firefox121', 'safari16.4', 'ios16.4']

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), preloadFonts(), fullPreviewAddress(origin), drawnFront(process.env.STORE === 'sample')],
  build: { target: OLDEST_BROWSERS },
  // For the canonical link, which each page writes for itself: every address but the front page is served the same file.
  // And the company that runs the site, for the privacy page and the consent text.
  define: {
    'import.meta.env.SITE_ORIGIN': JSON.stringify(origin),
    'import.meta.env.HOSTED_BY': JSON.stringify(hostName(process.env)),
  },
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.API_PORT || 8787}`,
        changeOrigin: true,
      },
    },
  },
})
