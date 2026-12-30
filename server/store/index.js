import { storeProblem } from '../lib/config.js'
import { createMemoryStore } from './memory.js'
import { createSampleStore } from './sample.js'
import { createServiceClient, createSupabaseStore } from './supabase.js'

/** Chooses the driver from STORE alone. Supabase keys lying in the environment never select it. */
export const createStore = (env) => {
  const problem = storeProblem(env)
  if (problem) throw new Error(problem)
  if (env.STORE === 'supabase') return createSupabaseStore({ getClient: () => createServiceClient(env) })
  return env.STORE === 'sample' ? createSampleStore() : createMemoryStore()
}

let shared
export const getStore = (env = process.env) => {
  shared ??= createStore(env)
  return shared
}
