// Writes FIT files byte by byte from the public FIT protocol, so the tests do not depend on the library that
// reads them. Every run in here is invented.

const FIT_EPOCH = Date.parse('1989-12-31T00:00:00Z') / 1000
export const fitTime = (iso, addSec = 0) => Math.round(Date.parse(iso) / 1000) - FIT_EPOCH + addSec

/** FIT base types: [type byte, size, DataView method]. */
const TYPES = {
  enum: [0x00, 1, 'setUint8'], uint8: [0x02, 1, 'setUint8'], uint16: [0x84, 2, 'setUint16'], sint32: [0x85, 4, 'setInt32'],
  uint32: [0x86, 4, 'setUint32'], float32: [0x88, 4, 'setFloat32'],
}
export const INVALID = { uint8: 0xff, uint16: 0xffff, uint32: 0xffffffff, sint32: 0x7fffffff }

const CRC = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400]
function crc16(bytes) {
  let crc = 0
  for (const byte of bytes) {
    for (const nibble of [byte & 0xf, byte >> 4]) crc = ((crc >> 4) & 0x0fff) ^ CRC[crc & 0xf] ^ CRC[nibble]
  }
  return crc
}

const baseOf = ([, type]) => (type === 'string' ? 0x07 : TYPES[type][0])
const sizeOf = ([, type, value]) => (type === 'string' ? Buffer.byteLength(value) + 1 : TYPES[type][1])

/**
 * `messages` is a list of { mesg, fields: [[number, type, value]], dev: [[number, type, value]], short: seconds }.
 * `short` writes a compressed timestamp header instead of a timestamp field.
 * `header` is 12 or 14 bytes, and `headerCrc: false` leaves its checksum 0, as the protocol allows. `cutAt` (0 to 1) cuts the finished file there.
 */
export function fitFile(messages, { bigEndian = false, header = 14, headerCrc = true, cutAt = null } = {}) {
  const parts = []
  const known = new Map() // the shape of a message -> its local message number
  const shapes = new Array(16).fill(null)
  let next = 0
  const encode = ([, type, value]) => {
    if (type === 'string') return Buffer.from(`${value}\0`)
    const [, size, write] = TYPES[type]
    const bytes = Buffer.alloc(size)
    new DataView(bytes.buffer, bytes.byteOffset, size)[write](0, value, !bigEndian)
    return bytes
  }
  for (const { mesg, fields, dev = [], short = null } of messages) {
    const layout = (list) => list.flatMap((field) => [field[0], sizeOf(field), baseOf(field)])
    const shape = [mesg, layout(fields), layout(dev), short !== null].join('|')
    let local = known.get(shape)
    if (local === undefined) {
      // A compressed header only has room for the local numbers 0 to 3, so those are kept free for it.
      local = short === null ? 4 + (next++ % 12) : 0
      known.delete(shapes[local])
      shapes[local] = shape
      known.set(shape, local)
      const number = bigEndian ? [mesg >> 8, mesg & 0xff] : [mesg & 0xff, mesg >> 8]
      parts.push(Buffer.from([
        0x40 | (dev.length ? 0x20 : 0) | local, 0, bigEndian ? 1 : 0, ...number, fields.length, ...layout(fields),
        ...(dev.length ? [dev.length, ...dev.flatMap((field) => [field[0], sizeOf(field), 0])] : []),
      ]))
    }
    parts.push(Buffer.from([short === null ? local : 0x80 | (local << 5) | (short & 0x1f)]), ...[...fields, ...dev].map(encode))
  }
  const body = Buffer.concat(parts)
  const head = Buffer.alloc(header)
  head.set([header, 0x20, 0x54, 0x08])
  head.writeUInt32LE(body.length, 4)
  head.write('.FIT', 8, 'latin1')
  if (header === 14 && headerCrc) head.writeUInt16LE(crc16(head.subarray(0, 12)), 12)
  const whole = Buffer.concat([head, body])
  const end = Buffer.alloc(2)
  end.writeUInt16LE(crc16(whole))
  const file = Buffer.concat([whole, end])
  return cutAt === null ? file : file.subarray(0, Math.floor(file.length * cutAt))
}

export const SPORT = { generic: 0, running: 1, cycling: 2, transition: 3 }
export const SUB = { generic: 0, treadmill: 1, trail: 3 }
const EVENT = { start: 0, stop: 1, stopAll: 4 }
const semicircles = (degrees) => Math.round((degrees * 2 ** 31) / 180)

export const fileId = (at) => ({ mesg: 0, fields: [[0, 'enum', 4], [1, 'uint16', 255], [4, 'uint32', at]] })
/** `auto` marks a stop or start the watch made by itself. */
export const timerEvent = (at, type, auto = false) => ({
  mesg: 21, fields: [[253, 'uint32', at], [0, 'enum', 0], [1, 'enum', EVENT[type]], [3, 'uint32', auto ? 1 : 0]],
})
/** One record: `d` and `alt` in metres, `lat` and `lon` in degrees, `cad` in strides a minute. What is left out is not written. */
export const record = (at, { d, hr, alt, lat, lon, cad } = {}, { dev, short = null } = {}) => ({
  mesg: 20,
  fields: [
    ...(short === null ? [[253, 'uint32', at]] : []),
    ...(lat === undefined ? [] : [[0, 'sint32', semicircles(lat)], [1, 'sint32', semicircles(lon)]]),
    ...(alt === undefined ? [] : [[2, 'uint16', Math.round((alt + 500) * 5)]]),
    ...(hr === undefined ? [] : [[3, 'uint8', hr]]),
    ...(cad === undefined ? [] : [[4, 'uint8', cad]]),
    ...(d === undefined ? [] : [[5, 'uint32', Math.round(d * 100)]]),
  ],
  dev,
  short,
})
const totals = ({ start, end, elapsed = end - start, timer = elapsed, d }) => [
  [253, 'uint32', end], [2, 'uint32', start], [7, 'uint32', elapsed * 1000], [8, 'uint32', timer * 1000], [9, 'uint32', Math.round(d * 100)],
]
export const lap = (values) => ({ mesg: 19, fields: [...totals(values), [25, 'enum', values.sport ?? 1], [39, 'enum', values.sub ?? 0]] })
export const session = (values) => ({
  mesg: 18, fields: [...totals(values), [5, 'enum', values.sport ?? 1], [6, 'enum', values.sub ?? 0], [16, 'uint8', values.hr ?? 150]],
})
export const activity = (at, offsetMin, sessions = 1) => ({
  mesg: 34, fields: [[253, 'uint32', at], [1, 'uint16', sessions], [5, 'uint32', at + offsetMin * 60]],
})

// ---- TCX ----

/** One TCX trackpoint. What is left out is not written. */
export const trackpoint = (at, { d, hr, alt, lat, lon, cad, runCad } = {}) => `<Trackpoint><Time>${at}</Time>` +
  (lat === undefined ? '' : `<Position><LatitudeDegrees>${lat}</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position>`) +
  (alt === undefined ? '' : `<AltitudeMeters>${alt}</AltitudeMeters>`) +
  (d === undefined ? '' : `<DistanceMeters>${d}</DistanceMeters>`) +
  (hr === undefined ? '' : `<HeartRateBpm><Value>${hr}</Value></HeartRateBpm>`) +
  (cad === undefined ? '' : `<Cadence>${cad}</Cadence>`) +
  (runCad === undefined ? '' : `<Extensions><ns3:TPX><ns3:Speed>4</ns3:Speed><ns3:RunCadence>${runCad}</ns3:RunCadence></ns3:TPX></Extensions>`) + '</Trackpoint>'

/** `tracks` is a list of lists of trackpoints. */
export const tcxLap = (start, { sec, d }, tracks) => `<Lap StartTime="${start}"><TotalTimeSeconds>${sec}</TotalTimeSeconds>` +
  `<DistanceMeters>${d}</DistanceMeters><Calories>100</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>` +
  `${tracks.map((points) => `<Track>${points.join('')}</Track>`).join('')}</Lap>`

export const tcxActivity = (id, laps, sport = 'Running') => `<Activity Sport="${sport}"><Id>${id}</Id>${laps.join('')}</Activity>`

export const tcxFile = (inside) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" ' +
  `xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"><Activities>${inside}</Activities></TrainingCenterDatabase>`

/** Puts the right length and checksums back on a FIT file that was changed, so the reader gets past them. */
export function fixChecksums(file) {
  if (file.length < 16) return file
  const fixed = Buffer.from(file)
  const header = fixed[0] === 12 ? 12 : 14
  fixed[0] = header
  fixed.writeUInt32LE(fixed.length - header - 2, 4)
  fixed.write('.FIT', 8, 'latin1')
  if (header === 14) fixed.writeUInt16LE(crc16(fixed.subarray(0, 12)), 12)
  fixed.writeUInt16LE(crc16(fixed.subarray(0, fixed.length - 2)), fixed.length - 2)
  return fixed
}
