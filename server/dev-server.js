import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import express from 'express'

// Only .env.local is read. .env can hold live keys, and local work must never reach them.
const localEnv = fileURLToPath(new URL('../.env.local', import.meta.url))
if (existsSync(localEnv)) dotenv.config({ path: localEnv, quiet: true })

process.env.STORE ||= 'memory'
process.env.DEMO_MODE ||= 'true'
process.env.APP_BASE_URL ||= 'http://localhost:5173'
// Throwaway secrets: sessions end when this process stops, which the memory store does too.
process.env.SESSION_SECRET ||= randomBytes(48).toString('base64')
process.env.TOKEN_ENCRYPTION_KEY ||= randomBytes(32).toString('base64')

const { createApp } = await import('./app.js')

const port = Number(process.env.API_PORT) || 8787
const server = express()
server.disable('x-powered-by')
server.use('/api', createApp())
// This machine only: other people on the same network must not reach it.
server.listen(port, '127.0.0.1', () => {
  console.log(`API on http://localhost:${port} (store: ${process.env.STORE}, sample runner: ${process.env.DEMO_MODE})`)
})
