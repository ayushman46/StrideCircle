// The wording version a runner agreed to. Change it whenever the consent text on the site changes.
export const CONSENT_VERSION = '2026-12-31'

/** Consents are append-only. The last record of each kind is the one that counts. */
export const currentConsents = (records) => {
  const state = { storage: false, ai: false, adult: false }
  for (const record of records) if (record.kind in state) state[record.kind] = record.granted === true
  return state
}
