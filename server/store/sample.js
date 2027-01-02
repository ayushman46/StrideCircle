import { createHash } from 'node:crypto'
import { DAY_MS } from '../lib/time.js'
import { StoreError } from './errors.js'
import { createMemoryStore } from './memory.js'

const MAX_RUNNERS = 100
const MAX_ADDED = 300

/** The same words always give the same id, so every server instance numbers a sample runner's rows alike. */
const idFrom = (...words) => {
  const hex = createHash('sha256').update(JSON.stringify(words)).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `a${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-')
}

const refuse = async () => {
  throw new StoreError('sample_only')
}

/**
 * STORE=sample: the site before it has a database. Holds invented runners only, in this process.
 * Everything a real runner would need is refused here, whatever a route does.
 * Losing a runner is harmless: the signed cookie is enough to build the same one again (lib/sample.js).
 */
export const createSampleStore = ({ now = () => new Date(), maxRunners = MAX_RUNNERS, maxAdded = MAX_ADDED } = {}) => {
  const memory = createMemoryStore({ now, idFor: idFrom })
  const held = new Map() // runner id -> rows added by the visitor, least recently used first

  const forget = async (id) => {
    held.delete(id)
    return memory.deleteUser(id)
  }
  /** Lets a visitor add only so much. After that the sample starts afresh on their next page. */
  const adding = (add) => async (row, options) => {
    const saved = await add(row, options)
    held.set(row.userId, held.get(row.userId) + 1)
    if (held.get(row.userId) >= maxAdded) await forget(row.userId)
    return saved
  }

  return {
    ...memory,
    async createUser(fields) {
      if (fields.isDemo !== true) return refuse()
      await this.deleteDemoUsersBefore(new Date(new Date(now()).getTime() - DAY_MS).toISOString())
      while (held.size >= maxRunners) await forget(held.keys().next().value)
      const user = await memory.createUser(fields)
      held.set(user.id, 0)
      return user
    },
    async getUser(id) {
      if (held.has(id)) {
        const added = held.get(id)
        held.delete(id)
        held.set(id, added)
      }
      return memory.getUser(id)
    },
    deleteUser: forget,
    addCheckIn: adding(memory.addCheckIn),
    /** A check-in the visitor's cookie carries, put back on an instance that lacks it. Not counted as added again. */
    restoreCheckIn: (row) => memory.addCheckIn(row, { restored: true }),
    addConsent: adding(memory.addConsent),
    async upsertRuns(userId, runs) {
      return runs.every((run) => run.provider === 'demo') ? memory.upsertRuns(userId, runs) : refuse()
    },
    upsertConnection: refuse,
    updateConnection: refuse,
    saveProviderClient: refuse,
  }
}
