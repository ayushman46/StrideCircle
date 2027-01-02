import { ImportError, MAX_FILE_BYTES } from '../../../shared/import/limits.js'

export const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b

/** Unpacks gzip when the bytes are gzip. It stops at the size limit, however much more a small file would become. */
export async function unpack(bytes, most = MAX_FILE_BYTES) {
  return isGzip(bytes) ? inflate(bytes, 'gzip', most) : bytes
}

/** `format` is one that DecompressionStream knows. */
export async function inflate(bytes, format, most = MAX_FILE_BYTES) {
  const parts = []
  let size = 0
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader()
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

/** The first bytes of what is packed, as many as `least` or all there are. `bytes` may be the beginning of a longer file. */
export async function beginning(bytes, format, least) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader()
  const parts = []
  let size = 0
  while (size < least) {
    const part = await reader.read().catch(() => ({ done: true })) // it ends in the middle
    if (part.done) break
    parts.push(part.value)
    size += part.value.length
  }
  reader.cancel().catch(() => {})
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}
