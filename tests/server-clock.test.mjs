import assert from 'node:assert/strict'
import test from 'node:test'

import { createMonotonicServerClock } from '../node_modules/.tmp/test-dist/utils/server-clock.js'

test('server clock advances from a monotonic source and ignores wall-clock changes', () => {
  let monotonicMs = 100
  const clock = createMonotonicServerClock(() => monotonicMs)

  assert.equal(clock.sync('2026-12-09T08:00:00.000Z'), true)
  const initial = clock.now()

  monotonicMs += 12_500
  assert.equal(clock.now(), initial + 12_500)

  const originalDateNow = Date.now
  Date.now = () => originalDateNow() + 86_400_000
  try {
    assert.equal(clock.now(), initial + 12_500)
  } finally {
    Date.now = originalDateNow
  }
})

test('server clock resynchronizes from a new backend timestamp after reconnect', () => {
  let monotonicMs = 0
  const clock = createMonotonicServerClock(() => monotonicMs)

  assert.equal(clock.sync('2026-12-09T08:00:00.000Z'), true)
  monotonicMs = 30_000
  assert.equal(clock.now(), Date.parse('2026-12-09T08:00:30.000Z'))

  assert.equal(clock.sync('2026-12-09T08:00:35.000Z'), true)
  monotonicMs += 5_000
  assert.equal(clock.now(), Date.parse('2026-12-09T08:00:40.000Z'))
  assert.equal(clock.sync('not-a-date'), false)
})
