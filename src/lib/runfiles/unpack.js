import { ImportError, MAX_FILE_BYTES } from '../../../shared/import/limits.js'

const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b

/** Unpacks gzip when the bytes are gzip. It stops at the size limit, however much more a small file would become. */
export async function unpack(bytes, most = MAX_FILE_BYTES) {
  if (!isGzip(bytes)) return bytes
  const parts = []
  let size = 0
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  for (;;) {
    let part
    try {
      part = await reader.read()
    } catch {
      throw new ImportError('File could not be unpacked')
    }
    if (part.done) break
    size += part.value.length
    if (size > most) {
      reader.cancel().catch(() => {})
      throw new ImportError('File is too large', 'too-large')
    }
    parts.push(part.value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}
