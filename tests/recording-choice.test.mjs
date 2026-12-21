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
const { archiveUnconfirmedTakes, buildTurnDraftKey, cleanReconciledBackups, loadTicketTurnDrafts, saveTurnDraft } = require('../node_modules/.tmp/test-dist/services/offline-draft.js')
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

test('stopping at deadline counts the new local capture without consuming another server turn', () => {
  const q = { ...question, sectionId: 's' }
  assert.equal(recordingPolicy(q, 'other', 0, false).nextLocalCount, 1)
  assert.equal(recordingPolicy(q, 'other', 0, false, { count: 1, reviewing: true }).nextLocalCount, 2)
  assert.equal(recordingPolicy(q, 'other', 0, false, { count: 2, reviewing: true }).nextLocalCount, undefined)
  assert.equal(recordingPolicy(q, 'target', 0, true).nextLocalCount, undefined)
  assert.equal(recordingPolicy({ ...q, maxReRecordings: 0 }, 'other', 0, false).nextLocalCount, undefined)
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

test('DK-01: ACTIVE resumeState allows proctor help and refund controls, while HOLD/SYNC_ONLY stay sessionControlled', () => {
  const summary = {
    state: 'RECORDING',
    metadata: { captureId: 'cap-1', ticketId: 'ticket-1', startedAtUtc: '2026-12-20T06:00:00Z' },
  }
  const activeControlled = Boolean('ACTIVE' && 'ACTIVE' !== 'ACTIVE')
  const holdControlled = Boolean('HOLD' && 'HOLD' !== 'ACTIVE')
  const syncOnlyControlled = Boolean('SYNC_ONLY' && 'SYNC_ONLY' !== 'ACTIVE')
  assert.equal(activeControlled, false)
  assert.equal(holdControlled, true)
  assert.equal(syncOnlyControlled, true)

  const renderPanel = (sessionControlled) => renderToStaticMarkup(React.createElement(RecordingRecoveryPanel, {
    summary,
    en: true,
    allowPlayback: true,
    remaining: 0,
    sessionControlled,
    report: async () => ({ ticketId: 'ticket-1', status: 'IN_PROGRESS', pendingCount: 0, lastSyncAt: '', incidents: [] }),
    onUse() {},
    onRecord() {},
  }))

  assert.match(renderPanel(activeControlled), /Request proctor help/)
  assert.doesNotMatch(renderPanel(activeControlled), /No recording attempts left\./)
  assert.match(renderPanel(syncOnlyControlled), /No recording attempts left\./)
  assert.doesNotMatch(renderPanel(syncOnlyControlled), /Request proctor help/)

  const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')
  assert.match(appSource, /sessionControlled=\{Boolean\(ticket\.resumeState && ticket\.resumeState !== 'ACTIVE'\)\}/)
  assert.match(appSource, /refundControl=\{\(!ticket\.resumeState \|\| ticket\.resumeState === 'ACTIVE'\) && refund && !recoveryCandidate && !recording && !frozen \?/)
})

test('DK-02: only confirmation queues an audio choice, including after reconnect or timeout', async () => {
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
