import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { getSlotRemainingSeconds } = require('../node_modules/.tmp/test-dist/utils/slot-clock.js')
const { createMonotonicServerClock } = require('../node_modules/.tmp/test-dist/utils/server-clock.js')
const now = Date.parse('2026-12-14T01:00:00Z')
const iso = (seconds) => new Date(now + seconds * 1000).toISOString()
const state = (overrides = {}) => ({
  slotId: 'current', sectionId: 'part', status: 'IN_PROGRESS', allocatedSeconds: 90,
  carryOverSeconds: 0, startedAt: iso(-30), deadlineUtc: iso(60), remainingSeconds: 60,
  ...overrides,
})
const ticket = (overrides = {}) => ({
  activeSlotId: 'current', activeSectionId: 'part', slotStates: [state()],
  sectionStates: [{ sectionId: 'part', deadlineUtc: iso(300) }],
  examDeadlineUtc: iso(600), endTime: iso(900), ...overrides,
})

test('untimed ENT104 slot does not display Backend zero sentinel as expired', () => {
  const untimed = state({ allocatedSeconds: null, deadlineUtc: null, remainingSeconds: 0 })
  assert.equal(getSlotRemainingSeconds(ticket({ activeSlotId: null, slotStates: [untimed] }), now, 'current'), null)
})

test('strict slot countdown uses server deadline and decreases independently of snapshot', () => {
  assert.equal(getSlotRemainingSeconds(ticket(), now), 60)
  assert.equal(getSlotRemainingSeconds(ticket(), now + 12_001), 48)
  assert.equal(getSlotRemainingSeconds(ticket(), now + 60_000), 0)
})

test('reconnect preserves deadline instead of restarting allocated duration', () => {
  const restored = JSON.parse(JSON.stringify(ticket()))
  assert.equal(getSlotRemainingSeconds(restored, now + 45_000), 15)
})

test('missing deadline uses persisted startedAt plus allocation and carry-over, capped by section', () => {
  const restored = ticket({ slotStates: [state({ deadlineUtc: null, carryOverSeconds: 20 })] })
  assert.equal(getSlotRemainingSeconds(restored, now), 80)
  restored.sectionStates[0].deadlineUtc = iso(25)
  assert.equal(getSlotRemainingSeconds(restored, now), 25)
})

test('explicit active slot is selected before stale IN_PROGRESS entries', () => {
  const current = ticket({ slotStates: [state({ slotId: 'previous', deadlineUtc: iso(-1) }), state()] })
  assert.equal(getSlotRemainingSeconds(current, now, 'current'), 60)
  assert.equal(getSlotRemainingSeconds(current, now, 'previous'), null)
})

test('untimed parallel slots select displayed Bài and never borrow another deadline', () => {
  const current = ticket({ activeSlotId: null, slotStates: [state(), state({ slotId: 'untimed', allocatedSeconds: null, deadlineUtc: null })] })
  assert.equal(getSlotRemainingSeconds(current, now, 'untimed'), null)
  assert.equal(getSlotRemainingSeconds(current, now), null)
})

test('terminal, invalid and missing clock states cannot produce false 00:00 or NaN', () => {
  for (const overrides of [
    { status: 'COMPLETED' }, { status: 'NOT_STARTED' }, { allocatedSeconds: 0 },
    { deadlineUtc: 'invalid', startedAt: 'invalid' },
  ]) assert.equal(getSlotRemainingSeconds(ticket({ slotStates: [state(overrides)] }), now), null)
  assert.equal(getSlotRemainingSeconds(ticket({ slotStates: [] }), now), null)
  assert.equal(getSlotRemainingSeconds(ticket(), Number.NaN), null)
})

test('top-level active slot deadline works while detailed runtime is missing', () => {
  assert.equal(getSlotRemainingSeconds(ticket({ slotStates: [], activeSlotDeadlineUtc: iso(40) }), now), 40)
})

test('server monotonic clock prevents local wall-clock changes from altering countdown', () => {
  let elapsed = 0
  const clock = createMonotonicServerClock(() => elapsed)
  clock.sync(now)
  const original = Date.now
  try {
    Date.now = () => now + 86_400_000
    elapsed = 20_000
    assert.equal(getSlotRemainingSeconds(ticket(), clock.now()), 40)
  } finally { Date.now = original }
})
