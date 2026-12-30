import { createApp } from '../server/app.js'

let app

/** The only Vercel function. The app is built on the first request and kept while the instance is warm. */
export default async function handler(req, res) {
  try {
    app ??= createApp()
  } catch (error) {
    // Refuses to serve with missing or unsafe settings. These messages name settings, never values.
    console.error(`Stride Circle cannot start: ${error.message}`)
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify({ error: { code: 'not_set_up', message: 'The site is not set up yet. Try again later.' } }))
    return
  }
  await app(req, res)
}
