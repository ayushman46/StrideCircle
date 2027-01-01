import { gunzipSync } from 'node:zlib'
import { ImportError, MAX_FILE_BYTES } from '../../shared/import/limits.js'

export * from '../../shared/import/limits.js'

export function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input
  if (input instanceof ArrayBuffer) return Buffer.from(input)
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (typeof input === 'string') return Buffer.from(input, 'utf8')
  throw new ImportError('Not a file')
}

/** Unpacks gzip when the bytes are gzip. The output limit is what stops a zip bomb. */
export function gunzipIfNeeded(input) {
  const buffer = toBuffer(input)
  if (buffer.length > MAX_FILE_BYTES) throw new ImportError('File is too large')
  if (buffer[0] !== 0x1f || buffer[1] !== 0x8b) return buffer
  try {
    return gunzipSync(buffer, { maxOutputLength: MAX_FILE_BYTES })
  } catch {
    throw new ImportError('File could not be unpacked')
  }
}
