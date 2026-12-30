import { dayOf } from './time.js'

/** Counts that a runner opened the site, once a day. This is for us, not for them, so it never breaks a page. */
export const countVisit = (ctx, user) =>
  ctx.store.markVisit(user.id, dayOf(ctx.nowIso())).catch((error) => ctx.logError('visit', error))
