import { isProduction } from '../lib/config.js'
import { createMemoryStore } from './memory.js'
import { createServiceClient, createSupabaseStore } from './supabase.js'

/** Chooses the driver from STORE alone. Supabase keys lying in the environment never select it. */
export const createStore = (env) => {
  const choice = env.STORE || (isProduction(env) ? '' : 'memory')
  if (choice === 'supabase') {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
    }
    return createSupabaseStore({ getClient: () => createServiceClient(env) })
  }
  if (isProduction(env)) {
    throw new Error('Set STORE=supabase in production. The memory store loses everything when the server restarts.')
  }
  if (choice !== 'memory') throw new Error('STORE must be memory or supabase.')
  return createMemoryStore()
}

let shared
export const getStore = (env = process.env) => {
  shared ??= createStore(env)
  return shared
}
