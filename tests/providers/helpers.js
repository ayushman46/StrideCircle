import { crc32, deflateRawSync } from 'node:zlib'
import { FitBaseType as B, FitEncoder } from 'fit-file-parser'

export const NOW = Date.parse('2026-12-30T10:00:00Z')
export const NOW_ISO = new Date(NOW).toISOString()
export const SINCE_ISO = new Date(NOW - 20 * 86_400_000).toISOString()
export const REDIRECT = 'https://app.example.org/api/connect/x/callback'

const u32 = (number, value) => ({ number, size: 4, baseType: B.Uint32, value })
const enumeration = (number, value) => ({ number, size: 1, baseType: B.Enum, value })
export const SPORT = { running: 1, cycling: 2 }
export const SUB = { treadmill: 1, trail: 3 }

/**
 * Builds a FIT file: steady running, one record a second. `pauses` are [startSec, endSec] on the wall
 * clock, with no records and no movement inside. `events: false` leaves the pause events out, `timer: false`
 * leaves out every timer event. `still` is [startSec, endSec] of standing while the watch records on.
 * `hrApart` writes heart rate in a record of its own, before the rest of that second.
 */
export function makeFit({
  start = '2026-12-20T06:00:00Z', seconds = 1500, speed = 3, pauses = [], sport = SPORT.running, subSport = 0,
  offsetMin = 330, events = true, lat = 12.9716, lon = 77.5946, hr = 150, distance = true, sessionTotals = true,
  timer = true, still = null, hrApart = false, corrected = null,
} = {}) {
  const t0 = FitEncoder.toFitTimestamp(new Date(start))
  const encoder = new FitEncoder()
  const semicircles = (degrees) => Math.round((degrees * 2 ** 31) / 180)
  const event = (sec, type) => timer && encoder.writeMessage(21, [u32(253, t0 + sec), enumeration(0, 0), enumeration(1, type)], 1)
  encoder.writeMessage(0, [enumeration(0, 4), u32(4, t0)], 0)
  event(0, 0)
  if (events) {
    for (const [from, to] of pauses) {
      event(from, 4)
      event(to, 0)
    }
  }
  let metres = 0
  for (let sec = 0; sec <= seconds; sec += 1) {
    if (pauses.some(([from, to]) => sec > from && sec < to)) continue
    if (sec > 0 && !pauses.some(([, to]) => sec === to) && !(still && sec > still[0] && sec <= still[1])) metres += speed
    if (hrApart) encoder.writeMessage(20, [u32(253, t0 + sec), { number: 3, size: 1, baseType: B.Uint8, value: hr }], 5)
    const fields = [
      u32(253, t0 + sec),
      { number: 0, size: 4, baseType: B.Sint32, value: semicircles(lat) },
      { number: 1, size: 4, baseType: B.Sint32, value: semicircles(lon) },
      u32(78, Math.round((900 + 500) * 5)),
      { number: 3, size: 1, baseType: B.Uint8, value: hr },
    ]
    if (distance) fields.push(u32(5, Math.round(metres * 100)))
    encoder.writeMessage(20, fields, 2)
  }
  event(seconds, 4)
  const paused = pauses.reduce((sum, [from, to]) => sum + to - from, 0)
  encoder.writeMessage(18, [
    u32(253, t0 + seconds), u32(2, t0), enumeration(5, sport), enumeration(6, subSport),
    ...(sessionTotals ? [u32(7, seconds * 1000), u32(8, (seconds - paused) * 1000), u32(9, Math.round((corrected ?? metres) * 100))] : []),
    { number: 16, size: 1, baseType: B.Uint8, value: hr }, { number: 17, size: 1, baseType: B.Uint8, value: hr + 10 },
  ], 3)
  if (offsetMin !== null) encoder.writeMessage(34, [u32(253, t0 + seconds), u32(5, t0 + seconds + offsetMin * 60)], 4)
  return Buffer.from(encoder.close())
}

export function makeTcx({ start = '2026-12-20T06:00:00Z', seconds = 1500, speed = 3, pause = null, sport = 'Running', every = 5 } = {}) {
  const t0 = Date.parse(start)
  const points = []
  for (let sec = 0; sec <= seconds; sec += every) {
    if (pause && sec > pause[0] && sec < pause[1]) continue
    const moving = pause && sec >= pause[1] ? sec - (pause[1] - pause[0]) : sec
    points.push(`<Trackpoint><Time>${new Date(t0 + sec * 1000).toISOString()}</Time>` +
      '<Position><LatitudeDegrees>12.9716</LatitudeDegrees><LongitudeDegrees>77.5946</LongitudeDegrees></Position>' +
      `<AltitudeMeters>900</AltitudeMeters><DistanceMeters>${moving * speed}</DistanceMeters>` +
      '<HeartRateBpm><Value>151</Value></HeartRateBpm></Trackpoint>')
  }
  const active = seconds - (pause ? pause[1] - pause[0] : 0)
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities>
<Activity Sport="${sport}"><Id>${start}</Id><Lap StartTime="${start}"><TotalTimeSeconds>${active}</TotalTimeSeconds>
<DistanceMeters>${active * speed}</DistanceMeters><Track>${points.join('')}</Track></Lap></Activity>
</Activities></TrainingCenterDatabase>`
}

/** A zip file of `{ name: content }`. `method` 0 stores the files, 8 packs them. */
export function makeZip(files, { method = 8, flags = 0 } = {}) {
  const parts = []
  const list = []
  let at = 0
  for (const [name, content] of Object.entries(files)) {
    const plain = Buffer.from(content)
    const packed = method === 8 ? deflateRawSync(plain) : plain
    const about = Buffer.alloc(26)
    about.writeUInt16LE(20, 0)
    about.writeUInt16LE(flags, 2)
    about.writeUInt16LE(method, 4)
    about.writeUInt32LE(crc32(plain), 10)
    about.writeUInt32LE(packed.length, 14)
    about.writeUInt32LE(plain.length, 18)
    about.writeUInt16LE(Buffer.byteLength(name), 22)
    const where = Buffer.alloc(14)
    where.writeUInt32LE(at, 10)
    const local = Buffer.concat([Buffer.from('PK\u0003\u0004'), about, Buffer.from(name), packed])
    list.push(Buffer.concat([Buffer.from('PK\u0001\u0002\u0014\u0000'), about, where.subarray(0, 14), Buffer.from(name)]))
    parts.push(local)
    at += local.length
  }
  const directory = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.write('PK\u0005\u0006')
  end.writeUInt16LE(list.length, 8)
  end.writeUInt16LE(list.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, directory, end])
}

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

/** A fetch stand-in. `handler(request)` returns a Response; every request is kept in `calls`. */
export function fakeFetch(handler) {
  const calls = []
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input)
    const headers = new Headers(init.headers)
    const call = {
      url: url.toString(), host: url.hostname, path: url.pathname, query: url.searchParams,
      method: init.method ?? 'GET', headers, auth: headers.get('authorization'), body: init.body, redirect: init.redirect,
      form: () => Object.fromEntries(new URLSearchParams(init.body)),
      json: () => JSON.parse(init.body),
    }
    calls.push(call)
    const response = await handler(call, calls)
    if (!response) throw new Error(`Unexpected request: ${call.method} ${call.url}`)
    return response
  }
  return { fetchImpl, calls }
}

export function memoryStore() {
  const clients = new Map()
  return {
    clients,
    getProviderClient: async (key) => clients.get(key) ?? null,
    saveProviderClient: async (key, value) => { clients.set(key, value) },
  }
}

export const instantSleep = async () => {}
export const effort = (run, distanceM) => run.efforts.find((item) => item.distanceM === distanceM)
