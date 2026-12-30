import test from 'node:test'
import assert from 'node:assert/strict'
import { safeDistance } from '../../shared/engine/index.js'

const nowIso = '2026-05-20T08:00:00Z'
const runs = [4, 8, 12, 16].map((ago, index) => ({
  id: `r${index}`,
  provider: 'coros',
  sport: 'run',
  startAt: new Date(Date.parse(nowIso) - ago * 864e5).toISOString(),
  utcOffsetMin: 0,
  distanceM: 8000,
  elapsedSec: 2900,
  timerSec: 2900,
}))
const checkIn = (pain) => ({ id: 'c', at: '2026-05-18T08:00:00Z', pain, area: 'calf', side: 'left' })

test('says to rest when a runner was sore this week, and only then', () => {
  assert.equal(safeDistance({ runs, checkIns: [checkIn(2)], nowIso }).rest, true)
  assert.equal(safeDistance({ runs, checkIns: [checkIn(1)], nowIso }).rest, false)
  assert.equal(safeDistance({ runs, checkIns: [], nowIso }).rest, false)
  assert.equal(safeDistance({ runs: [], checkIns: [checkIn(2)], nowIso }).rest, true)
})

test('a past injury adds caution without changing the number', () => {
  const plain = safeDistance({ runs, checkIns: [], nowIso })
  const hurtBefore = safeDistance({ runs, checkIns: [], nowIso, profile: { pastInjuries: ['knee'] } })
  assert.equal(hurtBefore.limitKm, plain.limitKm)
  assert.equal(hurtBefore.limitKm, 8.8)
  assert.match(hurtBefore.caveat, /past injury/)
  assert.doesNotMatch(plain.caveat, /past injury/)
})
