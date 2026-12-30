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

const parseAddress = (value) => {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

// Every message below names a setting and never repeats its value: they end up in the hosting log.

/** What is wrong with the choice of store, or null. */
export const storeProblem = (env) => {
  const choice = env.STORE || (isProduction(env) ? '' : 'memory')
  if (choice === 'sample') return null
  if (choice === 'supabase') {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return 'STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    }
    return /^https?:$/.test(parseAddress(env.SUPABASE_URL)?.protocol) ? null : 'SUPABASE_URL is not a valid address.'
  }
  if (isProduction(env)) {
    return 'Set STORE=supabase in production, or STORE=sample to show only the sample runner. The memory store loses everything when the server restarts.'
  }
  return choice === 'memory' ? null : 'STORE must be memory or supabase, or sample to show only the sample runner.'
}

const MIN_CODE = 8
/** The invite codes, or a problem. A setting that is there but holds no code must not open the site to everybody. */
const readInviteCodes = (env) => {
  if (!env.INVITE_CODES) return { inviteCodes: [] }
  const inviteCodes = env.INVITE_CODES.split(',').map((code) => code.trim()).filter(Boolean)
  if (!inviteCodes.length) return { problem: 'INVITE_CODES is set but holds no code.' }
  return inviteCodes.every((code) => code.length >= MIN_CODE)
    ? { inviteCodes }
    : { problem: `INVITE_CODES has a code shorter than ${MIN_CODE} characters.` }
}

/**
 * Reads and checks the settings the server cannot run without. Throws one error that lists everything wrong,
 * so nobody has to fix them one deploy at a time. `ownStore` is set when the caller brings a store.
 */
export const readConfig = (env, { ownStore = false } = {}) => {
  const production = isProduction(env)
  // With STORE=sample no watch can be linked, so there are no tokens to encrypt.
  const sampleOnly = env.STORE === 'sample'
  const problems = ownStore ? [] : [storeProblem(env)]
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    problems.push('SESSION_SECRET is missing or shorter than 32 characters. Create one with: openssl rand -base64 48')
  }
  let encryptionKey = null
  try {
    if (!sampleOnly) encryptionKey = readEncryptionKey(env)
  } catch (error) {
    problems.push(error.message)
  }
  if (production && !env.APP_BASE_URL) {
    problems.push('APP_BASE_URL is missing. Set it to the address of the site, for example https://example.com')
  }
  const baseUrl = env.APP_BASE_URL ? parseAddress(env.APP_BASE_URL) : null
  if (env.APP_BASE_URL && !baseUrl) problems.push('APP_BASE_URL is not a valid address.')
  const invites = readInviteCodes(env)
  problems.push(invites.problem)
  const found = problems.filter(Boolean)
  if (found.length) throw new Error(found.join(' '))
  return {
    production,
    sessionSecret: env.SESSION_SECRET,
    encryptionKey,
    baseUrl,
    sampleOnly,
    inviteCodes: sampleOnly ? [] : invites.inviteCodes, // nobody can start an account there anyway
    demoMode: sampleOnly || env.DEMO_MODE === 'true',
  }
}
