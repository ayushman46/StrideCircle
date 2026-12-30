export const isProduction = (env) => env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production'

/** Decodes TOKEN_ENCRYPTION_KEY. Throws unless it is exactly 32 bytes of base64. */
export const readEncryptionKey = (env) => {
  const raw = (env.TOKEN_ENCRYPTION_KEY || '').trim()
  const key = /^[A-Za-z0-9+/_-]+=*$/.test(raw) ? Buffer.from(raw, 'base64') : Buffer.alloc(0)
  if (key.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes in base64. Create one with: openssl rand -base64 32')
  }
  return key
}

/** Reads and checks the settings the server cannot run without. */
export const readConfig = (env) => {
  const production = isProduction(env)
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET is missing or shorter than 32 characters. Create one with: openssl rand -base64 48')
  }
  const encryptionKey = readEncryptionKey(env)
  if (production && !env.APP_BASE_URL) {
    throw new Error('APP_BASE_URL is missing. Set it to the address of the site, for example https://example.com')
  }
  let baseUrl = null
  if (env.APP_BASE_URL) {
    try {
      baseUrl = new URL(env.APP_BASE_URL)
    } catch {
      throw new Error('APP_BASE_URL is not a valid address.')
    }
  }
  return {
    production,
    sessionSecret: env.SESSION_SECRET,
    encryptionKey,
    baseUrl,
    demoMode: env.DEMO_MODE === 'true',
  }
}
