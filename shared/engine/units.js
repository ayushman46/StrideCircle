// Kilometres and miles. Apart from plan-read.js, so a page that only takes one distance does not fetch the reader of plans.
export const KM_PER_MILE = 1.609344

/** A row's distance in `unit`. A marathon is 26.2 miles to people who count in miles, not 26.22. */
export function distanceIn(row, unit) {
  if (row.named && unit === 'mi') return row.named === 'half' ? 13.1 : row.named === 'marathon' ? 26.2 : 3.1
  if ((row.unit ?? unit) === unit) return row.dist
  return Math.round((row.unit === 'mi' ? row.dist * KM_PER_MILE : row.dist / KM_PER_MILE) * 100) / 100
}
