import { createCoros } from './coros.js'
import { createFitbit } from './fitbit.js'
import { createGarmin } from './garmin.js'
import { createHttp } from './http.js'
import { createPolar } from './polar.js'

export { ProviderError } from './errors.js'

const FACTORIES = { coros: createCoros, polar: createPolar, fitbit: createFitbit, garmin: createGarmin }

/**
 * Tests pass their own `fetchImpl`, `env`, `now` (milliseconds) and `sleep`. `publicFetch` answers the requests for
 * links a brand sent us, and is `fetchImpl` when that is given.
 * Settings are read when they are used, so a .env file loaded later still counts.
 */
export function createProviders({ fetchImpl, publicFetch, env = process.env, now = Date.now, sleep } = {}) {
  const http = createHttp({ fetchImpl, publicFetch, sleep })
  const providers = new Map(Object.entries(FACTORIES).map(([id, create]) => [id, create({ http, env, now })]))
  return {
    getProvider: (id) => providers.get(id) ?? null,
    listProviders: (current = env) => listProviders(current),
  }
}

/** What the connect page shows. A brand without its keys is listed but cannot be linked. */
export function listProviders(env = process.env) {
  const has = (...names) => names.every((name) => Boolean(env[name]))
  const brand = (id, name, sendsHistory, status, note) => ({ id, name, status, note, sendsHistory })
  const polar = has('POLAR_CLIENT_ID', 'POLAR_CLIENT_SECRET')
  const fitbit = has('GOOGLE_HEALTH_CLIENT_ID', 'GOOGLE_HEALTH_CLIENT_SECRET')
  const garmin = has('GARMIN_CLIENT_ID', 'GARMIN_CLIENT_SECRET')
  return [
    brand('coros', 'COROS', true, 'ready', 'Brings in your past runs.'),
    brand('polar', 'Polar', false, polar ? 'ready' : 'needs_setup',
      polar ? 'Only runs you upload after linking arrive.' : 'Not switched on for this site yet.'),
    brand('fitbit', 'Fitbit', true, fitbit ? 'ready' : 'needs_setup',
      fitbit ? 'Brings in your past runs through your Google account.' : 'Not switched on for this site yet.'),
    brand('garmin', 'Garmin', false, garmin ? 'ready' : 'awaiting_approval',
      garmin ? 'Only runs you record after linking arrive.' : 'Waiting for Garmin to approve this app.'),
    brand('suunto', 'Suunto', false, 'later', 'Needs a registered company first.'),
    brand('amazfit', 'Amazfit', false, 'later', 'Planned for later.'),
    brand('apple', 'Apple Watch', false, 'later', 'Needs an iPhone app first.'),
  ]
}

const defaults = createProviders()

/** The provider with this id, or null for a brand that cannot be linked. */
export const getProvider = (id) => defaults.getProvider(id)
