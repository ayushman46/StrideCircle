import { readLimited } from '../providers/http.js'
import { DAY_MS, dayOf, eachLimit } from './time.js'

const FIELDS = {
  tempC: 'temperature_2m',
  humidity: 'relative_humidity_2m',
  dewPointC: 'dew_point_2m',
  apparentC: 'apparent_temperature',
}
const ARCHIVE_AFTER_DAYS = 6 // The archive runs about five days behind.
const MAX_SPAN_DAYS = 92
const TIMEOUT_MS = 6000
const MAX_REPLY_BYTES = 2 * 1024 * 1024 // 92 days of four hourly figures come to about 150 kB
const HOUR_MS = 3_600_000

const HOSTS = {
  archive: ['https://archive-api.open-meteo.com/v1/archive', 'https://customer-archive-api.open-meteo.com/v1/archive'],
  forecast: ['https://api.open-meteo.com/v1/forecast', 'https://customer-api.open-meteo.com/v1/forecast'],
}

const midpoint = (run) => Date.parse(run.startAt) + ((run.elapsedSec ?? 0) * 1000) / 2

export const canHaveWeather = (run) =>
  run.sport !== 'treadmill' && typeof run.startLat === 'number' && typeof run.startLon === 'number'

/** One request per place, source and stretch of dates. Only a 0.1 degree position and dates are sent. */
const groupRuns = (runs, nowMs) => {
  const byPlace = new Map()
  for (const run of runs) {
    const at = midpoint(run)
    const source = nowMs - at > ARCHIVE_AFTER_DAYS * DAY_MS ? 'archive' : 'forecast'
    const key = `${source}:${run.startLat}:${run.startLon}`
    if (!byPlace.has(key)) byPlace.set(key, [])
    byPlace.get(key).push({ run, at, source })
  }
  const groups = []
  for (const items of byPlace.values()) {
    items.sort((a, b) => a.at - b.at)
    let group = null
    for (const item of items) {
      if (!group || item.at - group[0].at > MAX_SPAN_DAYS * DAY_MS) groups.push((group = []))
      group.push(item)
    }
  }
  return groups
}

const requestUrl = (group, apiKey) => {
  const { source, run } = group[0]
  const url = new URL(HOSTS[source][apiKey ? 1 : 0])
  url.searchParams.set('latitude', run.startLat)
  url.searchParams.set('longitude', run.startLon)
  url.searchParams.set('start_date', dayOf(group[0].at))
  url.searchParams.set('end_date', dayOf(group.at(-1).at))
  url.searchParams.set('hourly', Object.values(FIELDS).join(','))
  url.searchParams.set('timezone', 'GMT')
  if (apiKey) url.searchParams.set('apikey', apiKey)
  return url.toString()
}

const readHour = (hourly, at) => {
  const wanted = new Date(Math.round(at / HOUR_MS) * HOUR_MS).toISOString().slice(0, 16)
  // Rounding up can pass midnight on the last day asked for, so fall back to the hour before.
  const earlier = new Date(Math.floor(at / HOUR_MS) * HOUR_MS).toISOString().slice(0, 16)
  const index = [wanted, earlier].map((time) => hourly.time.indexOf(time)).find((found) => found >= 0)
  if (index === undefined) return null
  const weather = {}
  for (const [name, field] of Object.entries(FIELDS)) {
    const value = hourly[field]?.[index]
    if (typeof value !== 'number') return null
    weather[name] = value
  }
  return weather
}

/** Returns the same runs with `weather` filled in where it could be found. Never throws. */
export const addWeather = async (runs, { fetchImpl, env, nowMs, deadlineAt = Infinity }) => {
  const found = new Map()
  const groups = groupRuns(runs.filter((run) => !run.weather && canHaveWeather(run)), nowMs)
  await eachLimit(groups, 4, async (group) => {
    const timeLeft = Math.min(TIMEOUT_MS, deadlineAt - Date.now())
    if (timeLeft <= 0) return
    try {
      const response = await fetchImpl(requestUrl(group, env.OPEN_METEO_API_KEY), { signal: AbortSignal.timeout(timeLeft) })
      if (!response.ok) return
      const { hourly } = JSON.parse((await readLimited(response, MAX_REPLY_BYTES)).toString('utf8'))
      if (!Array.isArray(hourly?.time)) return
      for (const { run, at } of group) {
        const weather = readHour(hourly, at)
        if (weather) found.set(run, weather)
      }
    } catch {
      // No weather is fine: the run keeps null and the next sync tries again.
    }
  })
  return runs.map((run) => (found.has(run) ? { ...run, weather: found.get(run) } : run))
}
