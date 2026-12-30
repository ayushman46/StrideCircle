import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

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

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), preloadFonts()],
  server: {
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.API_PORT || 8787}`,
        changeOrigin: true,
      },
    },
  },
})
