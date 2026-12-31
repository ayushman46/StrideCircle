import { randomInt } from 'node:crypto'

/**
 * A short code the runner can quote when writing to us, because the site holds no email address and a message
 * cannot be matched to an account otherwise (docs/INCIDENTS.md). It is random: worked out from nothing, so it says
 * nothing about the runner. It opens nothing: no address takes it, and it is not part of signing in. It lives in the
 * profile, so it is in the download, and it goes when the account is deleted.
 */

// No 0, O, 1, I or L: it is read out and typed by hand.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const SHAPE = /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/

export const isSupportCode = (value) => typeof value === 'string' && SHAPE.test(value)

export const newSupportCode = () => {
  const pick = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  return `${pick()}-${pick()}`
}

/**
 * Gives a runner their code the first time it is asked for, and writes it on `user`. As a default of the profile:
 * the database keeps what is already there, so two requests at once end with one code. Sample runners get none.
 */
export const giveSupportCode = async (ctx, user) => {
  if (user.isDemo || isSupportCode(user.profile?.supportCode)) return
  try {
    const saved = await ctx.store.mergeProfile(user.id, {}, { supportCode: newSupportCode() })
    if (saved) user.profile = saved.profile
  } catch (error) {
    ctx.logError('support code', error) // the page works without it
  }
}
