export const EMPTY_TIME = { h: '', m: '', s: '' }

export function toFields(sec) {
  if (!sec) return EMPTY_TIME
  const whole = Math.round(sec)
  return {
    h: String(Math.floor(whole / 3600) || ''),
    m: String(Math.floor((whole % 3600) / 60)),
    s: String(whole % 60),
  }
}

export function toSeconds({ h, m, s }) {
  const [hours, minutes, seconds] = [h, m, s].map((part) => Number(part || 0))
  if (minutes > 59 || seconds > 59) return null
  return hours * 3600 + minutes * 60 + seconds || null
}

// Catches a slip such as 5 minutes for 10 km. Limits sit well outside any real result.
export function isPlausible(distanceM, sec) {
  const secPerKm = sec / (distanceM / 1000)
  return secPerKm >= 150 && secPerKm <= 1200
}
