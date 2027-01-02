// When the recording in a file began, from its first bytes: enough to read the newest first, before any file is read whole.
import { time } from '../../../shared/import/xml.js'

/** So much of a file is looked at. A file that says its time later than this counts as new. */
export const START_BYTES = 8192

const FIT_EPOCH_SEC = 631_065_600
const DEFINITION = 0x40
const FILE_ID = 0
const CREATED = 4

/** A FIT file begins with a message about itself, which holds the second it was made: the watch does that as a run starts. */
function fitTime(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = bytes[0]
  const little = bytes[at + 2] === 0
  if (!(bytes[at] & DEFINITION) || view.getUint16(at + 3, little) !== FILE_ID) return null
  const fields = bytes[at + 5]
  const ownFields = bytes[at] & 0x20 ? 1 + bytes[at + 6 + fields * 3] * 3 : 0
  let value = at + 6 + fields * 3 + ownFields + 1
  for (let i = 0; i < fields; i += 1) {
    const [number, size] = bytes.subarray(at + 6 + i * 3)
    if (number === CREATED && size === 4) return (view.getUint32(value, little) + FIT_EPOCH_SEC) * 1000
    value += size
  }
  return null
}

/** In ms, or null when these bytes do not say. */
export function startsAt(bytes) {
  try {
    if (String.fromCharCode(...bytes.subarray(8, 12)) === '.FIT') return fitTime(bytes)
    const text = new TextDecoder().decode(bytes)
    // The first point of a GPX file comes before the time of the file itself, which some apps set when it is exported.
    const said = /<(?:\w+:)?trkpt[^]*?<time>([^<]+)/.exec(text) ?? /<Id>([^<]+)/.exec(text) ?? /<time>([^<]+)/i.exec(text)
    return said ? time(said[1].trim()) : null
  } catch {
    return null // cut short inside its first message
  }
}
