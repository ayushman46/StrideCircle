/** `code`: 'already_linked' | 'missing_user' | 'busy' | 'full' | 'sample_only' | 'database'. Never carries row values. */
export class StoreError extends Error {
  constructor(code, detail = '') {
    super(detail ? `Store error: ${code} (${detail})` : `Store error: ${code}`)
    this.name = 'StoreError'
    this.code = code
  }
}
