import { hmac, safeEqual, seal, unseal } from './crypto.js'
import { INVITE_COOKIE } from './session.js'

export const INVITE_MS = 60 * 60 * 1000
const PURPOSE = 'invite'

/**
 * INVITE_CODES limits who can start an account. The browser holds a sealed mark made from the code, not the code,
 * so taking a code out of the setting also ends the marks made with it.
 */
export const createInvites = ({ inviteCodes, sessionSecret, encryptionKey }, nowMs) => {
  const marks = inviteCodes.map((code) => ({ code, mark: hmac(`invite:${code}`, sessionSecret) }))
  const isOpen = marks.length === 0
  // Every code is compared, so the time taken does not say which one came close.
  const matching = (test) => marks.filter(test).at(0)?.mark ?? null
  return {
    inviteOnly: !isOpen,
    /** A sealed cookie value for a right code, otherwise null. */
    accept(code) {
      const mark = matching((item) => safeEqual(code, item.code))
      return mark && seal({ mark, exp: nowMs() + INVITE_MS }, encryptionKey, PURPOSE)
    },
    /** The mark in this browser's cookie, or null. */
    markIn(cookies) {
      const held = isOpen ? null : unseal(cookies[INVITE_COOKIE], encryptionKey, PURPOSE)
      return held?.exp > nowMs() ? matching((item) => safeEqual(held.mark, item.mark)) : null
    },
    /** Whether somebody with this mark may start an account. */
    admits: (mark) => isOpen || matching((item) => safeEqual(mark, item.mark)) !== null,
  }
}
