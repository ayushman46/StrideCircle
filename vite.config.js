import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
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

// Read from the environment only, never from an .env file: those can hold live keys.
const origin = builtOrigin(process.env)

/**
 * The oldest browsers the site is built and tested for: docs/ARCHITECTURE.md, "Browsers", says why these. Scripts and
 * styles are written out for them and nothing older, so change both places together.
 */
export const OLDEST_BROWSERS = ['chrome111', 'edge111', 'firefox121', 'safari16.4', 'ios16.4']

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), preloadFonts(), fullPreviewAddress(origin)],
  build: { target: OLDEST_BROWSERS },
  // For the canonical link, which each page writes for itself: every address is served the same index.html.
  define: { 'import.meta.env.SITE_ORIGIN': JSON.stringify(origin) },
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.API_PORT || 8787}`,
        changeOrigin: true,
      },
    },
  },
})
