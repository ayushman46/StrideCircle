import { storeProblem } from '../lib/config.js'
import { createMemoryStore } from './memory.js'
import { createNeonClient } from './postgres.js'
import { createSampleStore } from './sample.js'
import { createServiceClient, createSupabaseStore } from './supabase.js'

/** Chooses the driver from STORE alone. Keys of a database lying in the environment never select it. */
export const createStore = (env) => {
  const problem = storeProblem(env)
  if (problem) throw new Error(problem)
  // Both are Postgres with the same tables. Only the way in differs.
  if (env.STORE === 'neon') return createSupabaseStore({ getClient: () => createNeonClient(env) })
  if (env.STORE === 'supabase') return createSupabaseStore({ getClient: () => createServiceClient(env) })
  return env.STORE === 'sample' ? createSampleStore() : createMemoryStore()
}

let shared
export const getStore = (env = process.env) => {
  shared ??= createStore(env)
  return shared
}
