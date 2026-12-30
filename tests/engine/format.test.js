import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatClock, formatDay, formatDuration, formatKm, formatPace } from '../../shared/engine/index.js'

test('formatClock', () => {
  assert.equal(formatClock(1477), '24:37')
  assert.equal(formatClock(6723), '1:52:03')
  assert.equal(formatClock(3599.6), '1:00:00')
  assert.equal(formatClock(59.6), '1:00')
  assert.equal(formatClock(5), '0:05')
})
test('formatPace', () => {
  assert.equal(formatPace(312), '5:12 /km')
  assert.equal(formatPace(299.7), '5:00 /km')
})
test('formatKm', () => {
  assert.equal(formatKm(8200), '8.2 km')
  assert.equal(formatKm(10000), '10.0 km')
  assert.equal(formatKm(21097.5), '21.1 km')
})
test('formatDuration', () => {
  assert.equal(formatDuration(457), '7 min 37 s')
  assert.equal(formatDuration(45), '45 s')
  assert.equal(formatDuration(420), '7 min')
  assert.equal(formatDuration(3600), '1 h')
  assert.equal(formatDuration(19080), '5 h 18 min')
  assert.equal(formatDuration(3599.7), '1 h')
})
test('formatDay uses the time zone of the run', () => {
  assert.equal(formatDay('2026-03-12T20:30:00Z', 0), '12 Mar')
  assert.equal(formatDay('2026-03-12T20:30:00Z', 330), '13 Mar')
})
test('unknown values never print NaN', () => {
  for (const f of [formatClock, formatPace, formatKm, formatDuration, formatDay]) {
    for (const bad of [null, undefined, NaN, 'abc']) assert.equal(f(bad), 'unknown')
  }
})
