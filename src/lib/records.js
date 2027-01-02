/** The records that can be shown: those with a time without stopping, a watch's time, or both. `data` is what `honestRecords` gives. */
export const shownRecords = (data) => data.records.filter((record) => record.nonstop || record.watch)
