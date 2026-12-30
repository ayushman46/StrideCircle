import { RACES } from './constants.js'
import { formatKm } from './format.js'

const near = (distanceM) => RACES.find((race) => Math.abs(race.value - distanceM) / race.value <= 0.05)

/** The distances a run can be marked as, and the one to start on. A 15 km race must not have to pose as a 10K. */
export function raceChoices(run) {
  const own = Math.round(run.distanceM / 100) * 100
  const extra = [run.raceDistanceM, near(run.distanceM) || own < 1000 || own > 100_000 ? null : own]
  const values = [...new Set(extra)].filter((value) => value && !RACES.some((race) => race.value === value))
  const options = [...RACES, ...values.map((value) => ({ value, label: formatKm(value) }))]
  return { options, initial: run.raceDistanceM ?? near(run.distanceM)?.value ?? values[0] ?? RACES[0].value }
}
