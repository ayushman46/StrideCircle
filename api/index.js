import { createApp } from '../server/app.js'

let app
let broken = false

/** The only Vercel function. The app is built on the first request and kept while the instance is warm. */
export default async function handler(req, res) {
  if (!app && !broken) {
    try {
      app = createApp()
    } catch (error) {
      // Refuses to serve with missing or unsafe settings. These messages name settings, never values. Settings
      // cannot change while an instance runs, so one line is enough.
      broken = true
      console.error(`Stride Circle cannot start: ${error.message}`)
    }
  }
  if (broken) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify({ error: { code: 'not_set_up', message: 'The site is not set up yet. Try again later.' } }))
    return
  }
  await app(req, res)
}
