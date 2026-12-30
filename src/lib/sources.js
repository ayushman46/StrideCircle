import { brandName } from './constants.js'

// Brands whose terms ask for their name next to the runs they sent, and next to answers worked out from them.
// Garmin asks for the device model as well. No run carries one yet, so its name stands alone.
const NAMED = ['garmin', 'polar']

/** The sample runner's runs and weather are made up, so nobody is named for them. */
export const sourcesOf = (run) => ({
  brand: NAMED.includes(run?.provider) ? brandName(run.provider) : null,
  openMeteo: Boolean(run?.weather) && run.provider !== 'demo',
})

/** The brands to name under an answer that comes from many runs: "Garmin and Polar", or an empty text. */
export const brandsBehind = (me) => {
  const linked = new Set((me?.connections ?? []).map((connection) => connection.provider))
  return NAMED.filter((id) => linked.has(id)).map(brandName).join(' and ')
}

/** Whether the one-line explanation gives the weather as a reason. */
export const blamesWeather = (explanation) =>
  Boolean(explanation?.reasons?.some((reason) => reason.kind === 'heat')) || /\bcooler\b/.test(explanation?.headline ?? '')
