export const RACES = [
  { value: 5000, label: '5K' },
  { value: 10000, label: '10K' },
  { value: 21097.5, label: 'Half' },
  { value: 42195, label: 'Marathon' },
]

export const raceName = (distanceM) => {
  const match = RACES.find((race) => Math.abs(race.value - distanceM) < 30)
  if (!match) return `${Math.round(distanceM / 100) / 10} km`
  return match.label === 'Half' ? 'half marathon' : match.label === 'Marathon' ? 'marathon' : match.label
}

export const AREAS = [
  { value: 'foot', label: 'Foot' },
  { value: 'ankle', label: 'Ankle' },
  { value: 'achilles', label: 'Achilles' },
  { value: 'calf', label: 'Calf' },
  { value: 'shin', label: 'Shin' },
  { value: 'knee', label: 'Knee' },
  { value: 'it_band', label: 'Outer thigh' },
  { value: 'hamstring', label: 'Back of thigh' },
  { value: 'quad', label: 'Front of thigh' },
  { value: 'hip', label: 'Hip' },
  { value: 'glute', label: 'Buttock' },
  { value: 'groin', label: 'Groin' },
  { value: 'back', label: 'Back' },
  { value: 'other', label: 'Somewhere else' },
]

/**
 * Where a check-in can point. "Chest" is not a sore leg: it stands for chest pain, trouble breathing or feeling
 * faint, and choosing it stops all running advice. It is never a past injury.
 */
export const CHEST = 'chest'
export const CHECK_IN_AREAS = [...AREAS.slice(0, -1), { value: CHEST, label: 'Chest' }, AREAS.at(-1)]

export const areaName = (value) => CHECK_IN_AREAS.find((area) => area.value === value)?.label ?? 'Somewhere'

export const PAIN = [
  { value: 0, label: 'None' },
  { value: 1, label: 'A niggle' },
  { value: 2, label: 'Sore' },
  { value: 3, label: 'Made me stop' },
]

export const painName = (value) => PAIN.find((pain) => pain.value === value)?.label ?? ''

export const BRANDS = {
  coros: 'COROS',
  polar: 'Polar',
  fitbit: 'Fitbit',
  garmin: 'Garmin',
  demo: 'Sample runner',
}

export const brandName = (id) => BRANDS[id] ?? id
