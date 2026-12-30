import crypto from 'node:crypto'

const VERSION = 'v1'

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')

/** Constant-time string compare. Hashing first means lengths may differ without throwing or leaking. */
export const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const digest = (value) => crypto.createHash('sha256').update(value).digest()
  return crypto.timingSafeEqual(digest(a), digest(b))
}

export const hmac = (value, secret) => crypto.createHmac('sha256', secret).update(value).digest('base64url')

/** AES-256-GCM. `purpose` is authenticated, so a value sealed for one use cannot be opened as another. */
export const seal = (value, key, purpose) => {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(purpose))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

/** Opens a sealed value, or returns null when it was changed, sealed for another use or made with another key. */
export const unseal = (sealed, key, purpose) => {
  if (typeof sealed !== 'string') return null
  const [version, iv, tag, data, extra] = sealed.split('.')
  if (version !== VERSION || !iv || !tag || !data || extra !== undefined) return null
  try {
    const tagBytes = Buffer.from(tag, 'base64url')
    if (tagBytes.length !== 16) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: 16 })
    decipher.setAAD(Buffer.from(purpose))
    decipher.setAuthTag(tagBytes)
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8'))
  } catch {
    return null
  }
}

export const tokenPurpose = (provider, providerUserId) => `tokens:${provider}:${providerUserId}`

export const sealTokens = (tokens, key, provider, providerUserId) =>
  seal(tokens, key, tokenPurpose(provider, providerUserId))

export const unsealTokens = (connection, key) =>
  unseal(connection.tokens, key, tokenPurpose(connection.provider, connection.providerUserId))

/**
 * What providers see as `store`: only their own client registration, sealed at rest because
 * a registration can include a client secret.
 */
export const providerClientStore = (store, key) => ({
  async getProviderClient(id) {
    const value = await store.getProviderClient(id)
    return value ? unseal(value, key, `client:${id}`) : null
  },
  async saveProviderClient(id, value) {
    await store.saveProviderClient(id, seal(value, key, `client:${id}`))
  },
})
