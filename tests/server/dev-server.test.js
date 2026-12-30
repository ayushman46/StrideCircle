import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import net from 'node:net'
import os from 'node:os'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const freePort = async () => {
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  probe.close()
  await once(probe, 'close')
  return port
}

const answers = async (host, port) => {
  const socket = net.connect({ host, port, timeout: 2000 })
  try {
    await Promise.race([once(socket, 'connect'), once(socket, 'timeout').then(() => Promise.reject(new Error('timeout')))])
    return true
  } catch {
    return false
  } finally {
    socket.destroy()
  }
}

describe('dev server', () => {
  it('can be reached from this machine only', async (t) => {
    const port = await freePort()
    const child = spawn(process.execPath, [fileURLToPath(new URL('../../server/dev-server.js', import.meta.url))], {
      env: {
        PATH: process.env.PATH, API_PORT: String(port), STORE: 'memory', DEMO_MODE: 'true', APP_BASE_URL: 'http://localhost:5173',
        SESSION_SECRET: randomBytes(48).toString('base64'), TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    t.after(() => child.kill())
    await once(child.stdout, 'data')
    assert.equal(await answers('127.0.0.1', port), true)
    const outside = Object.values(os.networkInterfaces()).flat().find((item) => item.family === 'IPv4' && !item.internal)
    if (outside) assert.equal(await answers(outside.address, port), false)
  })
})
