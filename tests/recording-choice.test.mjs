import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'

const require = createRequire(import.meta.url)
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { RecordingReview } = require('../node_modules/.tmp/test-dist/components/RecordingReview.js')
const { RecordingRecoveryPanel } = require('../node_modules/.tmp/test-dist/components/RecordingRecoveryPanel.js')
const { recordingPolicy } = require('../node_modules/.tmp/test-dist/utils/recording-policy.js')
const { resolveCaptureRecovery } = require('../node_modules/.tmp/test-dist/services/recording-recovery.js')
const { recordingAnswerScopeKey } = require('../node_modules/.tmp/test-dist/services/evidence-audio-recorder.js')
const { invalidExpiredTakes, queueExpiredTakes, archiveUnconfirmedTakes, buildTurnDraftKey, cleanReconciledBackups, loadTicketTurnDrafts, saveTurnDraft } = require('../node_modules/.tmp/test-dist/services/offline-draft.js')
const { executeTurnUploadAndSubmit, flushPendingTurnDraftsQueue } = require('../node_modules/.tmp/test-dist/services/turn-sync.js')

const server = {
  questionItemId: 'target', recordingCount: 2, selectedTakeNumber: 1,
  takes: [{ takeNumber: 2, playbackUrl: 'second' }, { takeNumber: 1, playbackUrl: 'first' }],
}
const question = { maxReRecordings: 1, recordingStates: [server] }
function render(policy) {
  return renderToStaticMarkup(React.createElement(RecordingReview, {
    policy, busy: false, onPlaying() {}, onRecord() {}, onSend() {}, onChooseTake() {},
  }))
}

test('Phase 1 acceptance matrix keeps MaxReRecordings and Confirm semantics stable', () => {
  for (const maxReRecordings of [0, 1, 2]) {
    const q = { sectionId: 'part-1', maxReRecordings }
    const initial = recordingPolicy(q, null, 0, false)
    assert.equal(initial.nextLocalCount, maxReRecordings === 0 ? undefined : 1)
    assert.equal(initial.reviewBeforeSending, false)

    if (maxReRecordings === 0) continue

    const first = recordingPolicy(q, null, 0, false, {
      count: 1,
      reviewing: true,
      selectedTakeNumber: 1,
      takes: [{ takeNumber: 1, audio: new Blob(['take-1']) }],
    })
    assert.equal(first.canChoose, true)
    assert.equal(first.nextLocalCount, 2)

    const confirmed = recordingPolicy(q, null, 0, false, {
      count: 1,
      isFinalized: true,
      selectedTakeNumber: 1,
      takes: [{ takeNumber: 1, audio: new Blob(['take-1']) }],
    })
    assert.equal(confirmed.isFinalized, true)
    assert.equal(confirmed.nextLocalCount, undefined)
    assert.deepEqual(confirmed.takes.map(take => take.takeNumber), [1])

    if (maxReRecordings === 2) {
      const third = recordingPolicy(q, null, 0, false, {
        count: 3,
        reviewing: true,
        selectedTakeNumber: 2,
        takes: [1, 2, 3].map(takeNumber => ({ takeNumber, audio: new Blob([`take-${takeNumber}`]) })),
      })
      assert.equal(third.nextLocalCount, undefined)
      assert.equal(third.remaining, 0)
      assert.equal(third.canChoose, true)
    }
  }

  const roleplay = recordingPolicy({ sectionId: 'part-4', archetypeCode: 'AI_ROLEPLAY', maxReRecordings: 2 }, null, 0, false)
  assert.equal(roleplay.reviewBeforeSending, true)
  assert.equal(roleplay.nextLocalCount, 1)
})

test('stopping at deadline counts the new local capture without consuming another server turn', () => {
  const q = { ...question, sectionId: 's' }
  assert.equal(recordingPolicy(q, 'other', 0, false).nextLocalCount, 1)
  assert.equal(recordingPolicy(q, 'other', 0, false, { count: 1, reviewing: true }).nextLocalCount, 2)
  assert.equal(recordingPolicy(q, 'other', 0, false, { count: 2, reviewing: true }).nextLocalCount, undefined)
  assert.equal(recordingPolicy(q, 'target', 0, true).nextLocalCount, undefined)
  assert.equal(recordingPolicy({ ...q, maxReRecordings: 0 }, 'other', 0, false).nextLocalCount, undefined)
})

test('repeated interruptions preserve the original take number and recording ceiling', () => {
  for (const max of [1, 2, 3]) {
    for (let priorCount = 0; priorCount < max; priorCount++) {
      const metadata = { ticketId: 't', questionId: 'q', questionItemId: 'item', captureId: 'lost', priorCount }
      const scope = recordingAnswerScopeKey(metadata)
      const entries = [{ state: 'RECORDING', metadata }]
      let previous = metadata.captureId
      for (const id of ['first', 'second']) {
        entries.push({ state: 'RECORDING', metadata: {
          ...metadata, captureId: id, replacesCaptureId: previous, replacementIncidentId: 'incident-' + id,
        } })
        const review = resolveCaptureRecovery(entries, scope, priorCount, max)
        assert.equal(review.candidate.metadata.captureId, id)
        assert.equal(review.remaining, max - priorCount - 1)
        previous = id
      }
      entries.at(-1).state = 'STOPPED'
      const after = resolveCaptureRecovery(entries, scope, priorCount + 1, max)
      assert.equal(after.candidate, undefined)
      assert.equal(after.remaining, max - priorCount - 1)
      const q = { sectionId: 's', maxReRecordings: max - 1, allowRecordingPlayback: false }
      const policy = recordingPolicy(q, 'item', 0, false, { count: priorCount })
      assert.equal(policy.nextLocalCount, max === 1 ? undefined : priorCount + 1)
      assert.equal(recordingPolicy(q, 'item', 0, false, { count: max }).remaining, 0)
    }
  }
})

test('only existing unsealed server takes permit legacy selection', () => {
  assert.equal(recordingPolicy(question, 'target', 0, true).legacySelection, true)
  assert.equal(recordingPolicy(question, 'target', 1, false).legacySelection, false)
  const local = { count: 1, takes: [{ takeNumber: 1 }] }
  const bare = { ...question, recordingStates: [{ questionItemId: 'target', recordingCount: 1 }] }
  assert.equal(recordingPolicy(bare, 'target', 0, true, local).canChoose, false)
  const fresh = recordingPolicy(question, 'other', 0, false, { ...local, reviewing: true })
  assert.equal(fresh.canChoose, true)
  assert.equal(fresh.legacySelection, false)
  assert.equal(recordingPolicy({ ...question, recordingStates: [{ ...server, isFinalized: true }] }, 'target', 0, true).legacySelection, false)
})

test('restored recording options select the saved take and do not cross item boundaries', () => {
  const policy = recordingPolicy(question, 'target', 0, true)
  assert.equal(policy.remaining, 0)
  assert.equal(policy.playback, 'first')
  assert.deepEqual(policy.takes.map(t => t.takeNumber), [1, 2])
  const html = render(policy)
  assert.match(html, /<input[^>]*checked=""[^>]*value="1"/)
  assert.equal(html.match(/class="take-play"/g)?.length, 2)
  assert.doesNotMatch(html, /take-record/)
  assert.match(html, /take-finalize/)
  assert.equal(recordingPolicy(question, 'other', 0, false).takes.length, 0)
})

test('playback disabled keeps choices but hides all playback controls', () => {
  const policy = recordingPolicy({ ...question, allowRecordingPlayback: false }, 'target', 0, true)
  assert.equal(policy.playback, null)
  assert.ok(policy.takes.every(t => t.playback == null))
  const html = render(policy)
  assert.equal(html.match(/type="radio"/g)?.length, 2)
  assert.doesNotMatch(html, /take-play|Nghe lại/)
})

test('finalized server answer supersedes a provisional choice, blocks edits and retains only selected playback', () => {
  const policy = recordingPolicy({
    maxReRecordings: 3, recordingStates: [{ ...server, isFinalized: true }],
  }, 'target', 0, true, { count: 2, selectedTakeNumber: 2, audio: new Blob(['second']) })
  assert.equal(policy.remaining, 0)
  assert.equal(policy.selectedTakeNumber, 1)
  assert.equal(policy.playback, 'first')
  assert.equal(policy.takes.length, 1)
  assert.doesNotMatch(render(policy), /take-finalize|take-record|type="radio"/)
})

test('roleplay can choose a local take before sending but never edit a sent turn', () => {
  const q = { questionTypeCode: 'AI_ROLEPLAY', maxReRecordings: 2 }
  const first = new Blob(['first'])
  const draft = { reviewing: true, count: 2, takes: [{ takeNumber: 1, audio: first }, { takeNumber: 2, audio: new Blob(['last']) }] }
  const current = recordingPolicy(q, null, 1, false, draft)
  assert.equal(current.selectedTakeNumber, 2)
  const selected = recordingPolicy(q, null, 1, false, { ...draft, selectedTakeNumber: 1 })
  assert.equal(selected.playback, first)
  assert.match(render(selected), /Gửi câu trả lời/)
  assert.doesNotMatch(render(selected), /take-finalize/)
  assert.equal(recordingPolicy(q, null, 1, true, draft).canChoose, false)
})

test('DK-01: recovered audio accepts the session grant even if regular attempts remain', () => {
  const summary = {
    state: 'RECORDING',
    metadata: { captureId: 'cap-1', ticketId: 'ticket-1', startedAtUtc: '2026-12-20T06:00:00Z' },
  }
  const renderPanel = (remaining, replacementIncidentId) => renderToStaticMarkup(React.createElement(RecordingRecoveryPanel, {
    summary,
    en: true,
    allowPlayback: true,
    remaining, replacementIncidentId,
    onUse() {},
    onRecord() {},
  }))

  assert.match(renderPanel(0), /No recording attempts left/)
  assert.doesNotMatch(renderPanel(0), /Request proctor help/)
  assert.match(renderPanel(1), /Use next attempt/)
  for (const left of [0, 1]) {
    assert.match(renderPanel(left, 'session'), /Re-record interrupted answer/)
    assert.doesNotMatch(renderPanel(left, 'session'), /Use next attempt/)
  }
})

test('M2 RP-16: preload seals the stop time once and binds the third turn to its parent', async () => {
  const ts = require('typescript')
  const { runInNewContext } = require('node:vm')
  const source = readFileSync(path.join(rootDir, 'electron/preload.ts'), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 } }).outputText
  let bridge
  let now = 200
  runInNewContext(js, { exports: {}, process: { env: {} }, crypto, TextEncoder, btoa,
    performance: { now: () => now },
    require: () => ({ contextBridge: { exposeInMainWorld: (_, api) => { bridge = api } } }) })
  const key = await bridge.beginSealClock('ticket')
  const publicKey = await crypto.subtle.importKey('spki', Buffer.from(key, 'base64'),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const check = (seal, message) => crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' },
    publicKey, Buffer.from(seal.signature, 'base64'), new TextEncoder().encode(message))
  const hash = 'a'.repeat(64)
  now = 1200
  bridge.markRoleplayStop('ticket', 'q', null, 2, 'parent')
  now += 300
  const child = await bridge.sealAnswer('ticket', 'q', null, hash, undefined, 2, 'parent')
  assert.equal(child.elapsedMs, 1000)
  assert.equal(await check(child, 'ticket|q|-|' + hash + '|1000|2|parent'), true)
  assert.equal(child.parentSubmissionId, 'parent')
  assert.equal(child.followUpIndex, 2)
  assert.equal(await bridge.sealAnswer('ticket', 'q', null, hash, undefined, 2), undefined)
  assert.equal((await bridge.sealAnswer('ticket', 'q', null, hash, undefined, 2, 'parent')).elapsedMs, 1300)
  const root = await bridge.sealAnswer('ticket', 'q', null, hash)
  assert.equal(await check(root, 'ticket|q|-|' + hash + '|1300'), true)
})

test('M2 RP-49: verified third turn is recovered before upload, mismatches stay encrypted', async t => {
  const { roleplayDecision, sealExpiredRoleplays, flushRoleplayDecisions } = require('../node_modules/.tmp/test-dist/services/roleplay-journal.js')
  const { sha256HexAndBase64 } = require('../node_modules/.tmp/test-dist/utils/crypto.js')
  const old = { window: globalThis.window, indexedDB: globalThis.indexedDB }
  t.after(() => Object.assign(globalThis, old))
  const seal = { key: 'key', signature: 'signature', elapsedMs: 200, followUpIndex: 2, parentSubmissionId: 'second' }
  const calls = []
  globalThis.window = { kioskApi: { recoveryArchive: async () => true, sealAnswer: async (...args) => {
    calls.push(args)
    return seal
  } } }
  globalThis.indexedDB = createFakeIndexedDb()
  const ticket = { id: 'm2', shiftId: 'shift', studentId: 'sv', resumeState: 'ACTIVE',
    questions: [{ questionId: 'q', archetypeCode: 'AI_ROLEPLAY', roleplayResponseMode: 'TEXT_ONLY' }] }
  const audio = new Blob(['third turn'], { type: 'audio/webm' })
  const { hex } = await sha256HexAndBase64(audio)
  const draftKey = buildTurnDraftKey(ticket.id, 'q', 2, null)
  await saveTurnDraft({ metadata: { draftKey, ticketId: ticket.id, shiftId: ticket.shiftId, studentId: ticket.studentId,
    questionId: 'q', followUpIndex: 2, parentSubmissionId: 'second', sha256: hex, stage: 'AUDIO_UPLOADED',
    objectKey: 'audio/3.webm', queued: true }, audio })
  assert.deepEqual(calls, [['m2', 'q', null, hex, undefined, 2, 'second']])
  ticket.questions[0].structureSlotId = 'slot'
  ticket.questions[0].sectionId = 'part'
  await sealExpiredRoleplays(ticket, { slotId: 'later' })
  assert.equal(await roleplayDecision(ticket.id, 'q'), null)
  await sealExpiredRoleplays(ticket, { slotId: 'slot' })
  const finishes = []
  const finish = () => flushRoleplayDecisions({ finishRoleplay: async (...args) => { finishes.push(args) } }, ticket)
  await finish()
  assert.equal(finishes.length, 0)
  const receipt = { submissionId: 'third', parentSubmissionId: 'second', followUpIndex: 2,
    questionId: 'q', audioHashSha256: hex, roleplayResponseMode: 'TEXT_ONLY' }
  let accepted
  let writes = 0
  const unexpected = async () => { writes++; throw Error('unexpected write') }
  const apiClient = { getTicketState: async () => ({ ticketId: 'm2', followUps: [receipt] }),
    createQuestionAudioUploadAuthorization: unexpected, uploadAudio: unexpected, submitQuestionAnswer: unexpected,
    requestNextFollowUp: unexpected }
  const run = () => flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: true,
    onAccepted: (_, result) => { accepted = result } })
  for (const [key, incorrect] of [['parentSubmissionId', 'first'], ['audioHashSha256', '0'.repeat(64)]]) {
    const saved = receipt[key]
    receipt[key] = incorrect
    await assert.rejects(run(), /receipt mismatch/)
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 1)
    receipt[key] = saved
  }
  await run()
  await run()
  const { ApiProblemError } = require('../node_modules/.tmp/test-dist/services/api.js')
  await flushRoleplayDecisions({ finishRoleplay: async () => {
    throw new ApiProblemError({ detail: 'ROLEPLAY_RECEIPTS_PENDING' }, 409)
  } }, ticket)
  assert.equal(await roleplayDecision(ticket.id, 'q'), 'sealed')
  await assert.rejects(flushRoleplayDecisions({ finishRoleplay: async () => { throw Error('lost ack') } }, ticket), /lost ack/)
  assert.equal(await roleplayDecision(ticket.id, 'q'), 'sealed')
  await finish()
  await sealExpiredRoleplays(ticket, { sectionId: 'part' })
  await finish()
  assert.deepEqual(finishes, [['m2', 'q']])
  assert.equal(await roleplayDecision(ticket.id, 'q'), 'received')
  assert.equal(accepted.submissionId, 'third')
  assert.equal(accepted.canRequestFollowUp, false)
  assert.equal(writes, 0)
  assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
})

test('DK-02: only confirmation queues an audio choice, including after reconnect or timeout', async t => {
  const originalWindow = globalThis.window
  t.after(() => { globalThis.window = originalWindow })
  globalThis.window = { kioskApi: { recoveryArchive: async () => true } }
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticket = {
      id: 'ticket-dk02',
      shiftId: 'shift-1',
      studentId: 'sv-1',
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 0,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      questions: [{ questionId: 'q1', sectionId: 'sec-1', maxReRecordings: 1 }],
    }
    const draftKey = buildTurnDraftKey(ticket.id, 'q1', 0, null)
    const now = '2026-12-20T06:00:00Z'
    await saveTurnDraft({
      metadata: {
        draftKey,
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        questionId: 'q1',
        questionItemId: null,
        sectionId: 'sec-1',
        structureSlotId: 'slot-1',
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        initialVoiceTranscript: null,
        transcriptWhisper: '',
        timestampsWhisper: null,
        timeSpentSeconds: 9,
        isManuallyEdited: false,
        objectKey: null,
        sha256: null,
        sha256Base64: null,
        uploadAuthorization: null,
        expectedRecordingCount: 0,
        reviewCount: 2,
        selectedTakeNumber: 1,
        stage: 'RECORDED',
        createdAt: now,
        updatedAt: now,
      },
      audio: new Blob(['review-take-1'], { type: 'audio/webm' }),
    })

    const uploaded = []
    const submitted = []
    const apiClient = {
      async createQuestionAudioUploadAuthorization() {
        return { objectKey: 'audio/q1.webm', uploadUrl: 'https://example.test/q1.webm', expiresAt: '2099-01-01T00:00:00Z' }
      },
      async uploadAudio(_authz, audio) {
        uploaded.push(await audio.text())
      },
      async submitQuestionAnswer(_ticketId, _questionId, body) {
        submitted.push(body)
        return {
          submissionId: 'sub-1',
          ticketId: ticket.id,
          questionId: 'q1',
          followUpIndex: 0,
          recordingCount: 2,
          audioHashSha256: body.audioHashSha256,
          canRequestFollowUp: false,
        }
      },
      async requestNextFollowUp() {
        return { hasMoreFollowUp: false, isProcessing: false, followUpIndex: 0, maxFollowUpQuestions: 0, parentSubmissionId: 'sub-1', questionId: 'q1', followUpPrompt: null }
      },
      async getTicketState() {
        return { followUps: [] }
      },
    }

    await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: true })
    assert.equal(uploaded.length, 0)
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 1)

    await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: false })
    const [review] = await loadTicketTurnDrafts(ticket.id)
    await assert.rejects(executeTurnUploadAndSubmit({ ticket, apiClient, resume: review.metadata }),
      /confirmation required/)
    assert.equal(uploaded.length, 0)
    assert.equal(submitted.length, 0)
    await saveTurnDraft({ ...review, metadata: { ...review.metadata, queued: true } })
    await archiveUnconfirmedTakes(ticket.id)
    await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: true })
    assert.deepEqual(uploaded, ['review-take-1'])
    assert.equal(submitted.length, 1)
    assert.equal(submitted[0].confirmedTakeNumber, 1)
    assert.equal(submitted[0].localRecordingCount, 2)
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)

    const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')
    assert.doesNotMatch(appSource, /includeReviewDrafts/)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('closing a scope preserves encrypted unconfirmed takes outside the queue and receipt cleanup', async () => {
  const previous = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  let db
  try {
    const ticketId = 'archive-ticket'
    for (const sectionId of ['part1', 'part2']) {
      const metadata = { ticketId, sectionId, questionId: sectionId, followUpIndex: 0,
        draftKey: buildTurnDraftKey(ticketId, sectionId, 0), createdAt: new Date().toISOString(), stage: 'RECORDED' }
      for (const reviewCount of [1, 2]) {
        await saveTurnDraft({ metadata: { ...metadata, reviewCount }, audio: new Blob(['take-' + reviewCount]) })
      }
    }
    await archiveUnconfirmedTakes(ticketId, metadata => metadata.sectionId === 'part1')
    assert.deepEqual((await loadTicketTurnDrafts(ticketId)).map(d => d.metadata.sectionId), ['part2'])
    assert.equal((await loadTicketTurnDrafts(ticketId, true)).length, 2)
    await archiveUnconfirmedTakes(ticketId)
    await archiveUnconfirmedTakes(ticketId)
    assert.deepEqual(await loadTicketTurnDrafts(ticketId), [])
    assert.deepEqual(await loadTicketTurnDrafts(ticketId, true), [])
    assert.equal(await cleanReconciledBackups(ticketId, new Set()), true)
    const read = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db = await read(indexedDB.open('oral-exam-desktop-kiosk'))
    const rows = await read(db.transaction('encrypted-turn-drafts').objectStore('encrypted-turn-drafts').getAll())
    assert.equal(rows.length, 6)
    assert.ok(rows.every(row => row.evidenceOnly && row.audioCiphertext.byteLength > 0))
  } finally {
    db?.close()
    globalThis.indexedDB = previous
  }
})

test('automatic expiry selects the latest committed take per turn and never changes confirmed audio', async () => {
  const previous = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    for (const followUpIndex of [0,1,2]) {
      const draftKey = buildTurnDraftKey('exam','q',followUpIndex)
      for (const reviewCount of [1,2,3]) {
        const audio = new Blob(['answer-' + reviewCount])
        const { hex } = await require('../node_modules/.tmp/test-dist/utils/crypto.js').sha256HexAndBase64(audio)
        const metadata = { draftKey, ticketId:'exam', questionId:'q', followUpIndex,
          reviewCount, createdAt: new Date(0).toISOString(), sha256:hex, stage:'RECORDED' }
        await saveTurnDraft({metadata,audio},true,()=>reviewCount*1000)
        if (followUpIndex === 2) {
          await saveTurnDraft({metadata:{...metadata,queued:true,selectedTakeNumber:1},audio},false)
          break
        }
      }
    }
    assert.equal(await queueExpiredTakes('exam',()=>3000),2)
    assert.equal(await queueExpiredTakes('exam',()=>4000),0)
    for (const {audio,metadata} of await loadTicketTurnDrafts('exam')) {
      const expected = metadata.followUpIndex === 2 ? 1 : 2
      assert.equal(metadata.selectedTakeNumber,expected)
      assert.equal(await audio.text(),'answer-'+expected)
      assert.equal(metadata.queued,true)
    }
  } finally { globalThis.indexedDB = previous }
})

test('an explicit confirmation committed during timeout wins over the stale automatic choice', async () => {
  const previous = globalThis.indexedDB
  const originalWindow = globalThis.window
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const audio = new Blob(['saved'])
    const { hex } = await require('../node_modules/.tmp/test-dist/utils/crypto.js').sha256HexAndBase64(audio)
    const metadata = { ticketId:'race', questionId:'q', draftKey:buildTurnDraftKey('race','q',0),
      followUpIndex:0, reviewCount:1, createdAt:new Date(0).toISOString(), sha256:hex, stage:'RECORDED' }
    await saveTurnDraft({metadata,audio},true,()=>100)
    globalThis.window = { kioskApi:{ sealAnswer:async () => {
      await saveTurnDraft({audio,metadata:{...metadata,queued:true,selectedTakeNumber:1,seal:{key:'confirmed'}}},false)
    } } }
    await assert.rejects(queueExpiredTakes('race',()=>200),/Draft changed/)
    assert.equal(await queueExpiredTakes('race',()=>200),0)
    const [saved] = await loadTicketTurnDrafts('race')
    assert.equal(saved.metadata.seal.key,'confirmed')
  } finally {
    globalThis.indexedDB = previous
    globalThis.window = originalWindow
  }
})

test('expiry keeps a durable incident only for attempted turns without a completed take', async () => {
  const old = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const draftKey = buildTurnDraftKey('invalid','q',2)
    await saveTurnDraft({ metadata: {draftKey,ticketId:'invalid',questionId:'q',followUpIndex:2,
      reviewCount:1,stage:'RECORDED',sha256:'bad'},audio:new Blob(['bad']) },true,()=>2000)
    assert.equal(await queueExpiredTakes('invalid',()=>1000),0)
    await archiveUnconfirmedTakes('invalid',undefined,1000)
    const reports = await invalidExpiredTakes('invalid')
    assert.equal(reports.length,1)
    assert.equal(reports[0].captureId,'turn-2')
    assert.ok(reports[0].id)
    assert.deepEqual(await invalidExpiredTakes('invalid'),reports)
    assert.deepEqual(await invalidExpiredTakes('blank'),[])
  } finally { globalThis.indexedDB = old }
})

const { chooseLocalTake, hasSealedExpiredTake } = require('../node_modules/.tmp/test-dist/services/offline-draft.js')
const { sha256HexAndBase64 } = require('../node_modules/.tmp/test-dist/utils/crypto.js')
const { toStudentMessage } = require('../node_modules/.tmp/test-dist/utils/student-message.js')

async function setupReview(t) {
  const previous = globalThis.indexedDB
  const bridge = globalThis.window
  t.after(() => { globalThis.indexedDB = previous; globalThis.window = bridge })
  globalThis.indexedDB = createFakeIndexedDb()
  globalThis.window = { kioskApi: { sealAnswer: async (_id, _q, _item, hash) =>
    ({ key: 'original', signature: hash, elapsedMs: 1 }) } }
  const ticket = { id: 'phase4', studentId: 'student', shiftId: 'shift', deviceId: 'device' }
  const draftKey = buildTurnDraftKey(ticket.id, 'role', 1)
  for (const reviewCount of [1, 2]) {
    const audio = new Blob(['voice-' + reviewCount])
    const hash = await sha256HexAndBase64(audio)
    await saveTurnDraft({ audio, metadata: { draftKey, ticketId: ticket.id, questionId: 'role',
      studentId: ticket.studentId, shiftId: ticket.shiftId, deviceId: ticket.deviceId,
      followUpIndex: 1, parentSubmissionId: 'dialogue', sha256: hash.hex, sha256Base64: hash.base64,
      reviewCount, createdAt: new Date(100 * reviewCount).toISOString(), stage: 'RECORDED' } }, true, () => 100 * reviewCount)
  }
  return { ticket, draftKey }
}

test('Phase 4: preview survives restart, sealed sync after expiry picks latest, scoped to device and student', async t => {
  const { ticket, draftKey } = await setupReview(t)
  await assert.rejects(chooseLocalTake({ ...ticket, deviceId: 'wrong' }, draftKey, 1, false, 245), /Recording unavailable/)
  await assert.rejects(chooseLocalTake({ ...ticket, id: 'other' }, draftKey, 1, false, 245), /Recording unavailable/)
  const preview = await chooseLocalTake(ticket, draftKey, 1, false, 250)
  assert.equal(await preview.audio.text(), 'voice-1')
  const expiry = () => 300
  assert.equal(await hasSealedExpiredTake(ticket, 'wrong', expiry), false)
  assert.equal(await hasSealedExpiredTake({ ...ticket, studentId: 'other' }, 'device', expiry), false)
  assert.equal(await hasSealedExpiredTake(ticket, 'device', expiry), true)
  const [before] = await loadTicketTurnDrafts(ticket.id)
  assert.equal(before.metadata.selectedTakeNumber, 1)
  assert.ok(!before.metadata.queued)
  globalThis.window.kioskApi.sealAnswer = async () => { throw new Error('cannot re-seal after restart') }
  assert.equal(await queueExpiredTakes(ticket.id, expiry, { ticket, deviceId: 'device' }), 1)
  const [queued] = await loadTicketTurnDrafts(ticket.id)
  assert.equal(await queued.audio.text(), 'voice-2')
  assert.equal(queued.metadata.seal.signature, queued.metadata.sha256)
  assert.equal(queued.metadata.selectedTakeNumber, 2)
  assert.equal(queued.metadata.reviewCount, 2)
  assert.equal(await queueExpiredTakes(ticket.id, expiry, { ticket, deviceId: 'device' }), 0)
  assert.deepEqual(await invalidExpiredTakes(ticket.id), [])
})

test('Phase 4: queued selection cannot be replaced or uploaded with another blob', async t => {
  const { ticket, draftKey } = await setupReview(t)
  await chooseLocalTake(ticket, draftKey, 1, false, 250)
  const confirmed = await chooseLocalTake(ticket, draftKey, 1, true, 260)
  await assert.rejects(chooseLocalTake(ticket, draftKey, 2, false, 270), /Recording unavailable/)
  assert.equal(await queueExpiredTakes(ticket.id, () => 300), 0)
  let calls = 0
  await assert.rejects(executeTurnUploadAndSubmit({ ticket: { ...ticket, questions: [] }, questionId: 'role',
    followUpIndex: 1, audio: new Blob(['voice-2']), resume: confirmed.metadata,
    apiClient: { createQuestionAudioUploadAuthorization() { calls++ } } }), /integrity verification failed/)
  assert.equal(calls, 0)
  const [pending] = await loadTicketTurnDrafts(ticket.id)
  assert.equal(pending.metadata.selectedTakeNumber, 1)
  assert.equal(await pending.audio.text(), 'voice-1')
  assert.equal(pending.metadata.queued, true)
})

test('Phase 4: internal recording errors give a student-safe message', () => {
  for (const error of ['Audio receipt mismatch', 'Unexpected audio receipt', 'Recording unavailable',
    'Draft changed during expiry', 'Pending review', 'Audio draft integrity verification failed.']) {
    assert.match(toStudentMessage(error), /Giám thị/)
  }
})

test('Phase 4: late metadata cannot replace a confirmed head or alter its completion time', async t => {
  const { ticket, draftKey } = await setupReview(t)
  const [second] = await loadTicketTurnDrafts(ticket.id)
  const update = { ...second, metadata: { ...second.metadata, transcriptWhisper: 'updated', savedAtMs: undefined } }
  await saveTurnDraft(update, true, () => 500)
  assert.equal((await loadTicketTurnDrafts(ticket.id))[0].metadata.savedAtMs, 200)
  await chooseLocalTake(ticket, draftKey, 1, false, 270)
  await chooseLocalTake(ticket, draftKey, 1, true, 280)
  await assert.rejects(saveTurnDraft(update, true, () => 600), /Draft changed/)
  const [head] = await loadTicketTurnDrafts(ticket.id)
  assert.equal(head.metadata.queued, true)
  assert.equal(await head.audio.text(), 'voice-1')
  const { deleteTurnDraft } = require('../node_modules/.tmp/test-dist/services/offline-draft.js')
  await deleteTurnDraft(draftKey, head.metadata.sha256)
  await assert.rejects(saveTurnDraft(update, true, () => 700), /Draft changed/)
  assert.deepEqual(await loadTicketTurnDrafts(ticket.id), [])
})

test('Phase 4: no fallback to an older seal or re-signing after expiry', async t => {
  const { ticket, draftKey } = await setupReview(t)
  globalThis.window.kioskApi.sealAnswer = async () => undefined
  const [head] = await loadTicketTurnDrafts(ticket.id)
  const audio = new Blob(['voice-3'])
  const { hex, base64 } = await sha256HexAndBase64(audio)
  await saveTurnDraft({ audio, metadata: { ...head.metadata, draftKey, reviewCount: 3, seal: undefined,
    sha256: hex, sha256Base64: base64 } }, true, () => 250)
  const expiry = () => 300
  assert.equal(await hasSealedExpiredTake(ticket, 'device', expiry), false)
  await assert.rejects(queueExpiredTakes(ticket.id, expiry, {ticket, deviceId: 'device'}), /Invalid recording scope/)
  assert.equal(await (await loadTicketTurnDrafts(ticket.id))[0].audio.text(), 'voice-3')
  assert.equal((await loadTicketTurnDrafts(ticket.id, true)).length, 3)
})
