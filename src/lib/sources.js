import { brandName } from './constants.js'

// Brands whose terms ask for their name next to the runs they sent.
const NAMED = ['polar']

/** The sample runner's runs and weather are made up, so nobody is named for them. */
export const sourcesOf = (run) => ({
  brand: NAMED.includes(run?.provider) ? brandName(run.provider) : null,
  openMeteo: Boolean(run?.weather) && run.provider !== 'demo',
})

/** Whether the one-line explanation gives the weather as a reason. */
export const blamesWeather = (explanation) =>
  Boolean(explanation?.reasons?.some((reason) => reason.kind === 'heat')) || /\bcooler\b/.test(explanation?.headline ?? '')
