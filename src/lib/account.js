import { brandName, BRANDS } from './constants.js'

// What the account says needs attention. Every field may be missing, which means "nothing". The sample runner and a
// site that only has the sample never need any of it.
const isReal = (me) => Boolean(me?.user) && !me.user.isDemo && me.sampleOnly !== true
const list = (value) => (Array.isArray(value) ? value : [])

/** The kinds of consent whose text changed since the runner agreed: 'storage', 'ai', both or none. */
export const renewals = (me) => (isReal(me) ? list(me.needsConsent) : [])

/** Messages the runner has not marked as read, such as one about a leak. */
export const unreadNotices = (me) => (isReal(me) ? list(me.notices) : [])

/** Whether to ask for an invite code before the brand buttons. Somebody with an account of their own needs none. */
export const wantsInvite = (me) => me?.inviteOnly === true && me.invited !== true && me.sampleOnly !== true && !isReal(me)

/** "COROS" or "COROS and Polar", from brand ids. Unknown ids are dropped, because they can come from an address. */
export const brandList = (ids) =>
  [...new Set(list(ids))].filter((id) => id !== 'demo' && Object.hasOwn(BRANDS, id)).map(brandName).join(' and ')

/** Where the browser goes once everything is deleted, with the brands that still have to be told by hand. */
export const afterDelete = (result) => {
  const ids = list(result?.unconfirmed).filter((id) => brandList([id]))
  return `/?deleted=1${ids.length ? `&remove=${ids.join(',')}` : ''}`
}
