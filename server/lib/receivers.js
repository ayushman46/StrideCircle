/**
 * The companies that get a runner's data, for the download. The same list is in docs/DATA.md.
 * It names every company that may have received something: we do not keep a record of each request.
 */
const BRANDS = { coros: 'COROS', polar: 'Polar', fitbit: 'Google (Fitbit)', garmin: 'Garmin' }

export const listReceivers = ({ env, connections, consents }) => {
  const brands = [...new Set(connections.map((item) => item.provider))]
  const agreedToAi = consents.filter((item) => item.kind === 'ai' && item.granted).map((item) => item.at).sort()
  return [
    env.STORE === 'supabase' && { company: 'Supabase', received: 'Everything in this file. It keeps our database.' },
    env.VERCEL && { company: 'Vercel', received: 'Every request and answer as it passes through. It runs our server.' },
    ...brands.map((id) => ({
      company: BRANDS[id] ?? id, received: 'Requests for your runs and sleep, made with the access you gave us, and one to end that access.',
    })),
    brands.length > 0 && {
      company: 'Open-Meteo', received: 'Rounded start positions and the dates of runs there, to look up the weather. Not who you are.',
    },
    agreedToAi.length > 0 && {
      company: 'Groq',
      received: 'For runs where you asked for AI wording while it was on: the finished explanation and its numbers. Not your name.',
      since: agreedToAi[0],
    },
  ].filter(Boolean)
}
