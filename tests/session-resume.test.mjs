import test from 'node:test'
import assert from 'node:assert/strict'
import { latestInterruption, restoredGrant, awaitResume } from '../node_modules/.tmp/test-dist/services/session-resume.js'

const interrupted = { state: 'RECORDING', metadata: { captureId: 'a', ticketId: 'ticket' } }
const incident = { id: 'i', kind: 'SESSION_INTERRUPTED', captureId: 'a' }
const snapshot = (resumeState, status) => ({
  ticketId: 'ticket', resumeState, resumeIncidentId: 'i',
  incidents: [{ ...incident, status, canUseGrant: status === 'RESUMED' }],
})
const pause = async () => {}
test('Only a resumed ticket can recover an interrupted attempt; never a finished or replaced take', () => {
  const report = snapshot('ACTIVE', 'RESUMED')
  assert.equal(restoredGrant(report, interrupted), 'i')
  assert.equal(restoredGrant({ ...report, ticketId: 'other' }, interrupted), undefined)
  assert.equal(restoredGrant(snapshot('RESUME_READY', 'APPROVED'), interrupted), undefined)
  assert.equal(restoredGrant(report, { ...interrupted, state: 'STOPPED' }), undefined)
  assert.equal(latestInterruption([interrupted, { metadata: { replacesCaptureId: 'a' }, state: 'STOPPED' }]), undefined)
})
test('HOLD requires forwarding, approval and successful activation; lost response retries the same decision', async () => {
  const states = [], ids = []
  const reports = [snapshot('HOLD', 'DETECTED'), snapshot('HOLD', 'FORWARDED'), snapshot('RESUME_READY', 'APPROVED')]
  const result = await awaitResume({
    reportRecovery: async (_ticket, _pending, input) => {
      assert.equal(input, reports.length === 3 ? incident : undefined)
      return reports.shift()
    },
    resumeTicket: async (_ticket, id) => {
      ids.push(id)
      if (ids.length === 1) throw new TypeError('network')
      return snapshot('ACTIVE', 'RESUMED')
    },
  }, 'ticket', 0, incident, () => true, state => states.push(state), pause)
  assert.equal(result.resumeState, 'ACTIVE')
  assert.deepEqual(ids, ['i', 'i'])
  assert.deepEqual(states, ['reporting', 'waiting', 'forwarded', 'restoring', 'offline'])
})
test('denial, stale ticket and mismatched response never release exam content', async () => {
  const states = []
  const run = reportRecovery => awaitResume({ reportRecovery }, 'ticket', 0, incident, () => true, state => states.push(state), pause)
  assert.equal(await run(async () => snapshot('BLOCKED', 'DENIED')), undefined)
  assert.equal(states.at(-1), 'blocked')
  await assert.rejects(run(async () => ({...snapshot('ACTIVE', 'RESUMED'), ticketId: 'other'})))
  await assert.rejects(run(async () => snapshot('ACTIVE', 'RESUMED')))
})
