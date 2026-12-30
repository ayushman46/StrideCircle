// The wording version a runner agreed to, as a date. Give it a later one whenever the consent text on the site changes.
export const CONSENT_VERSION = '2026-12-31'

const RENEWED = ['storage', 'ai'] // being over 18 does not change with the wording

const lastOf = (records, kind) => records.findLast((record) => record.kind === kind)
const isOutdated = (record) =>
  Boolean(record?.granted) && RENEWED.includes(record.kind) && record.version < CONSENT_VERSION

/** Consents are append-only. The last record of each kind counts, and a yes to older wording is not a yes. */
export const currentConsents = (records) =>
  Object.fromEntries(
    ['storage', 'ai', 'adult'].map((kind) => {
      const record = lastOf(records, kind)
      return [kind, record?.granted === true && !isOutdated(record)]
    }),
  )

/** What the runner agreed to in older wording, and has to be asked again. */
export const needsConsent = (records) => RENEWED.filter((kind) => isOutdated(lastOf(records, kind)))

/** Nothing new is fetched or accepted from a brand until storage is agreed to again. The first yes comes before any link. */
export const mayStore = async (store, userId) => !needsConsent(await store.listConsents(userId)).includes('storage')

/** Whether an answer changes anything. Every record is kept for good, so saying the same thing again adds none. */
export const isNewAnswer = (records, kind, granted) => {
  const last = lastOf(records, kind)
  return (last?.granted ?? false) !== granted || isOutdated(last)
}
