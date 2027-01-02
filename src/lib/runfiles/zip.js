import { ImportError, MAX_FILE_BYTES } from '../../../shared/import/limits.js'
import { beginning, inflate } from './unpack.js'

const END = 0x06054b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const END_BYTES = 22
const MAX_COMMENT = 0xffff
const STORED = 0
const DEFLATED = 8
const ENCRYPTED = 1
/** A full export also holds photos, lists and settings. Only these can be runs, so the others are not listed as left out. */
const RUN_FILE = /(\.(fit|tcx|gpx)(\.gz)?|\.zip|(^|\/)activities\.csv)$/i

export const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b

const notReadable = () => new ImportError('Zip file could not be opened', 'zip')

/**
 * The run files in a zip file, and the zip files, as `[{ name, open, start }]`. `open` gives the unpacked bytes, and stops at the
 * size limit of one file. `start` gives the first of them. Nothing is unpacked before one of the two is called.
 */
export function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at) => view.getUint16(at, true)
  const u32 = (at) => view.getUint32(at, true)
  try {
    let end = bytes.length - END_BYTES
    const lowest = Math.max(0, end - MAX_COMMENT)
    while (end >= lowest && u32(end) !== END) end -= 1
    if (end < lowest) throw notReadable()

    const entries = []
    let at = u32(end + 16)
    for (let left = u16(end + 10); left > 0; left -= 1) {
      if (u32(at) !== ENTRY) throw notReadable()
      const [flags, method, size, nameLength] = [u16(at + 8), u16(at + 10), u32(at + 20), u16(at + 28)]
      const local = u32(at + 42)
      const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
      at += 46 + nameLength + u16(at + 30) + u16(at + 32)
      const name = path.split('/').at(-1)
      // macOS adds a small file about each file, by the same name with "._" before it.
      if (!RUN_FILE.test(path) || name.startsWith('._')) continue
      entries.push({ name: name.slice(0, 200), ...opening({ flags, method, size, local }) })
    }
    return entries
  } catch {
    throw notReadable() // it points outside itself, so it is cut short or no zip file
  }

  function packedBytes({ flags, method, size, local }) {
    if (flags & ENCRYPTED || ![STORED, DEFLATED].includes(method)) throw notReadable()
    if (local + 30 > bytes.length || u32(local) !== LOCAL) throw notReadable()
    const from = local + 30 + u16(local + 26) + u16(local + 28)
    if (from + size > bytes.length) throw notReadable()
    return bytes.subarray(from, from + size)
  }

  function opening(entry) {
    const isDeflated = entry.method === DEFLATED
    return {
      async open() {
        const packed = packedBytes(entry)
        if (isDeflated) return inflate(packed, 'deflate-raw')
        if (packed.length > MAX_FILE_BYTES) throw new ImportError('File is too large', 'too-large')
        return packed
      },
      async start(least) {
        const packed = packedBytes(entry)
        return isDeflated ? beginning(packed.subarray(0, least), 'deflate-raw', least) : packed.subarray(0, least)
      },
    }
  }
}
