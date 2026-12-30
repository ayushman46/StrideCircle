/**
 * code: 'reconnect' | 'rate_limited' | 'temporary' | 'denied'.
 * Messages are written by us. They never contain tokens, codes or anything a brand sent back.
 */
export class ProviderError extends Error {
  constructor(code, message, { retryAfterSec = null } = {}) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
    this.retryAfterSec = retryAfterSec
  }
}
