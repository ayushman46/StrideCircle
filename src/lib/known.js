// One note in this browser: that a runner has been signed in here, and when it runs out. Nothing about who, and nothing
// about their health. Plan check and the front page work without an account, so they cannot tell from an answer that
// does not come whether nobody is signed in or a runner who was told to stop. With the note they wait (`useStopState`).
const KEY = 'stride-signed-in'
const DAY_MS = 86_400_000
// As long as a session can go on after this visit (server/lib/session.js). After that nobody is signed in here.
const SESSION_DAYS = 30
const SAMPLE_DAYS = 1

/** Called with every answer from /api/me: the runner who is signed in, or null for nobody. */
export function noteRunner(user, nowMs = Date.now()) {
  try {
    if (!user) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(nowMs + (user.isDemo ? SAMPLE_DAYS : SESSION_DAYS) * DAY_MS))
  } catch {
    // A browser that allows no storage. Then an account that cannot be reached counts as none, as it did before.
  }
}

export function mayHaveRunner(nowMs = Date.now()) {
  try {
    return Number(localStorage.getItem(KEY)) > nowMs
  } catch {
    return false
  }
}
