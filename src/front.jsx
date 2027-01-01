import { prerender } from 'react-dom/static'
import { StaticRouter } from 'react-router-dom'
import { queryClient } from './lib/queryClient.js'
import { assumeStranger } from './lib/session.js'
import Site from './Site.jsx'

/**
 * The front page as HTML, for a visitor nobody knows on a site that has only the sample runner. Only the build runs
 * this (vite.config.js, drawnFront), never a browser. main.jsx takes the drawing over.
 */
export async function drawFront() {
  assumeStranger(queryClient)
  // Waits for the page itself, which is fetched apart from the frame around it.
  // In one piece: React puts a large part of a page after the rest, with a script that moves it, and the content policy
  // of the site allows no script in the HTML.
  const { prelude } = await prerender(<Site client={queryClient} Router={StaticRouter} location="/" />, { progressiveChunkSize: Infinity })
  return new Response(prelude).text()
}
