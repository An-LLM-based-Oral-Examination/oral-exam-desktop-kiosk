import test from 'node:test'
import assert from 'node:assert/strict'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import { scheduleSnapshots, KeyedQueue, scheduledAdvance, manualAdvance, resolveWritingSnapshot } from '../node_modules/.tmp/test-dist/services/loss-prevention.js'
import { checkLocalStorage, loadWritingDraft, saveWritingDraft, deleteWritingDraft } from '../node_modules/.tmp/test-dist/services/offline-draft.js'
import { recordAnswerReceipt, reconcileSubmission, pruneSubmissionReceipts } from '../node_modules/.tmp/test-dist/services/submission-receipts.js'

test('LOSS-02 persists continuous typing and cancels timers on scope changes', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let saves = 0
  const timer = scheduleSnapshots(() => saves++, 500)
  for (let i=0; i<20; i++) { timer.change(); t.mock.timers.tick(100) }
  assert.equal(saves, 1)
  timer.change()
  t.mock.timers.tick(499)
  assert.equal(saves, 1)
  t.mock.timers.tick(1)
  assert.equal(saves, 2)
  timer.change()
  timer.cancel()
  t.mock.timers.tick(3000)
  assert.equal(saves, 2)
})

test('LOSS-20 a delayed request serializes only its own key and releases after failure', async () => {
  const queue = new KeyedQueue()
  const { promise, resolve } = Promise.withResolvers()
  const results = []
  const a = queue.run('A', async () => { await promise; results.push(1); throw Error('offline') })
  const b = queue.run('A', async () => results.push(2))
  await queue.run('B', async () => results.push(3))
  assert.deepEqual(results, [3])
  resolve()
  await assert.rejects(a)
  await b
  assert.deepEqual(results, [3,1,2])
})

test('LOSS-05 only authorized offline section runs in the original window', () => {
  const start = new Date(10000).toISOString()
  const ticket = { id:'t', activeSectionId:'a', sections:[{sectionId:'a'},{sectionId:'b'}],
    questions:[{sectionId:'b'}], sectionStates:[{sectionId:'a',status:'IN_PROGRESS',deadlineUtc:start},
      {sectionId:'b',status:'NOT_STARTED'}] }
  const grant = {ticketId:'t', offlineSections:[{sectionId:'b',startsAt:start,deadlineUtc:new Date(20000).toISOString()}]}
  assert.equal(scheduledAdvance(ticket, undefined, 10000), null)
  assert.equal(scheduledAdvance(ticket, {...grant,ticketId:'other'}, 10000), null)
  assert.equal(scheduledAdvance(ticket, grant, 9999), null)
  assert.equal(scheduledAdvance(ticket, grant, 20000), null)
  const next = scheduledAdvance(ticket, grant, 13000)
  assert.equal(next.activeSectionId, 'b')
  assert.equal(next.sectionStates[0].status, 'TIMED_OUT')
  assert.equal(next.sectionStates[1].remainingSeconds, 7)
})

test('LOSS-08/18/19 keep unsent empty revisions and incidents, expire only acknowledged ticket receipts', async () => {
  globalThis.indexedDB = createFakeIndexedDb()
  const draft = { ticketId:'t', questionId:'q',questionItemId:null,writtenAnswerText:'first',draftVersion:1 }
  await saveWritingDraft(draft)
  await saveWritingDraft({...draft,writtenAnswerText:'',draftVersion:2})
  assert.equal((await loadWritingDraft('t','q')).writtenAnswerText, '')
  assert.equal(await loadWritingDraft('t2','q'), null)
  const sha256 = 'a'.repeat(64)
  globalThis.window = { kioskApi: { recoveryArchive: async () => true } }
  await recordAnswerReceipt('t','t:x:root',sha256,'submission','essay')
  const answer = { questionId:'x', questionItemId:null, followUpIndex:0, submissionId:'submission',
    state:'RECEIVED', sha256, answerKind:'WRITING' }
  const status = { ticketId:'t', examConfigVersion:'v1', submittedAt:new Date(99).toISOString(),
    status:'SUBMITTED', totalSubmissions:1, requiredAnswers:[answer] }
  const reconcile = (changes = {}, pending = false) =>
    reconcileSubmission('t', 100, pending, 'v1', async () => ({ ...status, ...changes }), 's')
  assert.equal(await reconcile(),false)
  await deleteWritingDraft('t','q')
  assert.equal(await reconcile({},true),false)
  for (const changes of [
    { requiredAnswers:null }, { requiredAnswers:[] }, { requiredAnswers:[answer,answer] },
    { examConfigVersion:'v2' }, { ticketId:'other' }, { status:'IN_PROGRESS' },
    { requiredAnswers:[{...answer, submissionId:'other'}] },
    { requiredAnswers:[{...answer, sha256:'b'.repeat(64)}] }
  ]) assert.equal(await reconcile(changes),false)
  assert.equal(await reconcile(),true)
  const owner = { studentId:'s', getStatus:async () => status }
  assert.equal(await pruneSubmissionReceipts(100+10*86400000-1,owner),0)
  assert.equal(await pruneSubmissionReceipts(100+10*86400000,owner),2)
})

test('LOSS-16 rejects conflicting drafts and retains the latest deletion', () => {
  const older = { draftVersion: 1, writtenAnswerText: 'old' }
  const newer = { draftVersion: 2, writtenAnswerText: '' }
  assert.equal(resolveWritingSnapshot(older, newer), '')
  assert.equal(resolveWritingSnapshot(newer, older), '')
  assert.equal(resolveWritingSnapshot(older, older), 'old')
  assert.throws(() => resolveWritingSnapshot(older, { ...newer, draftVersion: 1 }), /VERSION_CONFLICT/)
})

test('LOSS-15 low IndexedDB quota blocks preflight without deleting an unsent essay', async () => {
  const previous = globalThis.indexedDB
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  globalThis.indexedDB = createFakeIndexedDb()
  const quota = 64 * 1024 * 1024
  let usage = quota - 1024
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { storage: { estimate: async () => ({ quota, usage }) } },
  })
  try {
    await saveWritingDraft({ ticketId: 'quota', questionId: 'q', draftVersion: 1, writtenAnswerText: 'pending' })
    await assert.rejects(checkLocalStorage(), /Insufficient storage/)
    usage = 0
    await checkLocalStorage()
    assert.equal((await loadWritingDraft('quota', 'q')).writtenAnswerText, 'pending')
  } finally {
    globalThis.indexedDB = previous
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator)
    else delete globalThis.navigator
  }
})

test('LOSS-03/15 request success followed by transaction abort must not acknowledge a write', async () => {
  const db = createFakeIndexedDb()
  globalThis.indexedDB = {
    open(...args) {
      const request = db.open(...args)
      queueMicrotask(() => {
        const create = request.result.transaction
        request.result.transaction = (...params) => {
          const tx = create(...params)
          if (params[2]?.durability === 'strict') {
            const store = tx.objectStore
            tx.objectStore = name => {
              const result = store(name)
              const put = result.put
              result.put = value => {
                const op = put(value)
                op.onsuccess = () => {
                  tx.error = new DOMException('Disk full', 'QuotaExceededError')
                  tx.abort()
                }
                return op
              }
              return result
            }
          }
          return tx
        }
      })
      return request
    },
  }
  await assert.rejects(saveWritingDraft({ticketId:'abort',questionId:'q',draftVersion:1,
    writtenAnswerText:'unsafe'}), {name:'QuotaExceededError'})
})

test('Waiting screen describes a blocked submission without showing server error codes', async () => {
  const {toStudentMessage} = await import('../node_modules/.tmp/test-dist/utils/student-message.js')
  const {translateExamMessage} = await import('../node_modules/.tmp/test-dist/i18n/messages.js')
  const notice = toStudentMessage('UNRESOLVED_EXAM_INCIDENT')
  assert.match(notice,/chờ xử lý/)
  assert.match(translateExamMessage(notice),/wait for submission confirmation/)
  assert.match(translateExamMessage(toStudentMessage('Insufficient storage')),/not enough storage/)
})

test('LOSS-14 unapproved replacement consumes a turn, V3 session recovery preserves the interrupted turn only', async () => {
  const { resolveCaptureRecovery } = await import('../node_modules/.tmp/test-dist/services/recording-recovery.js')
  const { recordingAnswerScopeKey } = await import('../node_modules/.tmp/test-dist/services/evidence-audio-recorder.js')
  const metadata = { ticketId: 't', questionId: 'q', questionItemId: 'word1', priorCount: 0, captureId: 'lost' }
  const scope = recordingAnswerScopeKey(metadata)
  const entries = [{ state: 'RECORDING', metadata }]
  assert.equal(resolveCaptureRecovery(entries, scope, 0, 2).remaining, 1)
  entries.push({ state: 'STOPPED', metadata: { ...metadata, captureId: 'next', replacesCaptureId: 'lost' } })
  const replaced = resolveCaptureRecovery(entries, scope, 1, 2)
  assert.equal(replaced.remaining, 0)
  assert.equal(replaced.candidate, undefined)
  assert.equal(resolveCaptureRecovery(entries, recordingAnswerScopeKey({ ...metadata, questionItemId: 'word2' }), 0, 2).remaining, 2)
  entries[1].metadata.grantedByIncidentId = 'resumed-session'
  for (const [max, priorCount, left] of [[1,0,0], [2,0,1], [2,1,0]]) {
    for (const entry of entries) entry.metadata.priorCount = priorCount
    const afterReplacement = resolveCaptureRecovery(entries, scope, priorCount + 1, max)
    assert.equal(afterReplacement.remaining, left)
    assert.equal(afterReplacement.candidate, undefined)
  }
})

test('P2-C06: toStudentMessage maps all recovery and lock error codes to clean Vietnamese messages', async () => {
  const { toStudentMessage } = await import('../node_modules/.tmp/test-dist/utils/student-message.js')
  const codes = [
    'INCIDENT_NOT_OPEN',
    'SYNC_WINDOW_ACTIVE',
    'ANSWER_FINALIZED',
    'SESSION_WORKFLOW_REQUIRED',
    'SESSION_RESUME_REQUIRED',
    'SESSION_SYNC_ONLY',
    'EXAM_ENDED',
    'SECTION_CLOSED',
    'RESUME_NOT_APPROVED',
    'PENDING_ANSWER_SYNC',
    'UNRESOLVED_EXAM_INCIDENT',
    'REASON_REQUIRED',
    'INVALID_DECISION',
    'INVALID_REQUEST',
    'INCIDENT_CONFLICT',
    'TICKET_NOT_IN_PROGRESS',
    'EXAM_NOT_STARTED',
    'SESSION_NOT_HELD',
    'INVALID_INCIDENT',
    'INVALID_HASH',
    'INVALID_QUESTION',
    'INVALID_ITEM',
    'INVALID_COUNT',
  ]
  for (const code of codes) {
    const mapped = toStudentMessage(code)
    assert.ok(mapped.length > 0, `${code} must map to a non-empty message`)
    assert.equal(mapped.includes(code), false, `${code} must not leak raw error code`)
    assert.notEqual(mapped, code, `${code} must map to a localized Vietnamese message`)
  }
})

test('LOSS-05 manual offline finish starts next part now, with no carry or skipped parts', () => {
  const iso = n => new Date(n * 1000).toISOString()
  const ticket = { id:'t', activeSectionId:'a', examDeadlineUtc:iso(200),
    sections:['a','b','c'].map(sectionId=>({sectionId})),
    questions:[{sectionId:'b'},{sectionId:'c'}],
    sectionStates:[{sectionId:'a',sectionOrderIndex:1,status:'IN_PROGRESS',startedAt:iso(1),deadlineUtc:iso(100)},
      {sectionId:'b',sectionOrderIndex:2,status:'NOT_STARTED',allocatedSeconds:20},
      {sectionId:'c',sectionOrderIndex:3,status:'NOT_STARTED',allocatedSeconds:40}] }
  const b = {sectionId:'b',startsAt:iso(100),deadlineUtc:iso(120),allocatedSeconds:20,allowManualNext:true}
  const c = {sectionId:'c',startsAt:iso(120),deadlineUtc:iso(160),allocatedSeconds:40,allowManualNext:true}
  const grant = {ticketId:'t', offlineSections:[b,c]}
  assert.equal(manualAdvance(ticket, grant, 0), null)
  assert.equal(manualAdvance(ticket, grant, 100000), null)
  assert.equal(manualAdvance(ticket, {...grant,offlineSections:[c]}, 2000), null)
  assert.equal(manualAdvance(ticket, {...grant,offlineSections:[{...b,allowManualNext:false}]}, 2000), null)
  assert.equal(manualAdvance({...ticket,sections:[{sectionId:'b',hasStrictSlotTimers:true}]}, grant, 2000), null)
  const second = manualAdvance(ticket, grant, 2000)
  assert.equal(second.sectionStates[0].completedAt,iso(2))
  assert.equal(second.sectionStates[1].deadlineUtc,iso(22))
  assert.equal(scheduledAdvance(second,grant,22000).sectionStates[2].deadlineUtc,iso(62))
  assert.equal(manualAdvance(second,grant,3000).sectionStates[2].deadlineUtc,iso(43))
  assert.equal(manualAdvance({...second,examDeadlineUtc:iso(29)},grant,3000).sectionStates[2].deadlineUtc,iso(29))
})

test('RP-48: sealed Writing retry keeps the newer version, proof and bytes, even after the slot expired', async () => {
  const { writingDelivery } = await import('../node_modules/.tmp/test-dist/services/loss-prevention.js')
  const old = { draftVersion: 1, writtenAnswerText: 'one '.repeat(120).trim() }
  const text = 'two '.repeat(200).trim()
  const local = { writtenAnswerText: text, draftVersion: 2, contentHash: 'hash', seal: { key: 'original' } }
  const ticket = { endTime: '2026-12-30T10:00:00Z', examDeadlineUtc: '2026-12-30T10:15:00Z',
    compensatedSeconds: 300, slotStates: [{ slotId: 'slot', deadlineUtc: '2026-12-30T09:59:30Z' }] }
  for (const now of ['09:59:30', '10:00:05', '10:02:00', '10:02:01']) {
    const plan = writingDelivery(ticket, {structureSlotId:'slot'}, Date.parse('2026-12-30T' + now + 'Z'), local, old, text, 'hash', 1)
    assert.equal(plan.draftVersion, 2)
    assert.equal(plan.sendDirect, true)
    assert.equal(plan.reuseLocal, true)
  }
  assert.throws(() => writingDelivery(ticket, {}, Date.parse(ticket.endTime), local, old, 'other', 'otherhash', 1), /VERSION_CONFLICT/)
  const sealed = {...local, sealedAt: '2026-12-30T09:59:00Z'}
  for (const pending of [local, sealed]) {
    assert.throws(() => writingDelivery(ticket, {}, Date.parse(ticket.endTime), pending, old,
      old.writtenAnswerText, 'old', 1), /VERSION_CONFLICT/)
  }
  assert.throws(() => resolveWritingSnapshot(sealed, {...old, draftVersion:3}), /VERSION_CONFLICT/)
  const plan = writingDelivery(ticket, {}, Date.parse(ticket.endTime), old, old, old.writtenAnswerText, 'old', 1)
  assert.equal(plan.draftVersion, 1)
  assert.equal(plan.sendDirect, true)
})
