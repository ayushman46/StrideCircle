import { hostName } from '../../shared/host.js'
import { DATABASES } from './config.js'

/**
 * The companies that get a runner's data, for the download. The same list is in docs/DATA.md.
 * It names every company that may have received something: we do not keep a record of each request.
 */
const BRANDS = { coros: 'COROS', polar: 'Polar', fitbit: 'Google (Fitbit)', garmin: 'Garmin' }

export const listReceivers = ({ env, connections }) => {
  const host = hostName(env)
  const brands = [...new Set(connections.map((item) => item.provider))]
  return [
    DATABASES[env.STORE] && { company: DATABASES[env.STORE], received: `Everything in this file. It keeps our database${env.STORE === 'neon' ? ', in Singapore' : ''}.` },
    host && { company: host, received: 'Every request and answer as it passes through. It runs our server.' },
    ...brands.map((id) => ({
      company: BRANDS[id] ?? id, received: 'Requests for your runs and sleep, made with the access you gave us, and one to end that access.',
    })),
    brands.length > 0 && {
      company: 'Open-Meteo', received: 'Rounded start positions and the dates of runs there, to look up the weather. Not who you are.',
    },
  ].filter(Boolean)
}
