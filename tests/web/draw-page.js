import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { createServer } from 'vite'

/**
 * The pages as they are written, drawn to a string for a reader whose device is in `zone`. Vite only turns the JSX
 * into JavaScript. A page finds its answers in `client`, as it does in the browser once they have arrived.
 * `plugins` are Vite's, for a test that has to change what a page starts with.
 */
export async function openSite(zone, plugins = []) {
  const home = process.env.TZ
  if (zone) process.env.TZ = zone
  const vite = await createServer({
    envDir: false,
    plugins,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  return {
    load: (file) => vite.ssrLoadModule(`/src/${file}`),
    async draw(file, client, props = {}) {
      const { default: Page } = await vite.ssrLoadModule(`/src/${file}`)
      const page = createElement(MemoryRouter, null, createElement(Page, props))
      return renderToStaticMarkup(createElement(QueryClientProvider, { client }, page))
    },
    async close() {
      await vite.close()
      if (home === undefined) delete process.env.TZ
      else process.env.TZ = home
    },
  }
}

/** Answers that have arrived: [[key, data]]. */
export function answered(entries = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  for (const [key, data] of entries) client.setQueryData(key, data)
  return client
}
