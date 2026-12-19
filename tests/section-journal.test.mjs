import test from 'node:test'
import assert from 'node:assert/strict'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import { rememberFinal, readFinal, clearFinal, restoreParts, persistParts } from '../node_modules/.tmp/test-dist/services/section-journal.js'

const end = new Date(5000).toISOString()
const ticket = { id: 'ticket', shiftId: 'shift', courseCode: 'PEN401', studentId: 'student',
  examSetId: 'set', examStartedAt: new Date(0).toISOString(),
  sectionStates: [{ sectionId: 'a', deadlineUtc: end, status: 'IN_PROGRESS' }] }
const report = { ticketId: ticket.id, offlineSections: [
  {sectionId:'b',startsAt:end,deadlineUtc:new Date(9000).toISOString()},
] }

test('LOSS-05 restart resumes only this device, attempt and ticket after the part deadline', async () => {
  globalThis.indexedDB = createFakeIndexedDb()
  const pending = new Set(['a'])
  const rev = await persistParts(ticket, 'device', pending, report)
  assert.deepEqual(await restoreParts(ticket, 'device', 5500), {pending, revision:rev})
  assert.equal((await restoreParts({...ticket, id:'other'}, 'device', 5500)).pending.size, 0)
  await assert.rejects(restoreParts(ticket, 'other', 5500))
  await assert.rejects(restoreParts({...ticket, studentId:'other'}, 'device', 5500))
  await assert.rejects(restoreParts({...ticket, examSetId:'other'}, 'device', 5500))
  const rev2 = await persistParts(ticket, 'device', pending, report, rev)
  await assert.rejects(persistParts(ticket, 'device', new Set(), undefined, rev), /STALE_SECTION_JOURNAL/)
  assert.equal((await restoreParts(ticket, 'device', 5500)).revision, rev2)
  await persistParts(ticket, 'device', new Set(), undefined, rev2)
  assert.equal((await restoreParts(ticket, 'device', 5500)).pending.size, 0)
})

test('LOSS-05 fresh server state prevents replay after time change or confirmation', async () => {
  globalThis.indexedDB = createFakeIndexedDb()
  for (const overrides of [{deadlineUtc:new Date(6000).toISOString()}, {status:'TIMED_OUT'}]) {
    await persistParts(ticket, 'device', new Set(['a']), report)
    const next = {...ticket, sectionStates:[{...ticket.sectionStates[0],...overrides}]}
    assert.equal((await restoreParts(next,'device',5500)).pending.size, 0)
    assert.equal((await restoreParts(ticket,'device',5500)).pending.size, 0)
  }
})

test('Final confirmation survives restart, is device bound and an old ACK cannot remove it', async () => {
  globalThis.indexedDB = createFakeIndexedDb()
  const active = { ...ticket, activeSectionId:'b' }
  const intent = await rememberFinal(active,'device','b')
  assert.deepEqual(await readFinal(active,'device'), intent)
  await assert.rejects(readFinal(active,'other'))
  await assert.rejects(clearFinal(ticket.id,'stale'))
  assert.deepEqual(await rememberFinal(active,'device','b'), intent)
  await clearFinal(ticket.id,intent.revision)
  assert.equal(await readFinal(active,'device'), undefined)
})
