import { installFocusDom } from './helpers/focus-dom.mjs'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClient, ApiProblemError } from '../node_modules/.tmp/test-dist/services/api.js'
import {
  buildTurnDraftKey,
  invalidExpiredTakes,
  buildWritingDraftKey,
  buildMediaCacheKey,
  clearTicketDrafts,
  loadMediaCacheEntry,
  loadWritingDraft,
  loadPendingAntiCheatLogs,
  loadTicketTurnDrafts,
  pendingRecoveryData,
  savePendingAntiCheatLog,
  saveMediaCacheEntry,
  saveTurnDraft,
  saveWritingDraft,
} from '../node_modules/.tmp/test-dist/services/offline-draft.js'
import {
  executeTurnUploadAndSubmit,
  flushPendingAntiCheatLogsQueue,
  flushPendingTurnDraftsQueue,
} from '../node_modules/.tmp/test-dist/services/turn-sync.js'
import { sha256HexAndBase64 } from '../node_modules/.tmp/test-dist/utils/crypto.js'
import { resolveQuestionImageUrl } from '../node_modules/.tmp/test-dist/utils/question-image.js'
import { PreCheckScreen } from '../node_modules/.tmp/test-dist/screens/PreCheckScreen.js'
import { LobbyScreen } from '../node_modules/.tmp/test-dist/screens/LobbyScreen.js'
import { canCheckInAt, needsLateApproval } from '../node_modules/.tmp/test-dist/utils/exam-window.js'
import { ExamScreen } from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'
import { WritingAnswerPanel } from '../node_modules/.tmp/test-dist/components/WritingAnswerPanel.js'
import { ExamLanguageContext } from '../node_modules/.tmp/test-dist/i18n/exam.js'
import { WaitingTicketScreen } from '../node_modules/.tmp/test-dist/screens/WaitingTicketScreen.js'
import { BlockedScreen } from '../node_modules/.tmp/test-dist/screens/BlockedScreen.js'

globalThis.window = { kioskApi: { recoveryArchive: async () => true } }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8')
const require = createRequire(import.meta.url)

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeTicket(overrides = {}) {
  return {
    id: 'ticket-1',
    shiftId: 'shift-1',
    shiftName: 'Ca 1',
    roomLab: 'P201',
    startTime: '2026-11-27T08:00:00Z',
    endTime: '2026-11-27T09:00:00Z',
    shiftStatus: 'in_progress',
    requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky SE',
    studentId: 'student-1',
    seatNumber: 5,
    status: 'IN_PROGRESS',
    examSetId: 'set-1',
    examSetCode: 'DE01',
    examInputMode: 'VoiceWithTranscriptEdit',
    transcriptBufferSeconds: 60,
    hasFollowUp: true,
    maxFollowUpQuestions: 2,
    serverTimeUtc: '2026-11-27T08:05:00Z',
    questions: [
      {
        questionId: 'q1',
        orderIndex: 1,
        title: 'SOLID Principles',
        content: 'Trinh bay nguyen ly DIP',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: '/uploads/questions/202611/diagram.png',
        imageDescription: 'So do DIP',
      },
    ],
    ...overrides,
  }
}

test('M4: sha256HexAndBase64 computes matching hex and Base64 digests', async () => {
  const payload = Buffer.from('oral-exam-audio-sample')
  const expectedHex = createHash('sha256').update(payload).digest('hex')
  const expectedBase64 = createHash('sha256').update(payload).digest('base64')
  const blob = new Blob([payload], { type: 'audio/webm' })

  const result = await sha256HexAndBase64(blob)
  assert.equal(result.hex, expectedHex)
  assert.equal(result.base64, expectedBase64)
})

test('B01 writing recovery preserves unreadable evidence and rejects a draft copied to another item', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  let database
  try {
    await saveWritingDraft({
      ticketId: 'recovery-ticket', questionId: 'q-writing', questionItemId: 'item-a',
      writtenAnswerText: 'Unsynced essay after restart', draftVersion: 8,
      timeSpentSeconds: 12, contentHash: 'test-hash', updatedAt: '2026-12-11T12:00:00Z',
    })
    assert.equal((await loadWritingDraft('recovery-ticket', 'q-writing', 'item-a'))?.writtenAnswerText,
      'Unsynced essay after restart')
    assert.equal(await loadWritingDraft('recovery-ticket', 'q-writing', 'missing-item'), null)
    database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('oral-exam-desktop-kiosk', 4)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const store = database.transaction('encrypted-writing-drafts', 'readwrite').objectStore('encrypted-writing-drafts')
    const requestResult = (request) => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const key = buildWritingDraftKey('recovery-ticket', 'q-writing', 'item-a')
    const record = await requestResult(store.get(key))
    const otherKey = buildWritingDraftKey('recovery-ticket', 'q-writing', 'item-b')
    await requestResult(store.put({ ...record, id: otherKey }))
    await assert.rejects(loadWritingDraft('recovery-ticket', 'q-writing', 'item-b'), /không khớp/)
    const damaged = record.ciphertext.slice(0)
    new Uint8Array(damaged)[0] ^= 1
    await requestResult(store.put({ ...record, ciphertext: damaged }))
    await assert.rejects(loadWritingDraft('recovery-ticket', 'q-writing', 'item-a'))
    assert.ok(await requestResult(store.get(key)), 'Unreadable encrypted evidence must be retained')
    await requestResult(store.put(record))
    assert.equal((await loadWritingDraft('recovery-ticket', 'q-writing', 'item-a'))?.draftVersion, 8,
      'Retry after storage recovery reads the original draft without replacing it')
  } finally {
    database?.close()
    globalThis.indexedDB = originalIndexedDb
  }
})

test('A sealed essay is locked locally until the server acknowledges it', () => {
  const props = { value: 'Saved essay', busy: true, finalizing: true, sealed: true,
    feedback: { kind: 'saved', message: 'stale draft notice' }, onChange() {}, onSubmit() {} }
  const render = (language, submitted) => renderToStaticMarkup(
    React.createElement(ExamLanguageContext.Provider, { value: language },
      React.createElement(WritingAnswerPanel, { ...props, submitted })))
  const pending = render('en', false)
  assert.match(pending, /<textarea[^>]*disabled=""/)
  assert.match(pending, /Saved on this device/)
  assert.match(pending, /Essay saved/)
  assert.doesNotMatch(pending, /Submitting|Draft synced|stale draft notice|Essay submitted/)
  assert.match(render('vi', false), /Đã lưu trên máy/)
  const acknowledged = render('en', true)
  assert.match(acknowledged, /Essay submitted/)
  assert.doesNotMatch(acknowledged, /Saved on this device|Draft synced|stale draft notice|Essay saved/)
})

test('B01 writing controls explain recovery and block editing and submission until it finishes', () => {
  const props = { value: 'Saved essay', busy: false, finalizing: false, submitted: false,
    onChange() {}, onSubmit() {}, onSaveLocal() {} }
  for (const state of [{ recovering: true }, { recoveryFailed: true }]) {
    const markup = renderToStaticMarkup(React.createElement(WritingAnswerPanel, { ...props, ...state }))
    assert.match(markup, /<textarea[^>]*disabled=""/)
    assert.match(markup, /<button[^>]*disabled=""[^>]*>Hoàn thành bài viết/)
    assert.match(markup, state.recovering ? /role="status"/ : /role="alert"/)
    if (state.recoveryFailed) assert.match(markup, /Thử khôi phục lại/)
  }
  const ready = renderToStaticMarkup(React.createElement(WritingAnswerPanel, props))
  assert.doesNotMatch(ready, /<textarea[^>]*disabled=""|<button[^>]*disabled=""[^>]*>(Lưu bản nháp|Hoàn thành bài viết)/)
  assert.match(ready, /disabled=""[^>]*title="Hoàn tác"/)
  assert.match(ready, /disabled=""[^>]*title="Làm lại"/)
  assert.match(ready, /Lưu bản nháp/)
  assert.doesNotMatch(ready, /Ctrl\+S/)
  const saving = renderToStaticMarkup(React.createElement(WritingAnswerPanel, { ...props, savingLocal: true }))
  assert.match(saving, /disabled=""[^>]*>Đang lưu/)
})

test('MF-04 v4.1 IndexedDB v4 isolates item audio, writing drafts, and encrypted media cache', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  const ticketId = 'ticket-v4'
  const questionId = 'question-multi'
  const now = '2026-12-02T08:00:00Z'

  try {
    const item1Key = buildTurnDraftKey(ticketId, questionId, 0, 'item-1')
    const item2Key = buildTurnDraftKey(ticketId, questionId, 0, 'item-2')
    assert.notEqual(item1Key, item2Key)
    assert.equal(item1Key, `${ticketId}:${questionId}:item-1:0`)
    assert.equal(buildWritingDraftKey(ticketId, questionId), `${ticketId}:${questionId}:root`)
    assert.equal(buildMediaCacheKey(ticketId, 'media/audio.mp3'), `${ticketId}:media/audio.mp3`)

    const makeMetadata = (draftKey, questionItemId) => ({
      draftKey, ticketId, shiftId: 'shift-v4', studentId: 'student-v4', questionId,
      questionItemId, sectionId: 'section-1', structureSlotId: 'slot-1', followUpIndex: 0,
      parentSubmissionId: null, followUpPrompt: null, initialVoiceTranscript: 'raw',
      transcriptWhisper: 'answer', timestampsWhisper: null, timeSpentSeconds: 10,
      isManuallyEdited: false, objectKey: null, sha256: null, sha256Base64: null,
      uploadAuthorization: null, stage: 'RECORDED', createdAt: now, updatedAt: now,
    })
    await saveTurnDraft({ metadata: makeMetadata(item1Key, 'item-1'), audio: new Blob(['audio-1']) })
    await saveTurnDraft({ metadata: makeMetadata(item2Key, 'item-2'), audio: new Blob(['audio-2']) })
    const turnDrafts = await loadTicketTurnDrafts(ticketId)
    assert.equal(turnDrafts.length, 2)
    assert.deepEqual(new Set(turnDrafts.map((draft) => draft.metadata.questionItemId)), new Set(['item-1', 'item-2']))

    await saveWritingDraft({
      ticketId, questionId, questionItemId: null, writtenAnswerText: 'Encrypted essay',
      draftVersion: 3, timeSpentSeconds: 90, contentHash: 'hash-3', updatedAt: now,
    })
    const writingDraft = await loadWritingDraft(ticketId, questionId)
    assert.equal(writingDraft?.writtenAnswerText, 'Encrypted essay')
    assert.equal(writingDraft?.draftVersion, 3)

    const mediaBytes = new TextEncoder().encode('private audio bytes').buffer
    await saveMediaCacheEntry({
      ticketId, questionId, questionItemId: null, mediaKind: 'STIMULUS_AUDIO',
      objectKey: 'media/audio.mp3', contentType: 'audio/mpeg', data: mediaBytes, cachedAt: now,
    })
    const media = await loadMediaCacheEntry(ticketId, 'media/audio.mp3')
    assert.equal(media?.contentType, 'audio/mpeg')
    assert.equal(new TextDecoder().decode(media?.data), 'private audio bytes')

    await clearTicketDrafts(ticketId)
    assert.equal((await loadTicketTurnDrafts(ticketId)).length, 0)
    assert.equal(await loadWritingDraft(ticketId, questionId), null)
    assert.equal(await loadMediaCacheEntry(ticketId, 'media/audio.mp3'), null)

    const source = read('src/services/offline-draft.ts')
    assert.match(source, /const databaseVersion = 4/)
    assert.match(source, /encrypted-writing-drafts/)
    assert.match(source, /encrypted-media-cache/)
    assert.match(source, /metadataCiphertext/)
    assert.match(source, /dataCiphertext/)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('MF-04 v4.1 turn sync forwards questionItemId through authorization, journal, and answer', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  const observed = { authorizationItemId: null, answerItemId: null }
  try {
    const ticket = makeTicket({ id: 'ticket-item', questions: [{ ...makeTicket().questions[0], questionId: 'q-multi' }] })
    const legacyDraftKey = `${ticket.id}:q-multi:0`
    await saveTurnDraft({
      metadata: {
        draftKey: legacyDraftKey, ticketId: ticket.id, shiftId: ticket.shiftId,
        studentId: ticket.studentId, questionId: 'q-multi', followUpIndex: 0,
        parentSubmissionId: null, followUpPrompt: null, initialVoiceTranscript: 'raw',
        transcriptWhisper: 'final', timestampsWhisper: null, timeSpentSeconds: 5,
        isManuallyEdited: false, objectKey: null, sha256: null, sha256Base64: null,
        uploadAuthorization: null, stage: 'RECORDED', createdAt: '2026-12-02T08:00:00Z',
        updatedAt: '2026-12-02T08:00:00Z',
      },
      audio: new Blob(['item audio']),
    })
    await executeTurnUploadAndSubmit({
      apiClient: {
        async createQuestionAudioUploadAuthorization(_ticketId, _questionId, _followUpIndex, _hash, questionItemId) {
          observed.authorizationItemId = questionItemId
          return {
            objectKey: 'audio/item-2.webm', fileName: 'item-2.webm',
            uploadUrl: 'https://bucket.r2.cloudflarestorage.com/item-2.webm',
            expiresAt: '2099-01-01T00:00:00Z', requiredHeaders: {},
          }
        },
        async uploadAudio() {},
        async submitQuestionAnswer(_ticketId, _questionId, request) {
          observed.answerItemId = request.questionItemId
          return {
            submissionId: 'submission-item-2', ticketId: 'ticket-item', questionId: 'q-multi',
            questionItemId: request.questionItemId, followUpIndex: 0,
            audioObjectKey: request.audioObjectKey, audioHashSha256: request.audioHashSha256,
            status: 'PENDING', canRequestFollowUp: false,
          }
        },
      },
      ticket, questionId: 'q-multi', questionItemId: 'item-2', followUpIndex: 0,
      parentSubmissionId: null, followUpPrompt: null, audio: new Blob(['item audio']),
      rawVoiceTranscript: 'raw', finalTranscript: 'final', isManuallyEdited: false,
      timeSpentSeconds: 5,
      resume: { draftKey: legacyDraftKey, stage: 'RECORDED', createdAt: '2026-12-02T08:00:00Z' },
    })
    assert.equal(observed.authorizationItemId, 'item-2')
    assert.equal(observed.answerItemId, 'item-2')
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('M4: saveTurnDraft happens before STT and VoiceOnly skips STT in App.tsx', () => {
  const appSource = read('src/App.tsx')
  const stopIdx = appSource.indexOf('audio = recovery?.audio ?? await stopQuestionRecording(')
  const saveDraftIdx = appSource.indexOf('await saveTurnDraft(', stopIdx)
  const transcribeIdx = appSource.indexOf('await apiClient.transcribe(', stopIdx)

  assert.ok(stopIdx > 0)
  assert.ok(saveDraftIdx > stopIdx, 'saveTurnDraft must run after stopQuestionRecording')
  assert.ok(transcribeIdx > saveDraftIdx, 'saveTurnDraft must run BEFORE apiClient.transcribe')
  assert.match(appSource, /const questionPolicy = resolveQuestionPolicy\(question, ticket\)/)
  assert.match(appSource, /const isVoiceOnly = questionPolicy\.inputMode === 'VoiceOnly'/)
  assert.match(appSource, /if\s*\(!isVoiceOnly && uploadAuthorization\)\s*\{[\s\S]*apiClient\.transcribe/)
})

test('M4: executeTurnUploadAndSubmit recovers from 412 by re-authorizing, sends sha256Base64, resumes stages, and cleans draft', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()

  try {
    const ticket = makeTicket()
    const audio = new Blob(['test-webm-binary-content'], { type: 'audio/webm' })
    const { hex: expectedHex, base64: expectedBase64 } = await sha256HexAndBase64(audio)

    // Case 1: First PUT hits 412 (stale draft object) -> client MUST request a fresh authorization
    // (backend deletes the draft object before presigning) and re-upload instead of submitting blindly.
    {
      const calls = []
      let putAttempts = 0
      let authCount = 0
      const seal = { key: 'anchor', elapsedMs: 4000, signature: 'fixture' }
      const mockApi = {
        async createQuestionAudioUploadAuthorization(ticketId, questionId, followUpIndex, sha256Base64, item, count, proof) {
          assert.deepEqual(proof, seal)
          authCount += 1
          calls.push({ step: 'auth', authCount, ticketId, questionId, followUpIndex, sha256Base64 })
          return {
            objectKey: 'official/s1/t1/q1_0.webm',
            fileName: '05_SE001_Q1.webm',
            uploadUrl: `https://r2.example/put-${authCount}`,
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
          }
        },
        async uploadAudio(authz) {
          putAttempts += 1
          calls.push({ step: 'put', url: authz.uploadUrl })
          if (putAttempts === 1) {
            throw new ApiProblemError({ status: 412, detail: 'Precondition Failed' }, 412)
          }
        },
        async submitQuestionAnswer(ticketId, questionId, req) {
          calls.push({ step: 'submit', ticketId, questionId, req })
          return {
            submissionId: 'sub-1',
            ticketId,
            questionId,
            followUpIndex: req.followUpIndex,
            audioObjectKey: req.audioObjectKey,
            audioHashSha256: req.audioHashSha256,
            status: 'RECORDED',
            canRequestFollowUp: true,
          }
        },
      }

      const res = await executeTurnUploadAndSubmit({
        apiClient: mockApi,
        ticket,
        questionId: 'q1',
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        audio,
        resume: { seal },
        rawVoiceTranscript: 'dip answer',
        finalTranscript: 'dip answer',
        isManuallyEdited: false,
        timeSpentSeconds: 12,
      })

      assert.equal(res.submissionId, 'sub-1')
      assert.deepEqual(
        calls.map((call) => call.step),
        ['auth', 'put', 'auth', 'put', 'submit'],
      )
      assert.equal(calls[0].sha256Base64, expectedBase64)
      assert.equal(calls[2].sha256Base64, expectedBase64)
      assert.equal(calls[3].url, 'https://r2.example/put-2')
      assert.equal(calls[4].req.audioHashSha256, expectedHex)
      assert.deepEqual(calls[4].req.seal, seal)
      assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
    }

    // Case 2: Resume from UPLOAD_AUTHORIZED (valid cached authz) -> skips upload-url auth request
    {
      const calls = []
      const draftKey = buildTurnDraftKey(ticket.id, 'q1', 0)
      await saveTurnDraft({
        metadata: {
          draftKey,
          ticketId: ticket.id,
          shiftId: ticket.shiftId,
          studentId: ticket.studentId,
          questionId: 'q1',
          followUpIndex: 0,
          parentSubmissionId: null,
          followUpPrompt: null,
          initialVoiceTranscript: 'cached',
          transcriptWhisper: 'cached',
          timestampsWhisper: null,
          timeSpentSeconds: 10,
          isManuallyEdited: false,
          objectKey: 'official/s1/t1/q1_cached.webm',
          sha256: expectedHex,
          sha256Base64: expectedBase64,
          uploadAuthorization: {
            objectKey: 'official/s1/t1/q1_cached.webm',
            fileName: 'q1.webm',
            uploadUrl: 'https://r2.example/cached-put',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
          },
          stage: 'UPLOAD_AUTHORIZED',
          createdAt: '2026-11-27T08:05:00Z',
          updatedAt: '2026-11-27T08:05:00Z',
        },
        audio,
      })

      const mockApi = {
        async createQuestionAudioUploadAuthorization() {
          calls.push('auth')
          throw new Error('Should not re-request upload-url for valid UPLOAD_AUTHORIZED draft')
        },
        async uploadAudio(authz) {
          calls.push(`put:${authz.uploadUrl}`)
        },
        async submitQuestionAnswer(_t, _q, req) {
          calls.push(`submit:${req.audioObjectKey}`)
          return {
            submissionId: 'sub-2',
            ticketId: ticket.id,
            questionId: 'q1',
            followUpIndex: 0,
            audioObjectKey: req.audioObjectKey,
            audioHashSha256: req.audioHashSha256,
            status: 'RECORDED',
            canRequestFollowUp: false,
          }
        },
        async requestNextFollowUp() {
          calls.push('followup')
          return {
            hasMoreFollowUp: false,
            followUpIndex: 0,
            maxFollowUpQuestions: 2,
            parentSubmissionId: 'sub-2',
            questionId: 'q1',
            followUpPrompt: null,
          }
        },
      }

      await flushPendingTurnDraftsQueue({ apiClient: mockApi, ticket, requestFollowUp: true })
      assert.deepEqual(calls, [
        'put:https://r2.example/cached-put',
        'submit:official/s1/t1/q1_cached.webm',
      ])
      assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
    }

    // Case 3: Resume from AUDIO_UPLOADED -> skips both upload-url and R2 PUT, and triggers next-followup on recovery
    {
      const calls = []
      const draftKey = buildTurnDraftKey(ticket.id, 'q1', 0)
      await saveTurnDraft({
        metadata: {
          draftKey,
          ticketId: ticket.id,
          shiftId: ticket.shiftId,
          studentId: ticket.studentId,
          questionId: 'q1',
          followUpIndex: 0,
          parentSubmissionId: null,
          followUpPrompt: null,
          initialVoiceTranscript: 'uploaded',
          transcriptWhisper: 'uploaded',
          timestampsWhisper: null,
          timeSpentSeconds: 15,
          isManuallyEdited: false,
          objectKey: 'official/s1/t1/q1_already_uploaded.webm',
          sha256: expectedHex,
          sha256Base64: expectedBase64,
          uploadAuthorization: null,
          stage: 'AUDIO_UPLOADED',
          createdAt: '2026-11-27T08:06:00Z',
          updatedAt: '2026-11-27T08:06:00Z',
        },
        audio,
      })

      const mockApi = {
        async createQuestionAudioUploadAuthorization() {
          calls.push('auth')
          throw new Error('Should not call auth for AUDIO_UPLOADED')
        },
        async uploadAudio() {
          calls.push('put')
          throw new Error('Should not re-upload R2 for AUDIO_UPLOADED')
        },
        async submitQuestionAnswer(_t, _q, req) {
          calls.push(`submit:${req.audioObjectKey}`)
          return {
            submissionId: 'sub-3',
            ticketId: ticket.id,
            questionId: 'q1',
            followUpIndex: 0,
            audioObjectKey: req.audioObjectKey,
            audioHashSha256: req.audioHashSha256,
            status: 'RECORDED',
            canRequestFollowUp: true,
          }
        },
        async requestNextFollowUp(ticketId, submissionId) {
          calls.push(`followup:${ticketId}:${submissionId}`)
          return {
            hasMoreFollowUp: true,
            followUpIndex: 1,
            maxFollowUpQuestions: 2,
            parentSubmissionId: submissionId,
            questionId: 'q1',
            followUpPrompt: 'Deepen DIP?',
          }
        },
      }

      await flushPendingTurnDraftsQueue({ apiClient: mockApi, ticket, requestFollowUp: true })
      assert.deepEqual(calls, [
        'submit:official/s1/t1/q1_already_uploaded.webm',
        'followup:ticket-1:sub-3',
      ])
    }
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('word audio stays queued when the submission receipt lacks its hash', async t => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  t.after(() => { globalThis.indexedDB = originalIndexedDb })
  const ticket = makeTicket()
  const audio = new Blob(['chosen-word'], { type: 'audio/webm' })
  const { hex } = await sha256HexAndBase64(audio)
  await assert.rejects(executeTurnUploadAndSubmit({
    ticket, questionId: 'q1', questionItemId: 'item-1', followUpIndex: 0,
    audio, rawVoiceTranscript: null, finalTranscript: '', isManuallyEdited: false,
    timeSpentSeconds: 1, parentSubmissionId: null, followUpPrompt: null,
    resume: { queued: true, reviewCount: 2, selectedTakeNumber: 1,
      stage: 'AUDIO_UPLOADED', sha256: hex, objectKey: 'word.webm' },
    apiClient: {
      async submitQuestionAnswer() {
        return { ticketId: ticket.id, questionId: 'q1', questionItemId: 'item-1',
          followUpIndex: 0, submissionId: 'ack', audioHashSha256: null }
      },
    },
  }), /Audio receipt mismatch/)
  const [pending] = await loadTicketTurnDrafts(ticket.id)
  assert.equal(pending.metadata.selectedTakeNumber, 1)
  assert.equal(pending.metadata.sha256, hex)
  assert.equal(await pending.audio.text(), 'chosen-word')
})

test('turn recovery removes a replayed item draft only after server state confirms the exact item', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticket = makeTicket()
    const audio = new Blob(['accepted-item-audio'], { type: 'audio/webm' })
    const digest = await sha256HexAndBase64(audio)
    const draftKey = buildTurnDraftKey(ticket.id, 'q1', 0, 'item-1')
    await saveTurnDraft({
      metadata: {
        draftKey, ticketId: ticket.id, shiftId: ticket.shiftId, studentId: ticket.studentId,
        questionId: 'q1', questionItemId: 'item-1', sectionId: null, structureSlotId: null,
        followUpIndex: 0, parentSubmissionId: null, followUpPrompt: null,
        initialVoiceTranscript: 'accepted', transcriptWhisper: 'accepted', timestampsWhisper: null,
        timeSpentSeconds: 10, isManuallyEdited: false,
        objectKey: 'official/s1/t1/q1_item1.webm', sha256: digest.hex, sha256Base64: digest.base64,
        uploadAuthorization: null, stage: 'AUDIO_UPLOADED',
        createdAt: '2026-12-08T04:00:00Z', updatedAt: '2026-12-08T04:00:00Z',
      },
      audio,
    })
    const state = { ticketId: ticket.id, followUps: [{
      submissionId: 'ack1', audioHashSha256: digest.hex, questionId: 'q1', questionItemId: 'item-1', followUpIndex: 0,
    }] }
    const mockApi = {
      async createQuestionAudioUploadAuthorization() { throw new Error('must not reauthorize') },
      async uploadAudio() { throw new Error('must not reupload') },
      async submitQuestionAnswer() {
        throw new ApiProblemError({ status: 409, errorCode: 'SUBMISSION_ALREADY_EXISTS' }, 409)
      },
      async getTicketState() { return state },
      async requestNextFollowUp() { throw new Error('follow-up not requested') },
    }

    for (const [target, field, wrong] of [
      [state, 'ticketId', 'another-ticket'],
      [state.followUps[0], 'questionItemId', 'item-2'],
      [state.followUps[0], 'audioHashSha256', '0'.repeat(64)],
    ]) {
      const correct = target[field]
      target[field] = wrong
      await assert.rejects(flushPendingTurnDraftsQueue({ apiClient: mockApi, ticket, requestFollowUp: false }),
        error => error instanceof ApiProblemError && error.status === 409)
      assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 1)
      target[field] = correct
    }
    await flushPendingTurnDraftsQueue({ apiClient: mockApi, ticket, requestFollowUp: false })
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('UX-06 turn recovery rejects uploaded blob drift and refreshes stale pre-upload authorization', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()

  try {
    const ticket = makeTicket()
    const audio = new Blob(['current-audio'], { type: 'audio/webm' })
    const staleAudio = new Blob(['stale-audio'], { type: 'audio/webm' })
    const currentDigest = await sha256HexAndBase64(audio)
    const staleDigest = await sha256HexAndBase64(staleAudio)
    const calls = []

    await executeTurnUploadAndSubmit({
      apiClient: {
        async createQuestionAudioUploadAuthorization(_ticketId, _questionId, _followUpIndex, checksum) {
          calls.push(`auth:${checksum}`)
          return {
            objectKey: 'official/s1/t1/current.webm', fileName: 'current.webm',
            uploadUrl: 'https://r2.example/current', expiresAt: '2099-01-01T00:00:00Z',
            requiredHeaders: { 'x-amz-checksum-sha256': checksum },
          }
        },
        async uploadAudio(authz) { calls.push(`put:${authz.objectKey}`) },
        async submitQuestionAnswer(_ticketId, _questionId, request) {
          calls.push(`submit:${request.audioHashSha256}`)
          return {
            submissionId: 'sub-current', ticketId: ticket.id, questionId: 'q1',
            questionItemId: null, followUpIndex: 0, audioObjectKey: request.audioObjectKey,
            audioHashSha256: request.audioHashSha256, status: 'PENDING', canRequestFollowUp: false,
          }
        },
      },
      ticket, questionId: 'q1', followUpIndex: 0, parentSubmissionId: null,
      followUpPrompt: null, audio, rawVoiceTranscript: 'raw', finalTranscript: 'final',
      isManuallyEdited: false, timeSpentSeconds: 3,
      resume: {
        stage: 'UPLOAD_AUTHORIZED', objectKey: 'official/s1/t1/stale.webm',
        sha256: staleDigest.hex, sha256Base64: staleDigest.base64,
        uploadAuthorization: {
          objectKey: 'official/s1/t1/stale.webm', fileName: 'stale.webm',
          uploadUrl: 'https://r2.example/stale', expiresAt: '2099-01-01T00:00:00Z',
          requiredHeaders: { 'x-amz-checksum-sha256': staleDigest.base64 },
        },
      },
    })

    assert.deepEqual(calls, [
      `auth:${currentDigest.base64}`,
      'put:official/s1/t1/current.webm',
      `submit:${currentDigest.hex}`,
    ])

    await assert.rejects(
      () => executeTurnUploadAndSubmit({
        apiClient: {
          async createQuestionAudioUploadAuthorization() { throw new Error('must not authorize') },
          async uploadAudio() { throw new Error('must not upload') },
          async submitQuestionAnswer() { throw new Error('must not submit') },
        },
        ticket, questionId: 'q1', followUpIndex: 0, parentSubmissionId: null,
        followUpPrompt: null, audio, rawVoiceTranscript: 'raw', finalTranscript: 'final',
        isManuallyEdited: false, timeSpentSeconds: 3,
        resume: {
          stage: 'AUDIO_UPLOADED', objectKey: 'official/s1/t1/stale.webm',
          sha256: staleDigest.hex, sha256Base64: staleDigest.base64,
        },
      }),
      /integrity verification failed/,
    )
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('MF-04 v3: SECTION_LOCKED retains the expired draft and continues flushing valid sections', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticket = makeTicket({
      questions: [
        { questionId: 'q-expired', orderIndex: 1, title: 'Q1', content: 'Expired', sectionId: 'section-1' },
        { questionId: 'q-valid', orderIndex: 2, title: 'Q2', content: 'Valid', sectionId: 'section-2' },
      ],
    })
    const audio = new Blob(['audio'], { type: 'audio/webm' })
    const digest = await sha256HexAndBase64(audio)
    const saveUploadedDraft = (questionId, sectionId) => saveTurnDraft({
      metadata: {
        draftKey: buildTurnDraftKey(ticket.id, questionId, 0),
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        questionId,
        sectionId,
        structureSlotId: `slot-${questionId}`,
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        initialVoiceTranscript: 'answer',
        transcriptWhisper: 'answer',
        timestampsWhisper: null,
        timeSpentSeconds: 5,
        isManuallyEdited: false,
        objectKey: `official/${questionId}.webm`,
        sha256: digest.hex,
        sha256Base64: digest.base64,
        uploadAuthorization: null,
        stage: 'AUDIO_UPLOADED',
        createdAt: '2026-12-01T08:00:00Z',
        updatedAt: '2026-12-01T08:00:00Z',
      },
      audio,
    })
    await saveUploadedDraft('q-expired', 'section-1')
    await saveUploadedDraft('q-valid', 'section-2')

    const submitted = []
    const lockedSections = []
    const mockApi = {
      async createQuestionAudioUploadAuthorization() { throw new Error('not expected') },
      async uploadAudio() { throw new Error('not expected') },
      async submitQuestionAnswer(_ticketId, questionId, request) {
        if (questionId === 'q-expired') {
          throw new ApiProblemError({ detail: 'SECTION_LOCKED' }, 409)
        }
        submitted.push(questionId)
        return {
          submissionId: 'sub-valid', ticketId: ticket.id, questionId,
          followUpIndex: 0, audioObjectKey: request.audioObjectKey,
          audioHashSha256: request.audioHashSha256, status: 'RECORDED',
          canRequestFollowUp: false,
        }
      },
      async requestNextFollowUp() { throw new Error('not expected') },
    }

    await flushPendingTurnDraftsQueue({
      apiClient: mockApi,
      ticket,
      requestFollowUp: false,
      onSectionLocked: (sectionId) => lockedSections.push(sectionId),
    })

    assert.deepEqual(lockedSections, ['section-1'])
    assert.deepEqual(submitted, ['q-valid'])
    assert.deepEqual((await loadTicketTurnDrafts(ticket.id)).map(d => d.metadata.questionId), ['q-expired'])
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('M4: submitExam uses single completeQuestion flow, resets autoSubmitTriggeredRef on error, and heartbeat auto-submits at time-up', () => {
  const appSource = read('src/App.tsx')
  const submitStart = appSource.indexOf('async function submitExam(')
  const submitEnd = appSource.indexOf('async function handleReturnToSignInFromBlocked', submitStart)
  const submitSource = appSource.slice(submitStart, submitEnd)
  assert.match(appSource, /async function finalizeClosingCapture[\s\S]+?nextLocalCount[\s\S]+?await sealActiveVoiceDraftForSlotTimeout\(source\)[\s\S]+?return Boolean\(await completeQuestion\(true\)\)/)
  const completeCallsInSubmit = submitSource.match(/await finalizeClosingCapture\(activeTicket\)/g) ?? []
  assert.equal(completeCallsInSubmit.length, 1, 'submitExam must finalize the active capture only once')

  assert.match(appSource, /if\s*\(allowIncomplete\)\s*\{\s*autoSubmitTriggeredRef\.current\s*=\s*false/)
  assert.match(
    appSource,
    /if\s*\(response\.remainingShiftSeconds === 0 && !response\.isLocked\)\s*\{[\s\S]*submitExamRef\.current\(true\)/,
  )
  assert.match(appSource, /completedMainIdsRef\.current\.length < activeTicket\.questions\.length/)
})

test('P0: check-in at minus 15 minutes, no early Start, inclusive 120s delivery', () => {
  const ticket = makeTicket({ examStartedAt: null, isExamPublished: true })
  const start = Date.parse(ticket.startTime)
  const scheduled = { ...ticket, status: 'SCHEDULED' }
  assert.equal(canCheckInAt(scheduled, start + 600000), true)
  assert.equal(canCheckInAt(scheduled, start + 600001), false)
  assert.equal(canCheckInAt({ ...scheduled, checkedInAt: ticket.startTime }, start + 600001), true)
  assert.equal(canCheckInAt(ticket, start - 900001), false)
  assert.equal(canCheckInAt(ticket, start - 900000), true)
  const lobby = (nowMs, overrides = {}) => renderToStaticMarkup(React.createElement(LobbyScreen,
    { ticket: { ...ticket, ...overrides }, nowMs, onStart() {}, onResumeSubmit() {} }))
  assert.match(lobby(start - 600000), /Bắt đầu sau 10:00/)
  assert.match(lobby(start - 1), /disabled=""[^>]*>Chờ đến giờ thi/)
  assert.match(lobby(start), /Bắt đầu làm bài →/)
  assert.doesNotMatch(lobby(start, { isExamPublished: false }), /Bắt đầu làm bài →/)
  assert.doesNotMatch(lobby(start, { status: 'SCHEDULED' }), /Bắt đầu làm bài →/)
  assert.deepEqual([119000,120000,120001,121000].map(ms => needsLateApproval(start, start + ms)), [false,false,true,true])
})

test('P0: only SESSION_RESUME_REQUIRED notifies the matching ticket on heartbeat and Start', async t => {
  const notices = []
  const client = new ApiClient({ baseUrl: 'http://localhost/api/v1', onResumeRequired: id => notices.push(id) })
  let code = 'SECTION_LOCKED'
  t.mock.method(globalThis, 'fetch', async () => jsonResponse({ detail: code }, 409))
  await assert.rejects(client.sendHeartbeat('a'), ApiProblemError)
  code = 'SESSION_RESUME_REQUIRED'
  await assert.rejects(client.sendHeartbeat('b'), ApiProblemError)
  await assert.rejects(client.startExam('c'), ApiProblemError)
  assert.deepEqual(notices, ['b','c'])
})

test('M4: scheduled check-in transitions cleanly to LobbyScreen with polling and disabled start until published', () => {
  const appSource = read('src/App.tsx')
  assert.doesNotMatch(appSource, /Ca thi chưa được mở \(trạng thái chưa ở "Đang diễn ra"\)/)
  assert.match(appSource, /refreshLobbyTicket/)

  const scheduledTicket = makeTicket({ shiftStatus: 'scheduled', questions: [] })
  const scheduledHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: scheduledTicket,
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
      onRefreshTicket: async () => {},
    }),
  )
  assert.match(scheduledHtml, /Ca thi chưa bắt đầu/)
  assert.doesNotMatch(scheduledHtml, /Sẵn sàng vào thi/)
  assert.match(scheduledHtml, /role="status">\s*<strong>Ca thi chưa bắt đầu\.<\/strong>/)
  assert.doesNotMatch(scheduledHtml, /<code>scheduled<\/code>/)
  assert.match(scheduledHtml, /Làm mới trạng thái đề/)
  assert.match(scheduledHtml, /disabled=""[^>]*>Đang chờ mở ca &amp; phát đề…/)

  const publishedTicket = makeTicket({ shiftStatus: 'in_progress' })
  const readyHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: publishedTicket,
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
      onRefreshTicket: async () => {},
    }),
  )
  assert.doesNotMatch(readyHtml, /1 câu hỏi/)
  assert.match(readyHtml, /Bắt đầu làm bài →/)
})

test('M4: offline anti-cheat queue persists ClientEventId in IndexedDB v3 and drains idempotently', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()

  try {
    const req1 = {
      ticketId: 't-ac-1',
      shiftId: 's1',
      studentId: 'u1',
      clientEventId: 'evt-uuid-1111',
      eventType: 'WINDOW_BLUR',
      severity: 'HIGH',
      details: 'Blur 1',
    }
    const req2 = {
      ticketId: 't-ac-1',
      shiftId: 's1',
      studentId: 'u1',
      clientEventId: 'evt-uuid-2222',
      eventType: 'MULTI_MONITOR',
      severity: 'HIGH',
      details: '2 displays',
    }

    await savePendingAntiCheatLog(req1)
    await savePendingAntiCheatLog(req2)

    const loaded = await loadPendingAntiCheatLogs('t-ac-1')
    assert.equal(loaded.length, 2)
    assert.deepEqual(
      loaded.map((item) => item.clientEventId),
      ['evt-uuid-1111', 'evt-uuid-2222'],
    )

    // First flush: evt-1 succeeds, evt-2 fails transiently (503) -> only evt-2 remains
    let attempt = 0
    const flushed1 = await flushPendingAntiCheatLogsQueue({
      apiClient: {
        async logAntiCheat(req) {
          attempt += 1
          if (req.clientEventId === 'evt-uuid-2222' && attempt === 2) {
            throw new ApiProblemError({ status: 503, detail: 'Temporary unavailable' }, 503)
          }
        },
      },
      ticketId: 't-ac-1',
    })
    assert.equal(flushed1, 1)
    const afterPartial = await loadPendingAntiCheatLogs('t-ac-1')
    assert.deepEqual(
      afterPartial.map((item) => item.clientEventId),
      ['evt-uuid-2222'],
    )

    // Second flush: evt-2 succeeds with same clientEventId -> queue empty
    const sentIds = []
    const flushed2 = await flushPendingAntiCheatLogsQueue({
      apiClient: {
        async logAntiCheat(req) {
          sentIds.push(req.clientEventId)
        },
      },
      ticketId: 't-ac-1',
    })
    assert.equal(flushed2, 1)
    assert.deepEqual(sentIds, ['evt-uuid-2222'])
    assert.equal((await loadPendingAntiCheatLogs('t-ac-1')).length, 0)

    // clearTicketDrafts also clears anti-cheat queue for that ticket
    await savePendingAntiCheatLog(req1)
    await clearTicketDrafts('t-ac-1')
    assert.equal((await loadPendingAntiCheatLogs('t-ac-1')).length, 0)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

for (const failStatus of [403, 409]) {
  test(`M4: staggered 401 after failed ${failStatus} refresh does not fire redundant second onSessionRevoked`, async () => {
    const originalFetch = globalThis.fetch
    const revokedEvents = []
    let releaseHeartbeat
    const heartbeatGate = new Promise((resolve) => {
      releaseHeartbeat = resolve
    })

    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-1',
          refreshToken: 'ref-1',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse({ status: 401, detail: 'Expired' }, 401)
      }
      if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
        setTimeout(() => releaseHeartbeat(), 20)
        return jsonResponse(
          {
            status: failStatus,
            detail: failStatus === 403 ? 'Locked' : 'Refresh conflict',
            errorCode: failStatus === 403 ? 'ACCOUNT_LOCKED' : 'REFRESH_TOKEN_CONFLICT',
          },
          failStatus,
        )
      }
      if (urlStr.endsWith('/tickets/t1/heartbeat')) {
        assert.equal(init.headers.Authorization, 'Bearer acc-1')
        await heartbeatGate
        return jsonResponse({ status: 401, detail: 'Staggered 401' }, 401)
      }
      throw new Error(`Unexpected URL: ${urlStr}`)
    }

    try {
      const client = new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        onSessionRevoked: (event) => revokedEvents.push(event),
      })

      await client.login('sv001', 'Password123!')
      await Promise.allSettled([client.getCurrentTicket(), client.sendHeartbeat('t1')])

      assert.equal(revokedEvents.length, 1, 'onSessionRevoked must fire only once')
      assert.equal(revokedEvents[0].status, failStatus)
      assert.equal(
        revokedEvents[0].reason,
        failStatus === 403 ? 'ACCOUNT_LOCKED' : 'REFRESH_CONFLICT',
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })
}

test('M4: PreCheckScreen is fail-closed on Windows when windowsAgent is null, and passes when clean', () => {
  const missingAgentHtml = renderToStaticMarkup(
    React.createElement(PreCheckScreen, {
      microphoneReady: true,
      recordingFormatSupported: true,
      micTestSeconds: 5,
      micLevel: 72,
      displayCount: 1,
      isKioskMode: true,
      altTabTestMode: false,
      platform: 'win32',
      securitySnapshot: {
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: null,
      },
      scanningEnvironment: false,
      busy: false,
      onTest: async () => {},
      onCheckIn: async () => {},
    }),
  )
  assert.match(missingAgentHtml, /Quay về đăng nhập và tắt các ứng dụng chạy nền/)
  assert.doesNotMatch(missingAgentHtml, /Quét lại môi trường/)
  assert.match(missingAgentHtml, /disabled=""[^>]*>Hoàn tất kiểm tra và vào phòng chờ/)

  const cleanAgentHtml = renderToStaticMarkup(
    React.createElement(PreCheckScreen, {
      microphoneReady: true,
      recordingFormatSupported: true,
      micTestSeconds: 5,
      micLevel: 72,
      displayCount: 1,
      isKioskMode: true,
      altTabTestMode: false,
      platform: 'win32',
      securitySnapshot: {
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-1234567890abcdef1234567890ab',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: '2026-11-27T08:00:00Z',
        },
      },
      scanningEnvironment: false,
      busy: false,
      onTest: async () => {},
      onRescanEnvironment: async () => {},
      onCheckIn: async () => {},
    }),
  )
  assert.doesNotMatch(cleanAgentHtml, /Quay về đăng nhập và tắt các ứng dụng chạy nền/)
  assert.doesNotMatch(cleanAgentHtml, /tự động kiểm tra mỗi 10 giây/)
  assert.doesNotMatch(cleanAgentHtml, /disabled=""[^>]*>Hoàn tất kiểm tra và vào phòng chờ/)
})

test('M4: PreCheckScreen exposes the selected microphone used by pre-check and exam recording', () => {
  const html = renderToStaticMarkup(
    React.createElement(PreCheckScreen, {
      microphoneReady: false,
      recordingFormatSupported: true,
      audioDevices: [
        { deviceId: 'mic-built-in', label: 'Microphone tích hợp' },
        { deviceId: 'mic-usb', label: 'Tai nghe USB' },
      ],
      selectedAudioDeviceId: 'mic-usb',
      micTestSeconds: 0,
      micLevel: 0,
      displayCount: 1,
      isKioskMode: false,
      altTabTestMode: false,
      platform: 'win32',
      securitySnapshot: null,
      scanningEnvironment: false,
      busy: false,
      onTest: async () => {},
      onSelectAudioDevice: () => {},
      onRescanEnvironment: async () => {},
      onCheckIn: async () => {},
    }),
  )

  assert.match(html, /id="audio-device"/)
  assert.match(html, /aria-selected="true"[^>]*>Tai nghe USB/)
  assert.match(html, /Tai nghe USB/)
  assert.doesNotMatch(html, /Microphone đã chọn sẽ được dùng cho bước kiểm tra và mọi lượt ghi âm/)
})

test('M4: ExamScreen resolves relative imageUrl against apiOrigin and CSP img-src allows local API', () => {
  assert.equal(
    resolveQuestionImageUrl('/uploads/questions/202611/a.png', 'http://127.0.0.1:5000/api/v1'),
    'http://127.0.0.1:5000/uploads/questions/202611/a.png',
  )
  assert.equal(
    resolveQuestionImageUrl('https://cdn.example.com/q.png', 'http://127.0.0.1:5000/api/v1'),
    'https://cdn.example.com/q.png',
  )
  assert.equal(
    resolveQuestionImageUrl('data:image/png;base64,AAA', 'http://127.0.0.1:5000/api/v1'),
    'data:image/png;base64,AAA',
  )

  const examHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, {
      ticket: makeTicket(),
      apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
      question: makeTicket().questions[0],
      questionIndex: 0,
      completedMainCount: 0,
      activeFollowUp: null,
      generatingFollowUp: false,
      initialTranscript: '',
      transcript: '',
      recording: false,
      recordingElapsedSeconds: 0,
      transcribing: false,
      busy: false,
      blurCount: 0,
      remainingSeconds: 1800,
      transcriptReviewPending: false,
      transcriptBufferRemaining: 0,
      onToggleRecording: () => {},
      onTranscript: () => {},
      onRestoreOriginalTranscript: () => {},
      onComplete: async () => {},
      onSubmit: async () => {},
    }),
  )
  assert.match(examHtml, /src="http:\/\/127\.0\.0\.1:5000\/uploads\/questions\/202611\/diagram\.png"/)

  const indexHtml = read('index.html')
  assert.match(indexHtml, /img-src[^;]*blob:/)
  assert.match(indexHtml, /img-src[^;]*http:\/\/127\.0\.0\.1:5000/)
  assert.match(indexHtml, /img-src[^;]*http:\/\/localhost:5000/)
})

test('M4: Electron shell uses --watch 15000, safeStorage + deviceFingerprint, and agent disconnect signal', async () => {
  const watchSource = read('electron/windows-agent.ts')
  const deviceSource = read('electron/device.ts')
  const mainSource = read('electron/main.ts')
  const monitorSource = read('src/hooks/useAntiCheatMonitor.ts')

  assert.match(watchSource, /--watch/)
  assert.match(watchSource, /15_000/)
  assert.match(watchSource, /parseWindowsAgentProbeLine/)
  assert.match(watchSource, /computeWatchRestartBackoffMs/)
  assert.match(deviceSource, /safeStorage/)
  assert.match(deviceSource, /kiosk-device-id\.dat/)
  assert.match(mainSource, /startWindowsAgentWatch/)
  assert.match(mainSource, /stopWindowsAgentWatch/)
  assert.match(mainSource, /before-quit/)
  assert.match(mainSource, /will-quit/)
  assert.match(monitorSource, /WINDOWS_AGENT_DISCONNECTED/)
  assert.match(monitorSource, /DEVICE_DISCONNECTION/)

  // Execute built dist-electron/main.cjs handlers and compiled electron/device.ts + electron/windows-agent.ts
  const tmpBase = path.join(root, 'node_modules', '.tmp')
  mkdirSync(tmpBase, { recursive: true })
  const tempUserData = mkdtempSync(path.join(tmpBase, 'oes-kiosk-device-'))
  const Module = require('node:module')
  const originalLoad = Module._load
  const ipcHandlers = new Map()
  const appListeners = new Map()
  const fakeWindow = {
    isDestroyed: () => false,
    isFullScreen: () => true,
    webContents: {
      send: () => {},
      setWindowOpenHandler: () => {},
      on: () => {},
    },
    once: () => {},
    on: () => {},
    loadURL: async () => {},
    loadFile: async () => {},
  }

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron/main') {
      return {
        app: {
          isPackaged: false,
          getVersion: () => '0.1.1',
          getPath: () => tempUserData,
          quit: () => {},
          whenReady: () => new Promise(() => {}),
          on: (evt, fn) => {
            appListeners.set(evt, fn)
          },
        },
        BrowserWindow: Object.assign(function FakeBrowserWindow() {
          return fakeWindow
        }, { getAllWindows: () => [fakeWindow] }),
        ipcMain: {
          handle: (channel, fn) => {
            ipcHandlers.set(channel, fn)
          },
        },
        Menu: { setApplicationMenu: () => {} },
        net: { fetch: async () => new Response(null, { status: 200 }) },
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (str) => Buffer.from(`dpapi:${str}`, 'utf8'),
          decryptString: (buf) => {
            const text = buf.toString('utf8')
            if (!text.startsWith('dpapi:')) throw new Error('Invalid cipher')
            return text.slice('dpapi:'.length)
          },
        },
        screen: {
          getAllDisplays: () => [{ id: 1 }],
          on: () => {},
          removeListener: () => {},
        },
        session: {
          defaultSession: {
            webRequest: { onBeforeSendHeaders: () => {}, onHeadersReceived: () => {} },
            setPermissionRequestHandler: () => {},
          },
        },
      }
    }
    return originalLoad.apply(this, arguments)
  }

  try {
    const mainBundlePath = path.join(root, 'dist-electron', 'main.cjs')
    if (existsSync(mainBundlePath)) {
      delete require.cache[mainBundlePath]
      require(mainBundlePath)
      assert.ok(appListeners.has('before-quit'))
      assert.ok(appListeners.has('will-quit'))
    }

    const deviceMod = require(path.join(root, 'node_modules', '.tmp', 'test-dist-electron', 'device.js'))
    const agentMod = require(path.join(root, 'node_modules', '.tmp', 'test-dist-electron', 'windows-agent.js'))

    // 1) Test NDJSON line parsing & bounded restart backoff
    const validLine = JSON.stringify({
      deviceFingerprint: 'oes-win-abcdef1234567890abcdef1234567890',
      displayCount: 1,
      vmDetected: false,
      vmIndicators: [],
      remoteControlDetected: false,
      remoteControlProcesses: [],
      disallowedProcesses: [],
      keyboardLockdownRequested: true,
      keyboardLockdownActive: true,
      probedAtUtc: '2026-11-27T08:00:00Z',
    })
    assert.equal(agentMod.parseWindowsAgentProbeLine(validLine)?.displayCount, 1)
    assert.equal(agentMod.parseWindowsAgentProbeLine('{bad-json'), null)
    assert.equal(agentMod.computeWatchRestartBackoffMs(0), 1000)
    assert.equal(agentMod.computeWatchRestartBackoffMs(2), 4000)
    assert.equal(agentMod.computeWatchRestartBackoffMs(10), 30000)

    // 2) Test safeStorage encrypted binding with agentFingerprint & legacy migration
    const encryptedAdapter = {
      userDataDir: tempUserData,
      platform: 'win32',
      isEncryptionAvailable: () => true,
      encryptString: (str) => Buffer.from(`dpapi:${str}`, 'utf8'),
      decryptString: (buf) => buf.toString('utf8').replace(/^dpapi:/, ''),
    }

    // Legacy txt gets migrated to encrypted .dat when no agentFingerprint is given
    writeFileSync(path.join(tempUserData, 'kiosk-device-id.txt'), 'oes-win-legacy1234567890abcd', 'utf8')
    const migratedId = deviceMod.resolveDeviceIdWithAdapter(encryptedAdapter, null)
    assert.equal(migratedId, 'oes-win-legacy1234567890abcd')
    assert.equal(existsSync(path.join(tempUserData, 'kiosk-device-id.dat')), true)
    assert.equal(existsSync(path.join(tempUserData, 'kiosk-device-id.txt')), false)

    // Hardware agentFingerprint overrides and persists encrypted
    const hwFingerprint = 'oes-win-99887766554433221100aabbccddeeff'
    const boundId = deviceMod.resolveDeviceIdWithAdapter(encryptedAdapter, hwFingerprint)
    assert.equal(boundId, hwFingerprint)
    assert.match(boundId, /^[A-Za-z0-9._:-]{16,128}$/)
    assert.equal(
      readFileSync(path.join(tempUserData, 'kiosk-device-id.dat'), 'utf8'),
      `dpapi:${hwFingerprint}`,
    )

    // Fallback when safeStorage is unavailable
    const fallbackDir = path.join(tempUserData, 'fallback')
    const fallbackId = deviceMod.resolveDeviceIdWithAdapter(
      {
        userDataDir: fallbackDir,
        platform: 'linux',
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => '',
      },
      null,
    )
    assert.match(fallbackId, /^[A-Za-z0-9._:-]{16,128}$/)
    assert.equal(readFileSync(path.join(fallbackDir, 'kiosk-device-id.txt'), 'utf8'), fallbackId)
  } finally {
    Module._load = originalLoad
    rmSync(tempUserData, { recursive: true, force: true })
  }
})

test('M4: Oes.WindowsAgent reads MachineGuid in EnvironmentProbeService.cs and --probe succeeds', () => {
  const probeCs = read('native/Oes.WindowsAgent/Services/EnvironmentProbeService.cs')
  assert.match(probeCs, /SOFTWARE\\\\Microsoft\\\\Cryptography|SOFTWARE\\Microsoft\\Cryptography/)
  assert.match(probeCs, /MachineGuid/)

  const exeCandidates = [
    path.join(root, 'native', 'dist', 'Oes.WindowsAgent', 'Oes.WindowsAgent.exe'),
    path.join(root, 'native', 'Oes.WindowsAgent', 'bin', 'Release', 'net8.0', 'Oes.WindowsAgent.exe'),
  ]
  const existingExe = exeCandidates.find((candidate) => existsSync(candidate))
  if (existingExe) {
    const probeRun = spawnSync(existingExe, ['--probe'], { encoding: 'utf8', windowsHide: true })
    assert.equal(probeRun.status, 0, `Oes.WindowsAgent --probe exited with ${probeRun.status}: ${probeRun.stderr}`)
    const parsed = JSON.parse(probeRun.stdout.trim())
    assert.match(parsed.deviceFingerprint, /^[A-Za-z0-9._:-]{16,128}$/)
    assert.equal(typeof parsed.displayCount, 'number')
  }
})

for (const failStatus of [403, 409]) {
  test(`M4 Iter2: staggered 401 when onSessionRevoked calls client.clearSession() fires once with ${failStatus} and resets on login()`, async () => {
    const originalFetch = globalThis.fetch
    const revokedEvents = []
    let releaseHeartbeat
    const heartbeatGate = new Promise((resolve) => {
      releaseHeartbeat = resolve
    })
    let phase = 'first-session'
    let ticketAttempt = 0
    let refreshAttempt = 0

    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        const suffix = phase === 'first-session' ? '1' : '2'
        return jsonResponse({
          accessToken: `acc-${suffix}`,
          refreshToken: `ref-${suffix}`,
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        ticketAttempt += 1
        if (phase === 'first-session') {
          return jsonResponse({ status: 401, detail: 'Expired 1' }, 401)
        }
        if (init.headers?.Authorization === 'Bearer acc-2') {
          return jsonResponse({ status: 401, detail: 'Expired 2' }, 401)
        }
        assert.equal(init.headers?.Authorization, 'Bearer acc-3')
        return jsonResponse({
          id: 't1',
          shiftId: 's1',
          shiftName: 'Ca 1',
          roomLab: 'P201',
          startTime: '2026-11-27T08:00:00Z',
          endTime: '2026-11-27T09:00:00Z',
          shiftStatus: 'in_progress',
          requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
          studentId: 'u1',
          seatNumber: 1,
          status: 'IN_PROGRESS',
          examSetId: 'set1',
          examSetCode: 'DE01',
          examInputMode: 'VoiceOnly',
          transcriptBufferSeconds: 60,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
          serverNowUtc: '2026-11-27T08:05:00Z',
          questions: [],
        })
      }
      if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
        refreshAttempt += 1
        if (phase === 'first-session') {
          setTimeout(() => releaseHeartbeat(), 20)
          return jsonResponse(
            {
              status: failStatus,
              detail: failStatus === 403 ? 'Locked' : 'Refresh conflict',
              errorCode: failStatus === 403 ? 'ACCOUNT_LOCKED' : 'REFRESH_TOKEN_CONFLICT',
            },
            failStatus,
          )
        }
        return jsonResponse({
          accessToken: 'acc-3',
          refreshToken: 'ref-3',
          tokenType: 'Bearer',
          expiresIn: 900,
        })
      }
      if (urlStr.endsWith('/tickets/t1/heartbeat')) {
        assert.equal(init.headers?.Authorization, 'Bearer acc-1')
        await heartbeatGate
        return jsonResponse({ status: 401, detail: 'Staggered 401' }, 401)
      }
      throw new Error(`Unexpected URL: ${urlStr}`)
    }

    try {
      let client
      client = new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        onSessionRevoked: (event) => {
          revokedEvents.push(event)
          // Exact App.tsx handleSessionRevoked behavior: clears session inside callback.
          client.clearSession()
        },
      })

      await client.login('sv001', 'Password123!')
      await Promise.allSettled([client.getCurrentTicket(), client.sendHeartbeat('t1')])

      assert.equal(revokedEvents.length, 1, 'onSessionRevoked must fire only once even when clearSession() is called')
      assert.equal(revokedEvents[0].status, failStatus)
      assert.equal(
        revokedEvents[0].reason,
        failStatus === 403 ? 'ACCOUNT_LOCKED' : 'REFRESH_CONFLICT',
      )

      // Fresh login resets sessionRevoked so subsequent 401 refreshes normally.
      phase = 'second-session'
      await client.login('sv001', 'Password123!')
      const recoveredTicket = await client.getCurrentTicket()
      assert.equal(recoveredTicket.id, 't1')
      assert.equal(refreshAttempt, 2)
      assert.equal(ticketAttempt, 3)
      assert.equal(revokedEvents.length, 1)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
}

test('M4 Iter2: flushPendingAntiCheatLogsQueue drops permanent 413/415/410 4xx and drains valid logs while preserving 401/408/429/5xx/network', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()

  const mkReq = (id) => ({
    ticketId: 't-ac-4xx',
    shiftId: 's1',
    studentId: 'u1',
    clientEventId: id,
    eventType: 'WINDOW_BLUR',
    severity: 'HIGH',
    details: id,
  })

  try {
    // Part A: 413, 415, 410 are deleted; valid log succeeds; 429 stops and preserves remaining
    for (const id of ['evt-413', 'evt-415', 'evt-410', 'evt-good', 'evt-429', 'evt-after-429']) {
      await savePendingAntiCheatLog(mkReq(id))
    }

    const attempted = []
    const flushedA = await flushPendingAntiCheatLogsQueue({
      apiClient: {
        async logAntiCheat(req) {
          attempted.push(req.clientEventId)
          if (req.clientEventId === 'evt-413') throw new ApiProblemError({ status: 413, detail: 'Too Large' }, 413)
          if (req.clientEventId === 'evt-415') throw new ApiProblemError({ status: 415, detail: 'Unsupported Media' }, 415)
          if (req.clientEventId === 'evt-410') throw new ApiProblemError({ status: 410, detail: 'Gone' }, 410)
          if (req.clientEventId === 'evt-429') throw new ApiProblemError({ status: 429, detail: 'Rate Limit' }, 429)
        },
      },
      ticketId: 't-ac-4xx',
    })

    assert.equal(flushedA, 1)
    assert.deepEqual(attempted, ['evt-413', 'evt-415', 'evt-410', 'evt-good', 'evt-429'])
    assert.deepEqual(
      (await loadPendingAntiCheatLogs('t-ac-4xx')).map((item) => item.clientEventId),
      ['evt-429', 'evt-after-429'],
    )

    // Part B: 401, 408, 503, and network errors preserve the queue item and stop draining
    for (const failure of [
      { id: 'evt-401', err: new ApiProblemError({ status: 401, detail: 'Unauthorized' }, 401) },
      { id: 'evt-408', err: new ApiProblemError({ status: 408, detail: 'Request Timeout' }, 408) },
      { id: 'evt-503', err: new ApiProblemError({ status: 503, detail: 'Unavailable' }, 503) },
      { id: 'evt-net', err: new TypeError('fetch failed') },
    ]) {
      const ticketKey = `t-${failure.id}`
      await savePendingAntiCheatLog({ ...mkReq(failure.id), ticketId: ticketKey })
      await savePendingAntiCheatLog({ ...mkReq(`${failure.id}-next`), ticketId: ticketKey })
      const flushed = await flushPendingAntiCheatLogsQueue({
        apiClient: {
          async logAntiCheat() {
            throw failure.err
          },
        },
        ticketId: ticketKey,
      })
      assert.equal(flushed, 0)
      assert.deepEqual(
        (await loadPendingAntiCheatLogs(ticketKey)).map((item) => item.clientEventId),
        [failure.id, `${failure.id}-next`],
      )
    }
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('M4 Iter2: resolveQuestionImageUrl rejects javascript: and vbscript: schemes', () => {
  assert.equal(resolveQuestionImageUrl('javascript:alert(1)', 'https://oralexam.io.vn/api/v1'), null)
  assert.equal(resolveQuestionImageUrl('  JaVaScRiPt:alert(1)', 'https://oralexam.io.vn/api/v1'), null)
  assert.equal(resolveQuestionImageUrl('java\tscript:alert(1)', 'https://oralexam.io.vn/api/v1'), null)
  assert.equal(resolveQuestionImageUrl('vbscript:msgbox(1)', 'https://oralexam.io.vn/api/v1'), null)
  assert.equal(
    resolveQuestionImageUrl('/uploads/questions/q1.png', 'https://oralexam.io.vn/api/v1'),
    'https://oralexam.io.vn/uploads/questions/q1.png',
  )
})

test('M4 Iter2: heartbeat onTerminate / submitExam(true) awaits in-flight completeQuestion mid-STT with 1 upload, 1 answer, and no busy flicker', () => exerciseLiveHeartbeat(false))
test('R03: HOLD and recovery count only outstanding drafts, sealed submissions and part handoffs', () => {
  const draft = { ticketId: 't', questionId: 'q', questionItemId: 'item', contentHash: 'h', draftVersion: 3 }
  const key = buildWritingDraftKey('t', 'q', 'item')
  const hashes = new Map([[key, 'h']]), versions = new Map([[key, 3]])
  const count = (change = {}) => pendingRecoveryData([], [{ ...draft, ...change }], 0, hashes, versions).pending
  assert.equal(count(), 0)
  assert.equal(count({ sealedAt: '2026-12-22T08:30:00Z' }), 1)
  assert.equal(count({ draftVersion: 4 }), 1)
  assert.equal(count({ contentHash: 'different' }), 1)
  assert.equal(count({ questionItemId: 'other' }), 1)
  assert.equal(count({ ticketId: 'other' }), 1)
  const combined = pendingRecoveryData([{ metadata: { reviewCount: 2 } }, { metadata: { queued: true } }],
    [draft, { ...draft, contentHash: 'new' }], 1, hashes, versions)
  assert.equal(combined.pending, 3)
  assert.deepEqual(combined.writing.map(w => w.contentHash), ['new'])
  versions.clear()
  assert.equal(count(), 1)
})

test('P0: password input retries retain session and live HOLD stops capture without a duplicate incident', () => exerciseLiveHeartbeat(true))

test('EO-05: unlock in place skips device checks and retries a lost read without a second check-in', () =>
  exerciseLiveHeartbeat(false, 'unlock'))
test('EO-05: replacement device must pass pre-check before continuing the approved session', () =>
  exerciseLiveHeartbeat(false, 'switch'))

async function exerciseLiveHeartbeat(hold, decision) {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  function createFakeDom() {
    class FakeNode {
      constructor(nodeType, nodeName) {
        this.nodeType = nodeType
        this.nodeName = nodeName
        this.parentNode = null
        this.childNodes = []
        this.ownerDocument = null
        this.listeners = new Map()
      }
      get firstChild() {
        return this.childNodes[0] ?? null
      }
      get lastChild() {
        return this.childNodes[this.childNodes.length - 1] ?? null
      }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
      }
      get previousSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null
      }
      appendChild(child) {
        return this.insertBefore(child, null)
      }
      insertBefore(child, refChild) {
        if (child.nodeType === 11) {
          const moved = [...child.childNodes]
          for (const item of moved) this.insertBefore(item, refChild)
          return child
        }
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = this
        child.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument
        if (!refChild) {
          this.childNodes.push(child)
        } else {
          const idx = this.childNodes.indexOf(refChild)
          if (idx >= 0) this.childNodes.splice(idx, 0, child)
          else this.childNodes.push(child)
        }
        return child
      }
      removeChild(child) {
        const idx = this.childNodes.indexOf(child)
        if (idx >= 0) {
          this.childNodes.splice(idx, 1)
          child.parentNode = null
        }
        return child
      }
      addEventListener(type, fn) {
        const set = this.listeners.get(type) ?? new Set()
        set.add(fn)
        this.listeners.set(type, set)
      }
      removeEventListener(type, fn) {
        this.listeners.get(type)?.delete(fn)
      }
      dispatchEvent(event) {
        event.target ??= this
        event.preventDefault ??= () => {}
        event.stopPropagation ??= () => {}
        let current = this
        while (current) {
          event.currentTarget = current
          const set = current.listeners.get(event.type)
          if (set) {
            for (const fn of Array.from(set)) fn(event)
          }
          current = current.parentNode
        }
        return true
      }
    }

    class FakeText extends FakeNode {
      constructor(text) {
        super(3, '#text')
        this._text = String(text)
      }
      get nodeValue() {
        return this._text
      }
      set nodeValue(val) {
        this._text = String(val)
      }
      get textContent() {
        return this._text
      }
      set textContent(val) {
        this._text = String(val)
      }
    }

    class FakeComment extends FakeNode {
      constructor(text) {
        super(8, '#comment')
        this._text = String(text)
      }
      get nodeValue() {
        return this._text
      }
      set nodeValue(val) {
        this._text = String(val)
      }
    }

    class FakeElement extends FakeNode {
      constructor(tagName) {
        super(1, tagName.toUpperCase())
        this.tagName = tagName.toUpperCase()
        this.attrs = new Map()
        this.style = {}
        this._value = ''
        this.disabled = false
        this.type = ''
        this.id = ''
        this.className = ''
        this.isContentEditable = false
      }
      get value() {
        return this._value
      }
      set value(val) {
        this._value = String(val ?? '')
      }
      get textContent() {
        return this.childNodes.map((c) => c.textContent ?? '').join('')
      }
      set textContent(val) {
        for (const c of [...this.childNodes]) this.removeChild(c)
        if (val !== '' && val !== null && val !== undefined) {
          this.appendChild(this.ownerDocument.createTextNode(String(val)))
        }
      }
      setAttribute(name, val) {
        const str = String(val)
        this.attrs.set(name, str)
        if (name === 'id') this.id = str
        if (name === 'class') this.className = str
        if (name === 'type') this.type = str
        if (name === 'disabled') this.disabled = true
      }
      getAttribute(name) {
        return this.attrs.get(name) ?? null
      }
      removeAttribute(name) {
        this.attrs.delete(name)
        if (name === 'disabled') this.disabled = false
      }
      hasAttribute(name) {
        return this.attrs.has(name)
      }
      focus() {}
      blur() {}
    }

    installFocusDom(FakeElement)
    const doc = new FakeNode(9, '#document')
    doc.visibilityState = 'visible'
    doc.activeElement = null
    doc.createElement = (tag) => {
      const el = new FakeElement(tag)
      el.ownerDocument = doc
      return el
    }
    doc.createElementNS = (_ns, tag) => doc.createElement(tag)
    doc.createTextNode = (text) => {
      const node = new FakeText(text)
      node.ownerDocument = doc
      return node
    }
    doc.createComment = (text) => {
      const node = new FakeComment(text)
      node.ownerDocument = doc
      return node
    }
    doc.createDocumentFragment = () => {
      const frag = new FakeNode(11, '#document-fragment')
      frag.ownerDocument = doc
      return frag
    }
    doc.documentElement = doc.createElement('html')
    doc.head = doc.createElement('head')
    doc.body = doc.createElement('body')
    doc.appendChild(doc.documentElement)
    doc.documentElement.appendChild(doc.head)
    doc.documentElement.appendChild(doc.body)
    return { doc, FakeElement }
  }

  function findAll(rootNode, predicate, out = []) {
    if (predicate(rootNode)) out.push(rootNode)
    for (const child of rootNode.childNodes ?? []) findAll(child, predicate, out)
    return out
  }

  function findButton(rootNode, labelSubstring) {
    return findAll(
      rootNode,
      (node) => node.tagName === 'BUTTON' && node.textContent.includes(labelSubstring),
    )[0]
  }

  function findById(rootNode, id) {
    return findAll(rootNode, (node) => node.id === id)[0]
  }

  function setInputValue(el, value) {
    const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
    el.value = value
    if (reactPropsKey && el[reactPropsKey]?.onChange) {
      el[reactPropsKey].onChange({ target: el, currentTarget: el })
    }
  }

  function clickEl(el) {
    const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
    if (reactPropsKey && el[reactPropsKey]?.onClick) {
      el[reactPropsKey].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
      return
    }
    el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
  }

  function submitForm(formEl) {
    const reactPropsKey = Object.keys(formEl).find((k) => k.startsWith('__reactProps$'))
    if (reactPropsKey && formEl[reactPropsKey]?.onSubmit) {
      return formEl[reactPropsKey].onSubmit({ preventDefault: () => {}, target: formEl, currentTarget: formEl })
    }
    formEl.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
    return undefined
  }

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    MediaRecorder: globalThis.MediaRecorder,
    AudioContext: globalThis.AudioContext,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const { doc, FakeElement } = createFakeDom()
  const windowListeners = new Map()
  let rafId = 0
  let fakePerfNow = 1000
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => fakePerfNow

  const fakeWindow = {
    document: doc,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: (type, fn) => {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener: (type, fn) => windowListeners.get(type)?.delete(fn),
    kioskApi: {
      recoveryArchive: async () => true,
      getRuntimeInfo: async () => ({
        appName: 'Oral Exam Desktop Kiosk',
        appVersion: '0.1.1',
        isPackaged: false,
        isKioskMode: true,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-1234567890abcdef',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: '2026-11-27T08:00:00Z',
        },
      }),
      authorizeExitAfterSubmit: async () => true,
      requestExit: async () => true,
      onSecurityEvent: () => () => {},
    },
  }
  doc.defaultView = fakeWindow

  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = FakeElement
  globalThis.HTMLTextAreaElement = FakeElement
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => {}, onended: null }],
          getAudioTracks: () => [{ stop: () => {}, onended: null }],
        }),
      },
    },
  })
  globalThis.indexedDB = createFakeIndexedDb()
  const rafTimers = new Map()
  globalThis.requestAnimationFrame = (cb) => {
    rafId += 1
    const id = rafId
    const timer = setTimeout(() => {
      rafTimers.delete(id)
      fakePerfNow += 100
      cb(fakePerfNow)
    }, 1)
    rafTimers.set(id, timer)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    const timer = rafTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      rafTimers.delete(id)
    }
  }
  globalThis.AudioContext = class FakeAudioContext {
    currentTime = 0
    destination = {}
    resume() { return Promise.resolve() }
    createOscillator() { return { frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() { queueMicrotask(() => this.onended?.()) }, onended: null } }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} } }
    createAnalyser() {
      return {
        fftSize: 2048,
        getByteTimeDomainData(arr) {
          arr.fill(160)
        },
      }
    }
    createMediaStreamSource() {
      return { connect() {} }
    }
    close() {
      return Promise.resolve()
    }
  }
  globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported = (mimeType) => mimeType === 'audio/webm'
    constructor() {
      this.state = 'inactive'
      this.ondataavailable = null
      this.onstop = null
    }
    start() {
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['real-webm-audio-data'], { type: 'audio/webm' }) })
      this.onstop?.()
    }
  }

  let authCalls = 0
  let putCalls = 0
  let answerCalls = 0
  let submitExamCalls = 0
  let followUpCalls = 0
  const submittedAnswers = []
  let resolveStt
  const sttStarted = new Promise((resolve) => {
    resolveStt = { notifyStarted: resolve, release: null }
  })
  const sttResponseGate = new Promise((resolve) => {
    resolveStt.release = resolve
  })
  let sendTimeUpHeartbeat = false
  let heartbeatResolver = null

  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 600_000).toISOString()

  const passwordTokens = []
  let holdStarted = false
  let holdReads = 0
  const recoveries = []
  const resumes = []
  let checkIns = 0
  let locked = decision === 'unlock'
  let loseFirstRead = locked
  const machine = 'oes-win-1234567890abcdef'
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    if (decision && urlStr.endsWith('/tickets/t-race/recovery') && !resumes.length) {
      recoveries.push(JSON.parse(init.body))
      return jsonResponse({ ticketId: 't-race', resumeState: 'RESUME_READY', resumeIncidentId: 'approval',
        incidents: [{ id: 'approval', kind: 'SESSION_INTERRUPTED', status: 'APPROVED' }] })
    }
    if (decision && urlStr.endsWith('/tickets/t-race/resume')) {
      resumes.push([JSON.parse(init.body).incidentId, init.headers['X-Kiosk-Session-Token']])
      return jsonResponse({ ticketId: 't-race', resumeState: 'ACTIVE', resumeIncidentId: 'approval',
        incidents: [{ id: 'approval', kind: 'SESSION_INTERRUPTED', status: 'RESUMED' }] })
    }
    if (hold && urlStr.endsWith('/auth/kiosk/change-password')) {
      passwordTokens.push(init.headers.Authorization)
      if (passwordTokens.length < 3) return jsonResponse({ detail: 'Invalid input' }, passwordTokens.length === 1 ? 400 : 422)
      return jsonResponse({ accessToken: 'acc-2', refreshToken: 'ref-2', mustChangePassword: false })
    }
    if (holdStarted && urlStr.endsWith('/tickets/t-race/recovery')) {
      recoveries.push(JSON.parse(init.body))
      return jsonResponse({ ticketId: 't-race', resumeState: 'BLOCKED', incidents: [] })
    }
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: hold,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV Test', role: 'student' },
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      if (resumes.length && loseFirstRead) {
        loseFirstRead = false
        return jsonResponse({ detail: 'Try again' }, 503)
      }
      return jsonResponse({
        id: 't-race',
        ...(decision && {
          isKioskLocked: locked, deviceUnlockCount: locked ? 0 : 1,
          deviceId: decision === 'switch' && !checkIns ? null : machine,
          resumeState: locked || resumes.length ? 'ACTIVE' : 'RESUME_READY',
        }),
        shiftId: 's1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: nowIso,
        endTime: endIso,
        shiftStatus: 'in_progress',
        requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
        studentId: 'u1',
        seatNumber: 5,
        status: 'IN_PROGRESS',
        examSetId: 'set1',
        examSetCode: 'DE01',
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: true,
        maxFollowUpQuestions: 2,
        serverNowUtc: nowIso,
        examStartedAt: nowIso,
        questions: decision && !resumes.length ? [] : [
          {
            questionId: 'q1',
            orderIndex: 1,
            title: 'DIP',
            content: 'Explain DIP',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
          },
        ],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race/check-in')) {
      checkIns++
      return jsonResponse({
        id: 't-race',
        shiftId: 's1',
        studentId: 'u1',
        seatNumber: 5,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: nowIso,
        examSetId: 'set1',
        activeSessionToken: 'kiosk-sess-1',
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race')) {
      if (holdStarted) holdReads++
      return jsonResponse({
        resumeState: decision && !resumes.length ? 'RESUME_READY' : holdStarted ? 'HOLD' : 'ACTIVE',
        ticketId: 't-race',
        shiftId: 's1',
        status: 'IN_PROGRESS',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        serverNowUtc: nowIso,
        deviceId: 'oes-win-1234567890abcdef',
        deviceLockedAt: nowIso,
        deviceUnlockCount: decision ? 1 : 0,
        followUps: [],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race/heartbeat')) {
      if (hold) return new Promise(resolve => {
        heartbeatResolver = () => {
          holdStarted = true
          resolve(jsonResponse({ errorCode: 'SESSION_RESUME_REQUIRED' }, 409))
        }
      })
      if (!sendTimeUpHeartbeat) {
        return new Promise((resolve) => {
          heartbeatResolver = () =>
            resolve(
              jsonResponse({
                ticketId: 't-race',
                shiftId: 's1',
                ticketStatus: 'IN_PROGRESS',
                shiftStatus: 'in_progress',
                serverUtcNow: nowIso,
                remainingShiftSeconds: 0,
                isLocked: false,
                deviceUnlockRequired: false,
                shouldTerminateExam: true,
                notice: null,
              }),
            )
        })
      }
      return jsonResponse({
        ticketId: 't-race',
        shiftId: 's1',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: nowIso,
        remainingShiftSeconds: 0,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: true,
        notice: null,
      })
    }
    if (urlStr.endsWith('/speech/stt')) {
      resolveStt.notifyStarted()
      await sttResponseGate
      return jsonResponse({ text: 'my real spoken answer', rawText: 'my real spoken answer', provider: 'whisper' })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race/questions/q1/audio-upload-authorizations')) {
      authCalls += 1
      return jsonResponse({
        objectKey: 'official/s1/t-race/q1_0.webm',
        fileName: '05_SE001_Q1.webm',
        uploadUrl: 'https://r2.example/t-race/q1',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
      })
    }
    if (urlStr === 'https://r2.example/t-race/q1') {
      putCalls += 1
      return new Response(null, { status: 200 })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race/questions/q1/answers')) {
      answerCalls += 1
      const parsedBody = JSON.parse(init.body)
      submittedAnswers.push(parsedBody)
      return jsonResponse({
        submissionId: 'sub-race-1',
        ticketId: 't-race',
        examQuestionId: 'q1',
        followUpIndex: 0,
        audioObjectKey: parsedBody.audioObjectKey,
        audioHashSha256: parsedBody.audioHashSha256,
        status: 'RECORDED',
        canRequestFollowUp: true,
      })
    }
    if (urlStr.includes('/next-followup')) {
      followUpCalls += 1
      return jsonResponse({ hasMoreFollowUp: false, followUpIndex: 0, maxFollowUpQuestions: 2, parentSubmissionId: 'sub-race-1', questionId: 'q1', followUpPrompt: null })
    }
    if (urlStr.endsWith('/tickets/t-race/recovery')) return jsonResponse({ ticketId: 't-race', incidents: [], pendingCount: 0 })
    if (urlStr.endsWith('/tickets/t-race/submission') && init.method === 'GET') {
      const answers = [{questionId:'q1',submissionId:'sub-race-1',sha256:submittedAnswers[0].audioHashSha256,answerKind:'AUDIO'}]
      return jsonResponse({ ticketId: 't-race', status: 'SUBMITTED', submittedAt: new Date().toISOString(),
        examConfigVersion: 'a'.repeat(32) + '.1', totalSubmissions: answers.length, pendingSubmissions: 0, gradedSubmissions: 0, failedSubmissions: 0,
        requiredAnswers: answers.map(a => ({ ...a, state: 'RECEIVED', followUpIndex: 0 })) })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-race/submission')) {
      submitExamCalls += 1
      assert.deepEqual(JSON.parse(init.body), { answers: [], finalizePerTurn: true })
      return jsonResponse({
        ticketId: 't-race',
        status: 'SUBMITTED',
        submittedAt: nowIso,
        submissionCount: 1,
        isKioskLocked: true,
      })
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  const container = doc.createElement('div')
  doc.body.appendChild(container)
  const rootInstance = createRoot(container)

  try {
    await act(async () => {
      rootInstance.render(React.createElement(App))
    })

    // 1) Sign in
    await act(async () => {
      setInputValue(findById(container, 'username'), 'sv001')
      setInputValue(findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      const form = findAll(container, (n) => n.tagName === 'FORM')[0]
      await submitForm(form)
    })

    if (hold) {
      await act(async () => setInputValue(findById(container, 'new-password'), 'Sample-Pass123!'))
      for (let i = 0; i < 3; i++) {
        await act(async () => submitForm(findAll(container, n => n.tagName === 'FORM')[0]))
      }
      assert.deepEqual(passwordTokens, Array(3).fill('Bearer acc-1'))
    }
    async function waitForButton(label) {
      for (let i = 0; i < 250 && !findButton(container, label); i++) {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
      }
      const button = findButton(container, label)
      assert.ok(button, `Missing ${label} in ${container.textContent}`)
      return button
    }

    async function continueApprovedSession() {
      const button = await waitForButton('Tiếp tục thi')
      assert.equal(checkIns, 1)
      assert.equal(resumes.length, 0)
      assert.equal(findButton(container, 'Ghi âm'), undefined)
      await act(async () => clickEl(button))
      if (decision === 'unlock') {
        const retry = await waitForButton('Thử lại')
        await act(async () => clickEl(retry))
      }
      await waitForButton('Ghi âm')
      assert.deepEqual(resumes, [['approval', 'kiosk-sess-1']])
      assert.equal(checkIns, 1)
      assert.ok(recoveries.length > 0)
      assert.ok(recoveries.every(body => !body.incident))
    }
    if (decision === 'unlock') {
      const check = await waitForButton('Kiểm tra lại trạng thái vé')
      locked = false
      await act(async () => clickEl(check))
      return await continueApprovedSession()
    }
    if (decision === 'switch') {
      assert.equal(checkIns, 0)
      assert.equal(findButton(container, 'Tiếp tục thi'), undefined)
    }
    // 2) Pre-check: run the 3s mic test and check in
    await act(async () => {
      clickEl(findButton(container, 'Kiểm tra'))
    })
    // Render each fake-clock sampling step before inspecting readiness.
    for (let frame = 0; frame < 100 && !findButton(container, 'Kiểm tra lại'); frame++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    }
    assert.ok(findButton(container, 'Kiểm tra lại'), 'Microphone must pass after two seconds of sampled sound')
    await act(async () => {
      clickEl(findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 20))
    })

    if (decision === 'switch') return await continueApprovedSession()
    // 3) Lobby -> Start exam
    await act(async () => {
      clickEl(findButton(container, 'Bắt đầu làm bài'))
      await new Promise((r) => setTimeout(r, 20))
    })

    // 4) Start recording -> stop recording (enters completeQuestion -> stalls mid-/speech/stt)
    await act(async () => {
      clickEl(findButton(container, 'Ghi âm'))
    })
    if (hold) {
      await act(async () => {
        heartbeatResolver()
        for (let i = 0; i < 50 && !recoveries.length; i++) await new Promise(r => setTimeout(r, 10))
      })
      assert.equal(holdReads, 1)
      assert.equal(recoveries.length, 1)
      assert.equal(recoveries[0].incident, undefined)
      assert.match(container.textContent, /Khảo thí không cho phép tiếp tục/)
      assert.equal(authCalls, 0)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 1_550))
    await act(async () => {
      clickEl(findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Dừng ghi âm')[0])
      await sttStarted
    })

    // 5) Fire heartbeat onTerminate while completeQuestion is mid-STT, and monitor busy button state
    const busyStatesAfterTerminate = []
    const observeBusy = () => {
      const micBtn = findAll(
        container,
        (n) => n.tagName === 'BUTTON' && (n.className || '').includes('practice-mic-orb'),
      )[0]
      if (micBtn) busyStatesAfterTerminate.push(micBtn.disabled)
    }

    await act(async () => {
      sendTimeUpHeartbeat = true
      heartbeatResolver?.()
      await new Promise((r) => setTimeout(r, 15))
      observeBusy()
    })

    // Release STT and verify submitExam finishes cleanly without premature setBusy(false)
    await act(async () => {
      resolveStt.release()
      for (let i = 0; i < 8; i += 1) {
        await new Promise((r) => setTimeout(r, 15))
        observeBusy()
        if (container.textContent.includes('Bài làm đã được lưu an toàn')) break
      }
    })

    assert.match(container.textContent, /Bài làm đã được lưu an toàn/)
    assert.equal(authCalls, 1, 'Expected exactly 1 audio-upload-authorizations call')
    assert.equal(putCalls, 1, 'Expected exactly 1 R2 PUT call')
    assert.equal(answerCalls, 1, 'Expected exactly 1 submitQuestionAnswer call')
    assert.equal(followUpCalls, 0, 'Must not request follow-up when submitExam took over')
    assert.equal(submitExamCalls, 1, 'Expected exactly 1 submitExam call')
    assert.equal(submittedAnswers[0].initialVoiceTranscript, 'my real spoken answer')
    assert.equal(submittedAnswers[0].transcriptWhisper, 'my real spoken answer')
    assert.ok(
      busyStatesAfterTerminate.every((disabled) => disabled === true),
      `Mic/exam button must stay disabled throughout submission, saw: ${JSON.stringify(busyStatesAfterTerminate)}`,
    )
  } finally {
    for (const timer of rafTimers.values()) clearTimeout(timer)
    rafTimers.clear()
    await act(async () => {
      rootInstance.unmount()
    })
    performance.now = origPerfNow
    globalThis.document = originals.document
    globalThis.window = originals.window
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
    globalThis.indexedDB = originals.indexedDB
    globalThis.fetch = originals.fetch
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.AudioContext = originals.AudioContext
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
}

test('M4: electron/security.ts blocks new shortcuts, emits TAB_SWITCH only on non-repeat keyDown, and watches multi-monitor', () => {
  const Module = require('node:module')
  const originalLoad = Module._load
  const securityPath = path.join(root, 'node_modules', '.tmp', 'test-dist-electron', 'security.js')
  const configPath = path.join(root, 'node_modules', '.tmp', 'test-dist-electron', 'config.js')

  let mockDisplays = [{ id: 1 }]
  const screenListeners = new Map()
  const webContentsListeners = new Map()
  const windowListeners = new Map()

  Module._load = function patchedLoad(request) {
    if (request === 'electron/main') {
      return {
        app: { isPackaged: true },
        screen: {
          getAllDisplays: () => mockDisplays,
          on: (evt, fn) => screenListeners.set(evt, fn),
          removeListener: (evt) => screenListeners.delete(evt),
        },
      }
    }
    return originalLoad.apply(this, arguments)
  }

  try {
    delete require.cache[configPath]
    delete require.cache[securityPath]
    const securityMod = require(securityPath)
    const emitted = []
    const fakeWindow = {
      isDestroyed: () => false,
      isMinimized: () => false,
      isFullScreen: () => true,
      isKiosk: () => true,
      setFullScreen: () => {},
      setKiosk: () => {},
      setAlwaysOnTop: () => {},
      focus: () => {},
      on: (evt, fn) => windowListeners.set(evt, fn),
      webContents: {
        setWindowOpenHandler: () => {},
        on: (evt, fn) => webContentsListeners.set(evt, fn),
      },
    }

    securityMod.configureWindowSecurity(fakeWindow, path.join(root, 'electron'), (evt) => emitted.push(evt))
    const beforeInput = webContentsListeners.get('before-input-event')
    assert.ok(beforeInput)

    const sendKey = (overrides) => {
      let prevented = false
      beforeInput(
        { preventDefault: () => { prevented = true } },
        { type: 'keyDown', key: 'F5', code: 'F5', isAutoRepeat: false, control: false, alt: false, meta: false, shift: false, ...overrides },
      )
      return prevented
    }

    assert.equal(sendKey({ type: 'keyDown', key: 'F5', isAutoRepeat: false }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'F5', isAutoRepeat: true }), true)
    assert.equal(sendKey({ type: 'keyUp', key: 'F5', isAutoRepeat: false }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'F4', control: true }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'p', control: true }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 's', control: true }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'u', control: true }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'F12' }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'I', control: true, shift: true }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'BrowserBack' }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'BrowserForward' }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'BrowserRefresh' }), true)
    assert.equal(sendKey({ type: 'keyDown', key: 'a' }), false)

    // Only non-repeat keyDown emissions:
    // TAB_SWITCH: F5, Ctrl+F4, BrowserBack, BrowserForward, BrowserRefresh (5)
    // DISALLOWED_PROCESS: Ctrl+P, Ctrl+U, F12, Ctrl+Shift+I (4). Ctrl+S is blocked without a violation.
    assert.equal(emitted.length, 9)
    assert.equal(emitted.filter((e) => e.eventType === 'TAB_SWITCH').length, 5)
    assert.equal(emitted.filter((e) => e.eventType === 'DISALLOWED_PROCESS').length, 4)

    // macOS (darwin) classification: Cmd+Shift+I / Cmd+Option+I / Cmd+P/U -> DISALLOWED_PROCESS;
    // Cmd+Tab / Cmd+Q / Cmd+Space -> TAB_SWITCH; Cmd+A / Cmd+Z (transcript editing) MUST NOT be blocked.
    const macWebContentsListeners = new Map()
    const macEmitted = []
    securityMod.configureWindowSecurity(
      {
        ...fakeWindow,
        on: () => {},
        webContents: {
          setWindowOpenHandler: () => {},
          on: (evt, fn) => macWebContentsListeners.set(evt, fn),
        },
      },
      path.join(root, 'electron'),
      (evt) => macEmitted.push(evt),
      'darwin',
    )
    const macBeforeInput = macWebContentsListeners.get('before-input-event')
    const sendMacKey = (overrides) => {
      let prevented = false
      macBeforeInput(
        { preventDefault: () => { prevented = true } },
        { type: 'keyDown', key: 'a', code: 'KeyA', isAutoRepeat: false, control: false, alt: false, meta: false, shift: false, ...overrides },
      )
      return prevented
    }
    assert.equal(sendMacKey({ key: 'a', meta: true }), false)
    assert.equal(sendMacKey({ key: 'z', meta: true }), false)
    assert.equal(sendMacKey({ key: 'i', meta: true, shift: true }), true)
    assert.equal(sendMacKey({ key: 'i', meta: true, alt: true }), true)
    assert.equal(sendMacKey({ key: 'p', meta: true }), true)
    assert.equal(sendMacKey({ key: 's', meta: true }), true)
    assert.equal(sendMacKey({ key: 'Tab', code: 'Tab', meta: true }), true)
    assert.equal(sendMacKey({ key: 'q', meta: true }), true)
    assert.equal(macEmitted.filter((e) => e.eventType === 'DISALLOWED_PROCESS').length, 3)
    assert.equal(macEmitted.filter((e) => e.eventType === 'TAB_SWITCH').length, 2)

    const stopWatch = securityMod.watchDisplayChanges((evt) => emitted.push(evt))
    mockDisplays = [{ id: 1 }, { id: 2 }]
    screenListeners.get('display-added')?.()
    assert.equal(emitted.filter((e) => e.eventType === 'MULTI_MONITOR').length, 1)
    stopWatch()
    assert.equal(screenListeners.size, 0)
  } finally {
    Module._load = originalLoad
  }
})

test('M4: PreCheckScreen relaxes windowsAgent requirement only in non-strict mode, LobbyScreen checks isExamPublished, WaitingTicketScreen & BlockedScreen polish', () => {
  // Non-strict (altTabTestMode: true) with windowsAgent: null -> Check-in stays enabled
  const testModeHtml = renderToStaticMarkup(
    React.createElement(PreCheckScreen, {
      microphoneReady: true,
      recordingFormatSupported: true,
      micTestSeconds: 5,
      micLevel: 72,
      displayCount: 1,
      isKioskMode: true,
      altTabTestMode: true,
      platform: 'win32',
      securitySnapshot: {
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: null,
      },
      scanningEnvironment: false,
      busy: false,
      onTest: async () => {},
      onRescanEnvironment: async () => {},
      onCheckIn: async () => {},
      onReturnToSignIn: () => {},
    }),
  )
  assert.doesNotMatch(testModeHtml, /disabled=""[^>]*>Hoàn tất kiểm tra và vào phòng chờ/)
  assert.match(testModeHtml, />Quay về đăng nhập</)

  // PreCheckScreen keeps "Quay về đăng nhập" clickable during testingMic while disabling mic-test & check-in buttons
  const testingMicHtml = renderToStaticMarkup(
    React.createElement(PreCheckScreen, {
      microphoneReady: false,
      recordingFormatSupported: true,
      micTestSeconds: 3,
      micLevel: 64,
      displayCount: 1,
      isKioskMode: true,
      altTabTestMode: false,
      platform: 'win32',
      securitySnapshot: {
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-1234567890abcdef',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: '2026-12-01T00:00:00Z',
        },
      },
      scanningEnvironment: false,
      testingMic: true,
      busy: false,
      onTest: async () => {},
      onRescanEnvironment: async () => {},
      onCheckIn: async () => {},
      onReturnToSignIn: () => {},
    }),
  )
  assert.match(testingMicHtml, /disabled=""[^>]*>.*Đang nghe…/)
  assert.doesNotMatch(testingMicHtml, /disabled=""[^>]*>Quay về đăng nhập/)

  // LobbyScreen with isExamPublished: false must wait even if questions exist and shiftStatus is in_progress
  const unpublishedHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({ shiftStatus: 'in_progress', isExamPublished: false }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
      onRefreshTicket: async () => {},
    }),
  )
  assert.match(unpublishedHtml, /disabled=""[^>]*>Đang chờ mở ca &amp; phát đề…/)

  // WaitingTicketScreen renders sign-out escape hatch when onReturnToSignIn is provided
  const waitingHtml = renderToStaticMarkup(
    React.createElement(WaitingTicketScreen, {
      studentName: 'SV Test',
      busy: false,
      onRetry: async () => {},
      onReturnToSignIn: () => {},
    }),
  )
  assert.match(waitingHtml, /Quay về đăng nhập/)

  // BlockedScreen omits "0 lần mất tiêu điểm" when blurCount === 0
  const zeroBlurBlockedHtml = renderToStaticMarkup(
    React.createElement(BlockedScreen, {
      blurCount: 0,
      reason: 'ANTI_CHEAT',
      detailMessage: 'VM detected',
      checkingStatus: false,
      onCheckStatus: async () => {},
      onReturnToSignIn: () => {},
    }),
  )
  assert.doesNotMatch(zeroBlurBlockedHtml, /0 lần mất tiêu điểm/)
  assert.match(zeroBlurBlockedHtml, /Đình chỉ an ninh/)
})

test('M4: Oes.WindowsAgent detects SM_REMOTESESSION, SMBIOS VM registry, extra disallowed tools, and --parent-pid lifecycle', () => {
  const probeCs = read('native/Oes.WindowsAgent/Services/EnvironmentProbeService.cs')
  const programCs = read('native/Oes.WindowsAgent/Program.cs')
  assert.match(probeCs, /SmRemoteSession\s*=\s*0x1000/)
  assert.match(probeCs, /rdp-session/)
  assert.match(probeCs, /HARDWARE\\\\DESCRIPTION\\\\System\\\\BIOS|HARDWARE\\DESCRIPTION\\System\\BIOS/)
  for (const tool of ['claude', 'whatsapp', 'zoom', 'greenshot', 'lightshot', 'vncserver']) {
    assert.match(probeCs, new RegExp(`"${tool}"`))
  }
  assert.match(programCs, /--parent-pid/)
  assert.match(programCs, /GetProcessById/)
})

test('M4: executeTurnUploadAndSubmit forwards timestampsWhisper, concurrent saveTurnDraft shares 1 AES key, and flushPendingAntiCheatLogsQueue handles immediate lock & 409 TICKET_LOCKED', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()

  try {
    const ticket = makeTicket()
    const audio1 = new Blob(['audio-1'], { type: 'audio/webm' })
    const audio2 = new Blob(['audio-2'], { type: 'audio/webm' })

    // Concurrent saveTurnDraft on fresh DB must share one generated AES-GCM key so both decrypt cleanly
    const mkMeta = (questionId) => ({
      draftKey: buildTurnDraftKey(ticket.id, questionId, 0),
      ticketId: ticket.id,
      shiftId: ticket.shiftId,
      studentId: ticket.studentId,
      questionId,
      followUpIndex: 0,
      parentSubmissionId: null,
      followUpPrompt: null,
      initialVoiceTranscript: 't',
      transcriptWhisper: 't',
      timestampsWhisper: '{"words":[{"word":"t","start":0,"end":0.3}]}',
      timeSpentSeconds: 5,
      isManuallyEdited: false,
      objectKey: null,
      sha256: null,
      sha256Base64: null,
      uploadAuthorization: null,
      stage: 'RECORDED',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    await Promise.all([
      saveTurnDraft({ metadata: mkMeta('q-concurrent-1'), audio: audio1 }),
      saveTurnDraft({ metadata: mkMeta('q-concurrent-2'), audio: audio2 }),
    ])
    const loadedDrafts = await loadTicketTurnDrafts(ticket.id)
    assert.equal(loadedDrafts.length, 2)
    await clearTicketDrafts(ticket.id)

    // executeTurnUploadAndSubmit forwards timestampsWhisper
    let submittedReq = null
    const mockApi = {
      async createQuestionAudioUploadAuthorization() {
        return {
          objectKey: 'official/s1/t1/q1_0.webm',
          fileName: 'q1.webm',
          uploadUrl: 'https://r2.example/put',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
        }
      },
      async uploadAudio() {},
      async submitQuestionAnswer(_t, _q, req) {
        submittedReq = req
        return {
          submissionId: 'sub-ts',
          ticketId: ticket.id,
          questionId: 'q1',
          followUpIndex: 0,
          audioObjectKey: req.audioObjectKey,
          audioHashSha256: req.audioHashSha256,
          status: 'RECORDED',
          canRequestFollowUp: false,
        }
      },
    }
    await executeTurnUploadAndSubmit({
      apiClient: mockApi,
      ticket,
      questionId: 'q1',
      followUpIndex: 0,
      parentSubmissionId: null,
      followUpPrompt: null,
      audio: audio1,
      rawVoiceTranscript: 'hello',
      finalTranscript: 'hello',
      timestampsWhisper: '{"words":[{"word":"hello","start":0,"end":0.5}]}',
      isManuallyEdited: false,
      timeSpentSeconds: 10,
    })
    assert.equal(submittedReq.timestampsWhisper, '{"words":[{"word":"hello","start":0,"end":0.5}]}')

    // flushPendingAntiCheatLogsQueue triggers onTicketLocked on dto.isLocked === true & on 409 TICKET_LOCKED
    await savePendingAntiCheatLog({
      ticketId: 't-lock-1',
      shiftId: 's1',
      studentId: 'u1',
      clientEventId: 'evt-lock-dto',
      eventType: 'TAB_SWITCH',
      severity: 'HIGH',
      details: 'Locked by server',
    })
    let lockedFromDto = null
    let syncedBlur = null
    await flushPendingAntiCheatLogsQueue({
      apiClient: {
        async logAntiCheat() {
          return {
            id: 'ac-1',
            clientEventId: 'evt-lock-dto',
            ticketId: 't-lock-1',
            shiftId: 's1',
            studentId: 'u1',
            studentCode: 'SE1',
            studentName: 'SV',
            eventType: 'TAB_SWITCH',
            severity: 'high',
            details: 'Locked by server',
            violationCount: 1,
            isLocked: true,
            maxViolations: 3,
            lockThreshold: 4,
            remainingStrikes: 2,
            occurredAt: new Date().toISOString(),
          }
        },
      },
      ticketId: 't-lock-1',
      onTicketLocked: (dto) => {
        lockedFromDto = dto
      },
      onBlurCountSync: (count) => {
        syncedBlur = count
      },
    })
    assert.equal(lockedFromDto?.isLocked, true)
    assert.equal(syncedBlur, 2)

    await savePendingAntiCheatLog({
      ticketId: 't-lock-409',
      shiftId: 's1',
      studentId: 'u1',
      clientEventId: 'evt-lock-409',
      eventType: 'WINDOW_BLUR',
      severity: 'HIGH',
      details: 'Blur',
    })
    let lockedFrom409 = false
    await assert.rejects(
      () =>
        flushPendingAntiCheatLogsQueue({
          apiClient: {
            async logAntiCheat() {
              throw new ApiProblemError(
                { status: 409, type: 'https://oralexam.fpt.edu.vn/errors/ticket-locked', detail: 'TICKET_LOCKED' },
                409,
              )
            },
          },
          ticketId: 't-lock-409',
          onTicketLocked: () => {
            lockedFrom409 = true
          },
        }),
      (err) => err instanceof ApiProblemError && err.status === 409,
    )
    assert.equal(lockedFrom409, true)
    assert.equal((await loadPendingAntiCheatLogs('t-lock-409')).length, 0)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('M4: single attempt mic disconnect cannot request or consume an extra recording', () => exerciseMicDisconnect(0))
test('M4: App recovers from mid-exam mic disconnect, preserves VoiceWithTranscriptEdit state on upload error, forwards timestampsJson, and locks immediately on isKioskLocked / 409 TICKET_LOCKED', () => exerciseMicDisconnect(1))

async function exerciseMicDisconnect(maxReRecordings) {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  function createDom() {
    class FakeNode {
      constructor(nodeType, nodeName) {
        this.nodeType = nodeType
        this.nodeName = nodeName
        this.parentNode = null
        this.childNodes = []
        this.ownerDocument = null
        this.listeners = new Map()
      }
      get firstChild() { return this.childNodes[0] ?? null }
      get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
      }
      get previousSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null
      }
      appendChild(c) { return this.insertBefore(c, null) }
      insertBefore(c, ref) {
        if (c.nodeType === 11) {
          for (const item of [...c.childNodes]) this.insertBefore(item, ref)
          return c
        }
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = this
        c.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument
        if (!ref) this.childNodes.push(c)
        else {
          const idx = this.childNodes.indexOf(ref)
          if (idx >= 0) this.childNodes.splice(idx, 0, c)
          else this.childNodes.push(c)
        }
        return c
      }
      removeChild(c) {
        const idx = this.childNodes.indexOf(c)
        if (idx >= 0) {
          this.childNodes.splice(idx, 1)
          c.parentNode = null
        }
        return c
      }
      addEventListener(t, fn) {
        const set = this.listeners.get(t) ?? new Set()
        set.add(fn)
        this.listeners.set(t, set)
      }
      removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn) }
      dispatchEvent(e) {
        e.target ??= this
        e.preventDefault ??= () => {}
        e.stopPropagation ??= () => {}
        let cur = this
        while (cur) {
          e.currentTarget = cur
          const set = cur.listeners.get(e.type)
          if (set) for (const fn of Array.from(set)) fn(e)
          cur = cur.parentNode
        }
        return true
      }
    }
    class FakeText extends FakeNode {
      constructor(t) { super(3, '#text'); this._t = String(t) }
      get nodeValue() { return this._t }
      set nodeValue(v) { this._t = String(v) }
      get textContent() { return this._t }
      set textContent(v) { this._t = String(v) }
    }
    class FakeComment extends FakeNode {
      constructor(t) { super(8, '#comment'); this._t = String(t) }
      get nodeValue() { return this._t }
      set nodeValue(v) { this._t = String(v) }
    }
    class FakeElement extends FakeNode {
      constructor(tag) {
        super(1, tag.toUpperCase())
        this.tagName = tag.toUpperCase()
        this.attrs = new Map()
        this.style = {}
        this._value = ''
        this.disabled = false
        this.type = ''
        this.id = ''
        this.className = ''
        this.isContentEditable = false
      }
      get value() { return this._value }
      set value(v) { this._value = String(v ?? '') }
      get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join('') }
      set textContent(v) {
        for (const c of [...this.childNodes]) this.removeChild(c)
        if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v)))
      }
      setAttribute(n, v) {
        const s = String(v)
        this.attrs.set(n, s)
        if (n === 'id') this.id = s
        if (n === 'class') this.className = s
        if (n === 'type') this.type = s
        if (n === 'disabled') this.disabled = true
      }
      getAttribute(n) { return this.attrs.get(n) ?? null }
      removeAttribute(n) { this.attrs.delete(n); if (n === 'disabled') this.disabled = false }
      hasAttribute(n) { return this.attrs.has(n) }
      focus() {}
      blur() {}
    }
    installFocusDom(FakeElement)
    const doc = new FakeNode(9, '#document')
    doc.visibilityState = 'visible'
    doc.activeElement = null
    doc.createElement = (tag) => { const el = new FakeElement(tag); el.ownerDocument = doc; return el }
    doc.createElementNS = (_ns, tag) => doc.createElement(tag)
    doc.createTextNode = (t) => { const n = new FakeText(t); n.ownerDocument = doc; return n }
    doc.createComment = (t) => { const n = new FakeComment(t); n.ownerDocument = doc; return n }
    doc.createDocumentFragment = () => { const f = new FakeNode(11, '#document-fragment'); f.ownerDocument = doc; return f }
    doc.documentElement = doc.createElement('html')
    doc.head = doc.createElement('head')
    doc.body = doc.createElement('body')
    doc.appendChild(doc.documentElement)
    doc.documentElement.appendChild(doc.head)
    doc.documentElement.appendChild(doc.body)
    return { doc, FakeElement }
  }

  const findAll = (n, pred, out = []) => {
    if (pred(n)) out.push(n)
    for (const c of n.childNodes ?? []) findAll(c, pred, out)
    return out
  }
  const findButton = (n, label) => findAll(n, (x) => x.tagName === 'BUTTON' && x.textContent.includes(label))[0]
  const findById = (n, id) => findAll(n, (x) => x.id === id)[0]
  const setInputValue = (el, v) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    el.value = v
    if (k && el[k]?.onChange) el[k].onChange({ target: el, currentTarget: el })
  }
  const clickEl = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    if (k && el[k]?.onClick) return el[k].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
    el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
    return undefined
  }
  const submitForm = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    if (k && el[k]?.onSubmit) return el[k].onSubmit({ preventDefault: () => {}, target: el, currentTarget: el })
    el.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
    return undefined
  }

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    MediaRecorder: globalThis.MediaRecorder,
    AudioContext: globalThis.AudioContext,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const { doc, FakeElement } = createDom()
  let rafId = 0
  let fakePerfNow = 1000
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => fakePerfNow
  const rafTimers = new Map()
  const activeTracks = []
  let getUserMediaCount = 0
  const deviceEvents = new EventTarget()
  let failR2Upload = true
  let ticketIsKioskLockedOnCurrent = false
  let submitReturnsLocked409 = false
  const submittedAnswers = []
  let acknowledgeAnswer
  const answerAcknowledged = new Promise(resolve => { acknowledgeAnswer = resolve })

  const fakeWindow = {
    document: doc,
    HTMLElement: FakeElement,
    HTMLInputElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    kioskApi: {
      recoveryArchive: async () => true,
      getRuntimeInfo: async () => ({
        appName: 'Oral Exam Desktop Kiosk',
        appVersion: '0.1.1',
        isPackaged: false,
        isKioskMode: true,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: 'oes-win-1234567890abcdef',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-1234567890abcdef',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: '2026-11-27T08:00:00Z',
        },
      }),
      authorizeExitAfterSubmit: async () => true,
      requestExit: async () => true,
      onSecurityEvent: () => () => {},
    },
  }
  doc.defaultView = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = FakeElement
  globalThis.HTMLTextAreaElement = FakeElement
  globalThis.indexedDB = createFakeIndexedDb()

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      mediaDevices: {
        addEventListener: deviceEvents.addEventListener.bind(deviceEvents),
        removeEventListener: deviceEvents.removeEventListener.bind(deviceEvents),
        getUserMedia: async () => {
          getUserMediaCount += 1
          const track = {
            readyState: 'live',
            stop() { this.readyState = 'ended' },
            onended: null,
          }
          activeTracks.push(track)
          return {
            getTracks: () => [track],
            getAudioTracks: () => [track],
          }
        },
      },
    },
  })

  globalThis.requestAnimationFrame = (cb) => {
    rafId += 1
    const id = rafId
    const timer = setTimeout(() => {
      rafTimers.delete(id)
      fakePerfNow += 100
      cb(fakePerfNow)
    }, 1)
    rafTimers.set(id, timer)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    const timer = rafTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      rafTimers.delete(id)
    }
  }
  globalThis.AudioContext = class FakeAudioContext {
    currentTime = 0
    destination = {}
    resume() { return Promise.resolve() }
    createOscillator() { return { frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() { queueMicrotask(() => this.onended?.()) }, onended: null } }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} } }
    createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(160) } }
    createMediaStreamSource() { return { connect() {} } }
    close() { return Promise.resolve() }
  }
  globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported = (mimeType) => mimeType === 'audio/webm'
    constructor(stream) {
      const liveTrack = stream?.getAudioTracks?.().find((t) => t.readyState === 'live')
      if (!liveTrack) throw new Error('Failed to construct MediaRecorder: dead stream')
      this.state = 'inactive'
      this.ondataavailable = null
      this.onstop = null
      this.onerror = null
    }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['real-webm-audio'], { type: 'audio/webm' }) })
      this.onstop?.()
    }
  }

  const recoveryRequests = []
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 600_000).toISOString()
  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/official-exams/tickets/t-m4/recovery')) {
      const { incident } = JSON.parse(init.body)
      if (incident) recoveryRequests.push(incident)
      return jsonResponse({ ticketId: 't-m4', status: 'IN_PROGRESS', pendingCount: 0, lastSyncAt: nowIso,
        incidents: [] })
    }
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV Test', role: 'student' },
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't-m4',
        shiftId: 's1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: nowIso,
        endTime: endIso,
        shiftStatus: 'in_progress',
        requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
        studentId: 'u1',
        seatNumber: 5,
        status: 'IN_PROGRESS',
        examSetId: 'set1',
        examSetCode: 'DE01',
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        isExamPublished: true,
        isKioskLocked: ticketIsKioskLockedOnCurrent,
        violationCount: ticketIsKioskLockedOnCurrent ? 2 : 0,
        serverNowUtc: nowIso,
        examStartedAt: nowIso,
        questions: [
          {
            questionId: 'q1',
            maxReRecordings,
            orderIndex: 1,
            title: 'DIP',
            content: 'Explain DIP',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
          },
        ],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-m4/check-in')) {
      return jsonResponse({
        id: 't-m4',
        shiftId: 's1',
        studentId: 'u1',
        seatNumber: 5,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: nowIso,
        examSetId: 'set1',
        activeSessionToken: 'kiosk-sess-m4',
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-m4')) {
      return jsonResponse({
        ticketId: 't-m4',
        shiftId: 's1',
        status: 'IN_PROGRESS',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        serverNowUtc: nowIso,
        deviceId: 'oes-win-1234567890abcdef',
        deviceLockedAt: nowIso,
        deviceUnlockCount: 0,
        followUps: [],
      })
    }
    if (urlStr.endsWith('/heartbeat')) {
      return jsonResponse({
        ticketId: 't-m4',
        shiftId: 's1',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: nowIso,
        remainingShiftSeconds: 500,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        notice: null,
      })
    }
    if (urlStr.endsWith('/anti-cheat/log')) {
      return jsonResponse({
        id: 'ac-1',
        clientEventId: 'evt',
        ticketId: 't-m4',
        shiftId: 's1',
        studentId: 'u1',
        eventType: 'DEVICE_DISCONNECTION',
        severity: 'high',
        details: 'mic disconnected',
        violationCount: 1,
        isLocked: false,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        occurredAt: nowIso,
      })
    }
    if (urlStr.endsWith('/speech/stt')) {
      return jsonResponse({
        text: 'initial spoken transcript',
        rawText: 'initial spoken transcript',
        provider: 'whisper',
        timestampsJson: '{"words":[{"word":"initial","start":0,"end":0.4}]}',
        confidenceScore: 0.96,
      })
    }
    if (urlStr.endsWith('/audio-upload-authorizations')) {
      return jsonResponse({
        objectKey: 'official/s1/t-m4/q1_0.webm',
        fileName: '05_SE001_Q1.webm',
        uploadUrl: 'https://r2.example/t-m4/q1',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
      })
    }
    if (urlStr === 'https://r2.example/t-m4/q1') {
      if (failR2Upload) return new Response(null, { status: 503 })
      return new Response(null, { status: 200 })
    }
    if (urlStr.endsWith('/questions/q1/answers')) {
      const parsed = JSON.parse(init.body)
      submittedAnswers.push(parsed)
      await answerAcknowledged
      return jsonResponse({
        submissionId: 'sub-m4-1',
        ticketId: 't-m4',
        examQuestionId: 'q1',
        followUpIndex: 0,
        audioObjectKey: parsed.audioObjectKey,
        audioHashSha256: parsed.audioHashSha256,
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
    }
    if (urlStr.endsWith('/submission')) {
      if (submitReturnsLocked409) {
        return jsonResponse(
          { status: 409, type: 'https://oralexam.fpt.edu.vn/errors/ticket-locked', detail: 'TICKET_LOCKED' },
          409,
        )
      }
      return jsonResponse({
        ticketId: 't-m4',
        status: 'SUBMITTED',
        submittedAt: nowIso,
        submissionCount: 1,
        isKioskLocked: true,
      })
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  const container = doc.createElement('div')
  doc.body.appendChild(container)
  const rootInstance = createRoot(container)

  // Flush React between checks so async persistence and network completions can render.
  async function waitForUi(ready, message) {
    const deadline = Date.now() + 3000
    while (!ready() && Date.now() < deadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert.ok(ready(), message)
  }

  try {
    // Part 1: isKioskLocked: true on IN_PROGRESS ticket routes immediately to BlockedScreen on login
    ticketIsKioskLockedOnCurrent = true
    await act(async () => {
      rootInstance.render(React.createElement(App))
    })
    await act(async () => {
      setInputValue(findById(container, 'username'), 'sv001')
      setInputValue(findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      await submitForm(findAll(container, (n) => n.tagName === 'FORM')[0])
      await new Promise((r) => setTimeout(r, 20))
    })
    assert.match(container.textContent, /Phiên thi đã tạm dừng/)
    assert.match(container.textContent, /Mất tiêu điểm: 2|Vé thi đã bị khóa/)
    await act(async () => {
      clickEl(findButton(container, 'Quay về đăng nhập'))
    })

    // Part 2: Mid-exam mic disconnect -> reconnect recovery + confirm failure preserves review + timestampsJson + 409 TICKET_LOCKED on submit
    ticketIsKioskLockedOnCurrent = false
    await act(async () => {
      setInputValue(findById(container, 'username'), 'sv001')
      setInputValue(findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      await submitForm(findAll(container, (n) => n.tagName === 'FORM')[0])
      await new Promise((r) => setTimeout(r, 20))
    })
    await act(async () => {
      clickEl(findButton(container, 'Kiểm tra'))
    })
    // Render each fake-clock sampling step before inspecting readiness.
    for (let frame = 0; frame < 100 && !findButton(container, 'Kiểm tra lại'); frame++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    }
    assert.ok(findButton(container, 'Kiểm tra lại'), 'Microphone must pass after two seconds of sampled sound')
    await act(async () => {
      clickEl(findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 20))
    })
    // Changing a camera or output device in the lobby does not invalidate the mic test.
    await act(async () => { deviceEvents.dispatchEvent(new Event('devicechange')) })
    const lobbyTrack = activeTracks.at(-1)
    assert.equal(lobbyTrack.readyState, 'live')
    assert.ok(!findButton(container, 'Bắt đầu làm bài').disabled)
    await act(async () => {
      lobbyTrack.readyState = 'ended'
      lobbyTrack.onended?.()
    })
    assert.ok(findButton(container, 'Bắt đầu làm bài').disabled)
    await act(async () => { clickEl(findButton(container, 'Kiểm tra lại mic')) })
    for (let frame = 0; frame < 100 && findButton(container, 'Bắt đầu làm bài').disabled; frame++) {
      await act(async () => { await new Promise(r => setTimeout(r, 5)) })
    }
    assert.ok(!findButton(container, 'Bắt đầu làm bài').disabled)
    await act(async () => {
      clickEl(findButton(container, 'Bắt đầu làm bài'))
      await new Promise((r) => setTimeout(r, 20))
    })

    // Start recording -> unrelated devices must not interrupt the tested microphone.
    await act(async () => {
      clickEl(findButton(container, 'Ghi âm'))
      await new Promise((r) => setTimeout(r, 10))
    })
    const countBeforeDisconnect = getUserMediaCount
    await act(async () => { deviceEvents.dispatchEvent(new Event('devicechange')) })
    assert.equal(activeTracks.at(-1).readyState, 'live')
    assert.ok(!findButton(container, 'Kiểm tra lại mic'))
    await act(async () => {
      const track = activeTracks[activeTracks.length - 1]
      track.readyState = 'ended'
      track.onended?.()
      await new Promise((r) => setTimeout(r, 15))
    })
    assert.match(container.textContent, /Microphone bị ngắt kết nối đột ngột/)
    // With a spare turn, reconnecting still requires an explicit choice.
    await act(async () => {
      const record = findButton(container, 'Ghi âm')
      if (record && !record.disabled) clickEl(record)
      await new Promise((r) => setTimeout(r, 30))
    })
    assert.equal(getUserMediaCount, countBeforeDisconnect)
    assert.equal(submittedAnswers.length, 0)
    assert.equal(recoveryRequests.length, 0)
    assert.ok(!findButton(container, 'Yêu cầu giám thị hỗ trợ'))
    await act(async () => { clickEl(findButton(container, 'Kiểm tra lại mic')) })
    for (let frame = 0; frame < 100 && /Hãy nói rõ trong 2 giây/.test(container.textContent); frame++) {
      await act(async () => { await new Promise(r => setTimeout(r, 5)) })
    }
    assert.equal(getUserMediaCount, countBeforeDisconnect + 1)
    assert.doesNotMatch(container.textContent, /Hãy nói rõ trong 2 giây|Kiểm tra lại mic/)
    assert.equal(submittedAnswers.length, 0)
    assert.equal(recoveryRequests.length, 0)
    if (!maxReRecordings) {
      assert.match(container.textContent, /Hết lượt ghi âm/)
      assert.ok(!findButton(container, 'Dùng lượt tiếp theo'))
      return
    }
    assert.ok(findButton(container, 'Dùng lượt tiếp theo'))
    await act(async () => {
      clickEl(findButton(container, 'Dùng lượt tiếp theo'))
      await new Promise((r) => setTimeout(r, 1_550))
    })
    assert.equal(getUserMediaCount, countBeforeDisconnect + 1)

    // Stop recording -> enters VoiceWithTranscriptEdit review panel
    await act(async () => {
      clickEl(findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Dừng ghi âm')[0])
      await new Promise((r) => setTimeout(r, 20))
    })
    await waitForUi(() => findById(container, 'transcript'), 'Transcript review textarea must appear after recording')

    // Edit transcript slightly and click Confirm while R2 returns 503 -> review panel MUST remain intact!
    await act(async () => {
      setInputValue(findById(container, 'transcript'), 'initial spoken transcript v2')
    })
    await act(async () => {
      clickEl(findButton(container, 'Xác nhận và lưu câu trả lời'))
    })
    await waitForUi(() => container.textContent.includes('Hệ thống đang gặp sự cố'), 'Expected upload failure notice')
    assert.match(container.textContent, /Hệ thống đang gặp sự cố\. Bài làm vẫn được giữ an toàn/)
    assert.doesNotMatch(container.textContent, /HTTP 503|R2|upload/i)
    assert.ok(findById(container, 'transcript'), 'Transcript review textarea must remain preserved after upload error')
    assert.equal(findById(container, 'transcript').value, 'initial spoken transcript v2')

    // Retry confirm with R2 healthy -> succeeds without re-recording and forwards timestampsWhisper!
    failR2Upload = false
    await act(async () => {
      clickEl(findButton(container, 'Xác nhận và lưu câu trả lời'))
    })
    await waitForUi(() => submittedAnswers.length > 0, 'Expected the retried answer request')
    assert.equal(submittedAnswers.length, 1)
    assert.equal(submittedAnswers[0].transcriptWhisper, 'initial spoken transcript v2')
    assert.equal(
      submittedAnswers[0].timestampsWhisper,
      '{"words":[{"word":"initial","start":0,"end":0.4}]}',
    )

    // Seeing the request is too early. Hold its response until the pending state is observed.
    const canSubmit = () => {
      const button = findButton(container, 'Nộp bài và khóa kiosk')
      return Boolean(button && !button.disabled)
    }
    assert.equal(canSubmit(), false)
    await act(async () => { acknowledgeAnswer() })
    await waitForUi(canSubmit, 'Expected submit button after the answer receipt was processed')
    assert.equal(submittedAnswers.length, 1)

    // Submit with 409 TICKET_LOCKED -> transitions immediately to BlockedScreen
    submitReturnsLocked409 = true
    await act(async () => {
      clickEl(findButton(container, 'Nộp bài và khóa kiosk'))
    })
    await waitForUi(() => findButton(container, 'Xác nhận nộp bài'), 'Expected exam submission confirmation')
    await act(async () => {
      clickEl(findButton(container, 'Xác nhận nộp bài'))
    })
    await waitForUi(() => container.textContent.includes('Phiên thi đã tạm dừng'), 'Expected blocked screen on 409')
    assert.match(container.textContent, /Phiên thi đã tạm dừng/)
    assert.match(container.textContent, /TICKET_LOCKED/)
  } finally {
    for (const timer of rafTimers.values()) clearTimeout(timer)
    rafTimers.clear()
    await act(async () => {
      rootInstance.unmount()
    })
    performance.now = origPerfNow
    globalThis.document = originals.document
    globalThis.window = originals.window
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
    globalThis.indexedDB = originals.indexedDB
    globalThis.fetch = originals.fetch
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.AudioContext = originals.AudioContext
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
}

test('M4 Iter2 Stress: Oes.WindowsAgent --watch 2000 --parent-pid exits cleanly with code 0 and empty stderr across staggered parent exits', async () => {
  const exeCandidates = [
    path.join(root, 'native', 'Oes.WindowsAgent', 'bin', 'Release', 'net8.0', 'Oes.WindowsAgent.exe'),
    path.join(root, 'native', 'dist', 'Oes.WindowsAgent', 'Oes.WindowsAgent.exe'),
  ]
  const existingExe = exeCandidates.find((candidate) => existsSync(candidate))
  assert.ok(existingExe, 'Oes.WindowsAgent.exe Release binary must exist during verify')

  const runSingleParentExitProbe = (parentLifetimeMs) =>
    new Promise((resolve, reject) => {
      const parentProc = spawn(
        process.execPath,
        ['-e', `setTimeout(() => process.exit(0), ${parentLifetimeMs})`],
        { stdio: 'ignore', windowsHide: true },
      )
      parentProc.once('error', reject)
      assert.ok(parentProc.pid && parentProc.pid > 0, 'Parent probe PID must be valid')

      const agentProc = spawn(
        existingExe,
        ['--watch', '2000', '--parent-pid', String(parentProc.pid)],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
      )
      let stderr = ''
      agentProc.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      agentProc.once('error', reject)

      const timeout = setTimeout(() => {
        try {
          agentProc.kill()
        } catch {
          // ignore
        }
        reject(new Error(`Oes.WindowsAgent timed out after parent lifetime ${parentLifetimeMs}ms`))
      }, 12_000)

      agentProc.once('exit', (code, signal) => {
        clearTimeout(timeout)
        resolve({ parentLifetimeMs, code, signal, stderr })
      })
    })

  // Stagger parent exits across 10..400ms to cover Probe(), FlushAsync(), and Task.Delay() windows
  const delays = [15, 45, 75, 110, 145, 180, 220, 270, 330, 400]
  const results = []
  for (const batch of [delays.slice(0, 5), delays.slice(5)]) {
    const batchResults = await Promise.all(batch.map((ms) => runSingleParentExitProbe(ms)))
    results.push(...batchResults)
  }

  for (const res of results) {
    assert.equal(
      res.code,
      0,
      `Expected ExitCode 0 for parentLifetimeMs=${res.parentLifetimeMs}, got code=${res.code}, signal=${res.signal}, stderr=${res.stderr}`,
    )
    assert.equal(
      res.stderr.trim(),
      '',
      `Expected empty stderr for parentLifetimeMs=${res.parentLifetimeMs}, got: ${res.stderr}`,
    )
  }
})

test('M4 Iter2: 409 TicketNotInProgress with SUBMITTED + isKioskLocked transitions to SubmittedScreen, deadline submitExam(true) aborts on 409 TICKET_LOCKED, and combined heartbeat notice is not suppressed', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  function createDom() {
    class FakeNode {
      constructor(nodeType, nodeName) {
        this.nodeType = nodeType
        this.nodeName = nodeName
        this.parentNode = null
        this.childNodes = []
        this.ownerDocument = null
        this.listeners = new Map()
      }
      get firstChild() { return this.childNodes[0] ?? null }
      get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
      }
      get previousSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null
      }
      appendChild(c) { return this.insertBefore(c, null) }
      insertBefore(c, ref) {
        if (c.nodeType === 11) {
          for (const item of [...c.childNodes]) this.insertBefore(item, ref)
          return c
        }
        if (c.parentNode) c.parentNode.removeChild(c)
        c.parentNode = this
        c.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument
        if (!ref) this.childNodes.push(c)
        else {
          const idx = this.childNodes.indexOf(ref)
          if (idx >= 0) this.childNodes.splice(idx, 0, c)
          else this.childNodes.push(c)
        }
        return c
      }
      removeChild(c) {
        const idx = this.childNodes.indexOf(c)
        if (idx >= 0) {
          this.childNodes.splice(idx, 1)
          c.parentNode = null
        }
        return c
      }
      addEventListener(t, fn) {
        const set = this.listeners.get(t) ?? new Set()
        set.add(fn)
        this.listeners.set(t, set)
      }
      removeEventListener(t, fn) { this.listeners.get(t)?.delete(fn) }
      dispatchEvent(e) {
        e.target ??= this
        e.preventDefault ??= () => {}
        e.stopPropagation ??= () => {}
        let cur = this
        while (cur) {
          e.currentTarget = cur
          const set = cur.listeners.get(e.type)
          if (set) for (const fn of Array.from(set)) fn(e)
          cur = cur.parentNode
        }
        return true
      }
    }
    class FakeText extends FakeNode {
      constructor(t) { super(3, '#text'); this._t = String(t) }
      get nodeValue() { return this._t }
      set nodeValue(v) { this._t = String(v) }
      get textContent() { return this._t }
      set textContent(v) { this._t = String(v) }
    }
    class FakeComment extends FakeNode {
      constructor(t) { super(8, '#comment'); this._t = String(t) }
      get nodeValue() { return this._t }
      set nodeValue(v) { this._t = String(v) }
    }
    class FakeElement extends FakeNode {
      constructor(tag) {
        super(1, tag.toUpperCase())
        this.tagName = tag.toUpperCase()
        this.attrs = new Map()
        this.style = {}
        this._value = ''
        this.disabled = false
        this.type = ''
        this.id = ''
        this.className = ''
        this.isContentEditable = false
      }
      get value() { return this._value }
      set value(v) { this._value = String(v ?? '') }
      get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join('') }
      set textContent(v) {
        for (const c of [...this.childNodes]) this.removeChild(c)
        if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v)))
      }
      setAttribute(n, v) {
        const s = String(v)
        this.attrs.set(n, s)
        if (n === 'id') this.id = s
        if (n === 'class') this.className = s
        if (n === 'type') this.type = s
        if (n === 'disabled') this.disabled = true
      }
      getAttribute(n) { return this.attrs.get(n) ?? null }
      removeAttribute(n) { this.attrs.delete(n); if (n === 'disabled') this.disabled = false }
      hasAttribute(n) { return this.attrs.has(n) }
      focus() {}
      blur() {}
    }
    installFocusDom(FakeElement)
    const doc = new FakeNode(9, '#document')
    doc.visibilityState = 'visible'
    doc.activeElement = null
    doc.createElement = (tag) => { const el = new FakeElement(tag); el.ownerDocument = doc; return el }
    doc.createElementNS = (_ns, tag) => doc.createElement(tag)
    doc.createTextNode = (t) => { const n = new FakeText(t); n.ownerDocument = doc; return n }
    doc.createComment = (t) => { const n = new FakeComment(t); n.ownerDocument = doc; return n }
    doc.createDocumentFragment = () => { const f = new FakeNode(11, '#document-fragment'); f.ownerDocument = doc; return f }
    doc.documentElement = doc.createElement('html')
    doc.head = doc.createElement('head')
    doc.body = doc.createElement('body')
    doc.appendChild(doc.documentElement)
    doc.documentElement.appendChild(doc.head)
    doc.documentElement.appendChild(doc.body)
    return { doc, FakeElement }
  }

  const findAll = (n, pred, out = []) => {
    if (pred(n)) out.push(n)
    for (const c of n.childNodes ?? []) findAll(c, pred, out)
    return out
  }
  const findButton = (n, label) => findAll(n, (x) => x.tagName === 'BUTTON' && x.textContent.includes(label))[0]
  const findById = (n, id) => findAll(n, (x) => x.id === id)[0]
  const setInputValue = (el, v) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    el.value = v
    if (k && el[k]?.onChange) el[k].onChange({ target: el, currentTarget: el })
  }
  const clickEl = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    if (k && el[k]?.onClick) return el[k].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
    el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
    return undefined
  }
  const submitForm = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
    if (k && el[k]?.onSubmit) return el[k].onSubmit({ preventDefault: () => {}, target: el, currentTarget: el })
    el.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
    return undefined
  }

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    MediaRecorder: globalThis.MediaRecorder,
    AudioContext: globalThis.AudioContext,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const runAppScenario = async ({ scenario }) => {
    const { doc, FakeElement } = createDom()
    let rafId = 0
    let fakePerfNow = 1000
    const origPerfNow = performance.now.bind(performance)
    performance.now = () => fakePerfNow
    const rafTimers = new Map()
    let answerCalls = 0
    let submitExamCalls = 0
    let exitTimer
    let exits = 0
    let heartbeatCount = 0
    let heartbeatIntervalCb = null
    let submittedAudioHash
    let ticketStateSubmitted = false

    const fakeWindow = {
      document: doc,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeElement,
      HTMLTextAreaElement: FakeElement,
      HTMLIFrameElement: class FakeHTMLIFrameElement {},
      setInterval: (fn, ms, ...args) => {
        if (ms === 20_000) heartbeatIntervalCb = fn
        return globalThis.setInterval(fn, ms, ...args)
      },
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: (fn, ms, ...args) => {
        if (scenario.startsWith('c1-') && navigator.onLine === false && ms > 10000 && ms <= 15000) {
          exitTimer = fn
          return 0
        }
        return globalThis.setTimeout(fn, ms, ...args)
      },
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: () => {},
      removeEventListener: () => {},
      kioskApi: {
        recoveryArchive: async () => true,
        getRuntimeInfo: async () => ({
          appName: 'Oral Exam Desktop Kiosk',
          appVersion: '0.1.1',
          isPackaged: false,
          isKioskMode: true,
          altTabTestMode: false,
          platform: 'win32',
          apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
          deviceId: 'oes-win-1234567890abcdef',
          kioskVersion: 'desktop-kiosk-0.1.1',
          displayCount: 1,
          isFullscreen: true,
          windowsAgentAvailable: true,
        }),
        getSecuritySnapshot: async () => ({
          deviceId: 'oes-win-1234567890abcdef',
          displayCount: 1,
          isFullscreen: true,
          windowsAgent: {
            deviceFingerprint: 'oes-win-1234567890abcdef',
            displayCount: 1,
            vmDetected: false,
            vmIndicators: [],
            remoteControlDetected: false,
            remoteControlProcesses: [],
            disallowedProcesses: [],
            keyboardLockdownRequested: true,
            keyboardLockdownActive: true,
            probedAtUtc: '2026-11-27T08:00:00Z',
          },
        }),
        authorizeExitAfterSubmit: async () => true,
        requestExit: async () => { exits++; return true },
        onSecurityEvent: () => () => {},
      },
    }
    doc.defaultView = fakeWindow
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    globalThis.document = doc
    globalThis.window = fakeWindow
    globalThis.HTMLInputElement = FakeElement
    globalThis.HTMLTextAreaElement = FakeElement
    globalThis.indexedDB = createFakeIndexedDb()

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: async () => {
            const track = { readyState: 'live', stop() { this.readyState = 'ended' }, onended: null }
            return { getTracks: () => [track], getAudioTracks: () => [track] }
          },
        },
      },
    })
    globalThis.requestAnimationFrame = (cb) => {
      rafId += 1
      const id = rafId
      const timer = setTimeout(() => {
        rafTimers.delete(id)
        fakePerfNow += 100
        cb(fakePerfNow)
      }, 1)
      rafTimers.set(id, timer)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => {
      const timer = rafTimers.get(id)
      if (timer) {
        clearTimeout(timer)
        rafTimers.delete(id)
      }
    }
    globalThis.AudioContext = class FakeAudioContext {
      currentTime = 0
      destination = {}
      resume() { return Promise.resolve() }
      createOscillator() { return { frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() { queueMicrotask(() => this.onended?.()) }, onended: null } }
      createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} } }
      createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(160) } }
      createMediaStreamSource() { return { connect() {} } }
      close() { return Promise.resolve() }
    }
    globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported = (mimeType) => mimeType === 'audio/webm'
      constructor() {
        this.state = 'inactive'
        this.ondataavailable = null
        this.onstop = null
        this.onerror = null
      }
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['real-webm-audio'], { type: 'audio/webm' }) })
        this.onstop?.()
      }
    }

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const endIso = new Date(nowMs + (scenario.startsWith('deadline-') ? 3500 : 600_000)).toISOString()

    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-1',
          refreshToken: 'ref-1',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV Test', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse({
          id: 't-iter2',
          shiftId: 's1',
          shiftName: 'Ca 1',
          roomLab: 'P201',
          startTime: nowIso,
          endTime: endIso,
          shiftStatus: 'in_progress',
          requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
          studentId: 'u1',
          seatNumber: 5,
          status: 'IN_PROGRESS',
          examSetId: 'set1',
          examSetCode: 'DE01',
          examInputMode: 'VoiceOnly',
          transcriptBufferSeconds: 60,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
          isExamPublished: true,
          isKioskLocked: false,
          serverNowUtc: nowIso,
          examStartedAt: nowIso,
          questions: [
            {
              questionId: 'q1',
              orderIndex: 1,
              title: 'DIP',
              content: 'Explain DIP',
              bloomLevel: 'Understand',
              difficulty: 'medium',
              imageUrl: null,
              imageDescription: null,
            },
          ],
        })
      }
      if (urlStr.endsWith('/tickets/t-iter2/recovery')) return jsonResponse({ ticketId: 't-iter2', incidents: [], pendingCount: 0 })
    if (urlStr.endsWith('/tickets/t-iter2/submission') && init.method === 'GET') {
      const answers = submittedAudioHash ? [{questionId:'q1',submissionId:'sub-iter2',sha256:submittedAudioHash,answerKind:'AUDIO'}] : []
      return jsonResponse({ ticketId: 't-iter2', status: 'SUBMITTED', submittedAt: new Date().toISOString(),
        examConfigVersion: 'a'.repeat(32) + '.1', totalSubmissions: answers.length, pendingSubmissions: 0, gradedSubmissions: 0, failedSubmissions: 0,
        requiredAnswers: answers.map(a => ({ ...a, state: 'RECEIVED', followUpIndex: 0 })) })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-iter2/check-in')) {
        return jsonResponse({
          id: 't-iter2',
          shiftId: 's1',
          studentId: 'u1',
          seatNumber: 5,
          ipAddress: '127.0.0.1',
          status: 'IN_PROGRESS',
          checkedInAt: nowIso,
          examSetId: 'set1',
          activeSessionToken: 'kiosk-sess-iter2',
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-iter2')) {
        return jsonResponse({
          ticketId: 't-iter2',
          shiftId: 's1',
          status: ticketStateSubmitted ? 'SUBMITTED' : 'IN_PROGRESS',
          isExamPublished: true,
          isKioskLocked: ticketStateSubmitted,
          violationCount: 0,
          maxViolations: 3,
          lockThreshold: 4,
          remainingStrikes: 4,
          serverNowUtc: nowIso,
          deviceId: 'oes-win-1234567890abcdef',
          deviceLockedAt: nowIso,
          deviceUnlockCount: 0,
          followUps: [],
        })
      }
      if (urlStr.endsWith('/heartbeat')) {
        heartbeatCount += 1
        let notice = null
        if (scenario === 'heartbeat-notice') {
          if (heartbeatCount === 2) {
            notice =
              'Tín hiệu micro quá nhỏ hoặc đang bị tắt tiếng (MICROPHONE_LOW_SIGNAL). Vui lòng kiểm tra lại thiết bị thu âm.'
          } else if (heartbeatCount === 4) {
            notice =
              'Ứng dụng Kiosk không ở chế độ toàn màn hình (FULLSCREEN_EXIT). Tín hiệu micro quá nhỏ hoặc đang bị tắt tiếng (MICROPHONE_LOW_SIGNAL). Vui lòng kiểm tra lại thiết bị thu âm.'
          }
        }
        return jsonResponse({
          ticketId: 't-iter2',
          shiftId: 's1',
          ticketStatus: 'IN_PROGRESS',
          shiftStatus: 'in_progress',
          serverUtcNow: new Date().toISOString(),
          remainingShiftSeconds: 500,
          isLocked: false,
          deviceUnlockRequired: false,
          shouldTerminateExam: false,
          notice,
        })
      }
      if (urlStr.endsWith('/audio-upload-authorizations')) {
        return jsonResponse({
          objectKey: 'official/s1/t-iter2/q1_0.webm',
          fileName: '05_SE001_Q1.webm',
          uploadUrl: 'https://r2.example/t-iter2/q1',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
        })
      }
      if (urlStr === 'https://r2.example/t-iter2/q1') {
        return new Response(null, { status: 200 })
      }
      if (urlStr.endsWith('/questions/q1/answers')) {
        answerCalls += 1
        if (scenario === 'answer-409-submitted') {
          ticketStateSubmitted = true
          return jsonResponse(
            {
              status: 409,
              errorCode: 'TICKET_NOT_IN_PROGRESS',
              detail: 'Vé thi không ở trạng thái đang thi.',
            },
            409,
          )
        }
        if (scenario === 'deadline-locked') {
          submittedAudioHash = JSON.parse(init.body).audioHashSha256
          return jsonResponse(
            {
              status: 409,
              type: 'https://oralexam.fpt.edu.vn/errors/ticket-locked',
              detail: 'TICKET_LOCKED',
            },
            409,
          )
        }
        submittedAudioHash = JSON.parse(init.body).audioHashSha256
        return jsonResponse({
          submissionId: 'sub-iter2',
          ticketId: 't-iter2',
          examQuestionId: 'q1',
          followUpIndex: 0,
          audioObjectKey: 'official/s1/t-iter2/q1_0.webm',
          audioHashSha256: JSON.parse(init.body).audioHashSha256,
          status: 'RECORDED',
          canRequestFollowUp: false,
        })
      }
      if (urlStr.endsWith('/submission')) {
        submitExamCalls += 1
        if (scenario === 'deadline-unfinished') {
          return jsonResponse({ status: 409, type: 'https://oralexam.fpt.edu.vn/errors/ticket-locked', detail: 'TICKET_LOCKED' }, 409)
        }
        if (scenario === 'submit-409-submitted') {
          ticketStateSubmitted = true
          return jsonResponse(
            {
              status: 409,
              errorCode: 'TICKET_NOT_IN_PROGRESS',
              detail: 'Vé thi không ở trạng thái đang thi.',
            },
            409,
          )
        }
        return jsonResponse({
          ticketId: 't-iter2',
          status: 'SUBMITTED',
          submittedAt: nowIso,
          submissionCount: 1,
          isKioskLocked: true,
        })
      }
      throw new Error(`Unexpected URL: ${urlStr}`)
    }

    const container = doc.createElement('div')
    doc.body.appendChild(container)
    const rootInstance = createRoot(container)

    try {
      await act(async () => {
        rootInstance.render(React.createElement(App))
      })
      await act(async () => {
        setInputValue(findById(container, 'username'), 'sv001')
        setInputValue(findById(container, 'password'), 'Password123!')
      })
      await act(async () => {
        await submitForm(findAll(container, (n) => n.tagName === 'FORM')[0])
        await new Promise((r) => setTimeout(r, 20))
      })
      await act(async () => {
        clickEl(findButton(container, 'Kiểm tra'))
      })
      // Render each fake-clock sampling step before inspecting readiness.
      for (let frame = 0; frame < 100 && !findButton(container, 'Kiểm tra lại'); frame++) {
        await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
      }
      assert.ok(findButton(container, 'Kiểm tra lại'), 'Microphone must pass after two seconds of sampled sound')
      await act(async () => {
        clickEl(findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
        await new Promise((r) => setTimeout(r, 20))
      })
      await act(async () => {
        clickEl(findButton(container, 'Bắt đầu làm bài'))
        await new Promise((r) => setTimeout(r, 20))
      })

      // The check-in response may arrive before the recording screen mounts.
      for (let attempt = 0; attempt < 100 && !findButton(container, 'Ghi âm'); attempt++) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
      }
      assert.ok(findButton(container, 'Ghi âm'), scenario + ': ' + container.textContent)
      if (scenario === 'answer-409-submitted') {
        await act(async () => {
          clickEl(findButton(container, 'Ghi âm'))
          await new Promise((r) => setTimeout(r, 2_000))
        })
        await act(async () => {
          clickEl(findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Dừng ghi âm')[0])
          for (let i = 0; i < 40; i += 1) {
            await new Promise((r) => setTimeout(r, 25))
            if (container.textContent.includes('Bài làm đã được lưu an toàn')) break
          }
        })
        assert.match(container.textContent, /Vui lòng báo Giám thị để được hỗ trợ/)
        assert.doesNotMatch(container.textContent, /Còn dữ liệu chưa đối soát/)
        assert.doesNotMatch(container.textContent, /Bài làm đã được lưu an toàn/)
        assert.equal((await loadTicketTurnDrafts('t-iter2')).length, 1)
      } else if (scenario === 'submit-409-submitted' || scenario.startsWith('c1-')) {
        await act(async () => {
          clickEl(findButton(container, 'Ghi âm'))
          await new Promise((r) => setTimeout(r, 2_000))
        })
        await act(async () => {
          clickEl(findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Dừng ghi âm')[0])
          for (let i = 0; i < 40; i += 1) {
            await new Promise((r) => setTimeout(r, 25))
            if (container.textContent.includes('Đã hoàn thành toàn bộ câu hỏi')) break
          }
        })
        await act(async () => {
          clickEl(findButton(container, 'Nộp bài và khóa kiosk'))
          await new Promise((r) => setTimeout(r, 10))
        })
        await act(async () => {
          if (scenario.startsWith('c1-')) navigator.onLine = false
          clickEl(findButton(container, 'Xác nhận nộp bài'))
          for (let i = 0; i < 40; i += 1) {
            await new Promise((r) => setTimeout(r, 25))
            if (container.textContent.includes('Bài làm đã được lưu an toàn')) break
          }
        })
        if (scenario.startsWith('c1-')) {
          assert.equal(submitExamCalls, 0)
          assert.doesNotMatch(container.textContent, /Đóng ứng dụng|Bài làm đã được lưu an toàn/)
          assert.equal(typeof exitTimer, 'function', container.textContent)
          await act(async () => { exitTimer(); await new Promise(r => setTimeout(r, 100)) })
          assert.match(container.textContent, /đăng nhập lại trên máy này/)
          assert.doesNotMatch(container.textContent, /Bài làm đã được lưu an toàn/)
          if (scenario === 'c1-retry') {
            navigator.onLine = true
            await act(async () => { clickEl(findButton(container, 'Thử lại')); await new Promise(r => setTimeout(r, 500)) })
            assert.match(container.textContent, /Bài làm đã được lưu an toàn/)
            assert.equal(submitExamCalls, 1)
            assert.equal(answerCalls, 1)
            assert.equal(exits, 0)
            return
          }
          await act(async () => { clickEl(findButton(container, 'Đóng ứng dụng')); await new Promise(r => setTimeout(r, 100)) })
          assert.equal(exits, 1)
          assert.equal(submitExamCalls, 0)
        } else {
          assert.match(container.textContent, /Bài làm đã được lưu an toàn/)
          assert.doesNotMatch(container.textContent, /Phiên thi đã tạm dừng/)
        }
      } else if (scenario.startsWith('deadline-')) {
        const previousHash = createHash('sha256').update('completed').digest('hex')
        if (scenario === 'deadline-locked') {
          // A completed local take is awaiting selection while the next capture runs out of time.
          await saveTurnDraft({ audio: new Blob(['completed']), metadata: {
            draftKey: buildTurnDraftKey('t-iter2', 'q1', 0), ticketId: 't-iter2', studentId: 'u1', shiftId: 's1',
            questionId: 'q1', questionItemId: null, followUpIndex: 0, parentSubmissionId: null,
            stage: 'RECORDED', reviewCount: 1, createdAt: nowIso, sha256: previousHash,
          } }, true, () => nowMs)
        }
        await act(async () => {
          clickEl(findButton(container, 'Ghi âm'))
          await new Promise((r) => setTimeout(r, 10))
        })
        // Wait for deadline auto-submit to fire while recording === true
        await act(async () => {
          for (let i = 0; i < 175; i += 1) {
            await new Promise((r) => setTimeout(r, 40))
            if (container.textContent.includes('Phiên thi đã tạm dừng')) break
          }
        })
        assert.match(container.textContent, /Phiên thi đã tạm dừng/)
        if (scenario === 'deadline-locked') {
          assert.equal(submittedAudioHash, previousHash)
          assert.equal(answerCalls, 1, 'only the earlier complete recording may be sent')
          assert.equal(submitExamCalls, 0, 'submitExam(true) must not call /submission after lock')
          assert.equal((await invalidExpiredTakes('t-iter2')).length, 0)
        } else {
          assert.equal(answerCalls, 0, 'never submit a first recording still running at expiry')
          assert.equal((await invalidExpiredTakes('t-iter2'))[0].kind, 'NO_VALID_RECORDING')
          assert.equal(submitExamCalls, 1)
        }
      } else if (scenario === 'heartbeat-notice') {
        assert.equal(typeof heartbeatIntervalCb, 'function', 'Heartbeat interval callback must be registered')
        // Pulse 2: pure MICROPHONE_LOW_SIGNAL on 1st heartbeat -> debounced (suppressed)
        await act(async () => {
          heartbeatIntervalCb()
          for (let i = 0; i < 20; i += 1) {
            await new Promise((r) => setTimeout(r, 15))
            if (heartbeatCount >= 2) break
          }
        })
        assert.doesNotMatch(container.textContent, /MICROPHONE_LOW_SIGNAL/)

        // Pulse 3: clean heartbeat resets low-mic streak
        await act(async () => {
          heartbeatIntervalCb()
          for (let i = 0; i < 20; i += 1) {
            await new Promise((r) => setTimeout(r, 15))
            if (heartbeatCount >= 3) break
          }
        })

        // Pulse 4: combined fullscreen + low mic -> surfaces the actionable fullscreen warning without internal codes
        await act(async () => {
          heartbeatIntervalCb()
          for (let i = 0; i < 20; i += 1) {
            await new Promise((r) => setTimeout(r, 15))
            if (container.textContent.includes('không ở chế độ toàn màn hình')) break
          }
        })
        assert.match(container.textContent, /không ở chế độ toàn màn hình/)
        assert.doesNotMatch(container.textContent, /FULLSCREEN_EXIT/)
        assert.doesNotMatch(container.textContent, /MICROPHONE_LOW_SIGNAL/)
      }
    } finally {
      for (const timer of rafTimers.values()) clearTimeout(timer)
      rafTimers.clear()
      await act(async () => {
        rootInstance.unmount()
      })
      performance.now = origPerfNow
      globalThis.document = originals.document
      globalThis.window = originals.window
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
      globalThis.indexedDB = originals.indexedDB
      globalThis.fetch = originals.fetch
      globalThis.MediaRecorder = originals.MediaRecorder
      globalThis.AudioContext = originals.AudioContext
      globalThis.requestAnimationFrame = originals.requestAnimationFrame
      globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
      globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
      delete globalThis.HTMLInputElement
      delete globalThis.HTMLTextAreaElement
    }
  }

  await runAppScenario({ scenario: 'answer-409-submitted' })
  await runAppScenario({ scenario: 'submit-409-submitted' })
  await runAppScenario({ scenario: 'deadline-locked' })
  await runAppScenario({ scenario: 'deadline-unfinished' })
  await runAppScenario({ scenario: 'heartbeat-notice' })
  await runAppScenario({ scenario: 'c1-offline' })
  await runAppScenario({ scenario: 'c1-retry' })
})

test('M4 Anti-Cheat Audit: formatRoomLab avoids duplicate Phòng prefix, LobbyScreen stops on terminated shifts, and ExamScreen prevents question selection', () => {
  const lobbyDuplicateRoomHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({ roomLab: 'Phòng 101', shiftStatus: 'cancelled', isExamPublished: false }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => undefined,
      onResumeSubmit: async () => undefined,
      onRefreshTicket: async () => undefined,
    }),
  )
  assert.doesNotMatch(lobbyDuplicateRoomHtml, /Phòng Phòng 101/)
  assert.match(lobbyDuplicateRoomHtml, /Phòng 101/)
  assert.match(lobbyDuplicateRoomHtml, /Ca thi đã bị hủy/)
  assert.doesNotMatch(lobbyDuplicateRoomHtml, /Làm mới trạng thái đề/)

  const lobbyCodeRoomHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({ roomLab: 'LAB-301', shiftStatus: 'scheduled', isExamPublished: false }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => undefined,
      onResumeSubmit: async () => undefined,
      onRefreshTicket: async () => undefined,
    }),
  )
  assert.match(lobbyCodeRoomHtml, /Phòng LAB-301/)

  const examHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, {
      ticket: makeTicket({ roomLab: 'Phòng 101' }),
      apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
      question: makeTicket().questions[0],
      questionIndex: 0,
      completedMainCount: 0,
      activeFollowUp: null,
      generatingFollowUp: false,
      initialTranscript: '',
      transcript: '',
      recording: false,
      recordingElapsedSeconds: 0,
      transcribing: false,
      busy: false,
      blurCount: 1,
      remainingSeconds: 1200,
      transcriptReviewPending: false,
      transcriptBufferRemaining: 0,
      onToggleRecording: () => undefined,
      onTranscript: () => undefined,
      onRestoreOriginalTranscript: () => undefined,
      onComplete: async () => undefined,
      onSubmit: async () => undefined,
    }),
  )
  assert.doesNotMatch(examHtml, /Phòng Phòng 101/)
  assert.match(examHtml, /Thông tin sinh viên/)
  assert.match(examHtml, /Ca thi<\/dt><dd>Ca 1/)
  assert.match(examHtml, /Phòng<\/dt><dd>Phòng 101/)
  assert.doesNotMatch(examHtml, /Số ghế/)
  assert.doesNotMatch(examHtml, /Phần hiện tại|Câu đang làm/)
  assert.match(examHtml, /Thời gian toàn bài/)
  assert.doesNotMatch(examHtml, /Mất tiêu điểm: 1\/3/)

  const cssSource = read('src/styles/app.css')
  assert.match(cssSource, /\.practice-question-section\s*\{[^}]*user-select:\s*none/s)
})

test('M4 Anti-Cheat Audit: useAntiCheatMonitor blocks contextmenu/copy/cut/paste/Cmd+C, separates Main vs Renderer debounce, fires onAgentDisconnect once, and cancels late snapshot on unmount', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const { useAntiCheatMonitor } = require('../node_modules/.tmp/test-dist/hooks/useAntiCheatMonitor.js')

  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const docListeners = new Map()
  const winListeners = new Map()
  const addTo = (map, type, fn) => {
    const set = map.get(type) ?? new Set()
    set.add(fn)
    map.set(type, set)
  }
  const removeFrom = (map, type, fn) => {
    map.get(type)?.delete(fn)
  }

  let pollCb = null
  let mainSecurityListener = null
  let snapshotDisplayCount = 2
  let windowsAgentPresent = true
  let backgroundRemoteProcesses = []
  let remoteControlProcesses = []
  let keyboardLockdownActive = true
  const criticalEnvironmentSignals = []
  let deferNextSnapshotResolve = null
  const fakeDoc = {
    visibilityState: 'visible',
    activeElement: null,
    addEventListener: (type, fn) => addTo(docListeners, type, fn),
    removeEventListener: (type, fn) => removeFrom(docListeners, type, fn),
    createElement: (tag) => ({
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: {},
      childNodes: [],
      appendChild(c) {
        this.childNodes.push(c)
        return c
      },
      removeChild(c) {
        const i = this.childNodes.indexOf(c)
        if (i >= 0) this.childNodes.splice(i, 1)
        return c
      },
      setAttribute() {},
      removeAttribute() {},
    }),
  }
  const fakeWin = {
    document: fakeDoc,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: (type, fn) => addTo(winListeners, type, fn),
    removeEventListener: (type, fn) => removeFrom(winListeners, type, fn),
    setInterval: (cb) => {
      pollCb = cb
      return 999
    },
    clearInterval: () => {},
    kioskApi: {
      recoveryArchive: async () => true,
      onSecurityEvent: (cb) => {
        mainSecurityListener = cb
        return () => {
          mainSecurityListener = null
        }
      },
      getSecuritySnapshot: () => {
        if (deferNextSnapshotResolve) {
          return new Promise((resolve) => {
            deferNextSnapshotResolve(resolve)
          })
        }
        return Promise.resolve({
          deviceId: 'oes-win-1234567890abcdef',
          displayCount: snapshotDisplayCount,
          isFullscreen: true,
          windowsAgent: windowsAgentPresent
            ? {
                deviceFingerprint: 'oes-win-1234567890abcdef',
                displayCount: snapshotDisplayCount,
                vmDetected: false,
                vmIndicators: [],
                remoteControlDetected: remoteControlProcesses.length > 0,
                remoteControlProcesses,
                backgroundRemoteProcesses,
                disallowedProcesses: [],
                keyboardLockdownRequested: true,
                keyboardLockdownActive,
                probedAtUtc: new Date().toISOString(),
              }
            : null,
        })
      },
    },
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = fakeDoc
  globalThis.window = fakeWin

  const blurs = []
  const securityEvents = []
  const agentDisconnects = []

  function Harness({ allowMultipleDisplays = false, enableFocusMonitoring = true, enableKeyboardLockdown = true, enforceEnvironment = true }) {
    useAntiCheatMonitor({
      active: true,
      altTabTestMode: false,
      platform: 'win32',
      allowMultipleDisplays,
      enableFocusMonitoring,
      enableKeyboardLockdown,
      enforceEnvironment,
      onWindowBlur: async (eventType) => {
        blurs.push(eventType)
      },
      onSecurityEvent: async (eventType, details, severity) => {
        securityEvents.push({ eventType, details, severity })
      },
      onAgentDisconnect: (msg) => {
        agentDisconnects.push(msg)
      },
      onCriticalEnvironmentViolation: (msg) => criticalEnvironmentSignals.push(msg),
    })
    return null
  }

  const container = {
    nodeType: 1,
    tagName: 'DIV',
    ownerDocument: fakeDoc,
    childNodes: [],
    addEventListener() {},
    removeEventListener() {},
    appendChild(c) {
      this.childNodes.push(c)
      return c
    },
    insertBefore(c) {
      this.childNodes.push(c)
      return c
    },
    removeChild(c) {
      const i = this.childNodes.indexOf(c)
      if (i >= 0) this.childNodes.splice(i, 1)
      return c
    },
  }
  const rootInstance = createRoot(container)

  try {
    await act(async () => {
      rootInstance.render(React.createElement(Harness))
      await new Promise((r) => setTimeout(r, 10))
    })

    // Initial scan reported MULTI_MONITOR once
    assert.equal(securityEvents.filter((e) => e.eventType === 'MULTI_MONITOR').length, 1)

    backgroundRemoteProcesses = ['UltraViewer_Service']
    await act(async () => { pollCb(); await new Promise((r) => setTimeout(r, 10)) })
    assert.equal(securityEvents.filter((e) => e.eventType === 'REMOTE_TOOL_BACKGROUND').length, 1)
    assert.equal(securityEvents.find((e) => e.eventType === 'REMOTE_TOOL_BACKGROUND').severity, 'LOW')
    assert.equal(criticalEnvironmentSignals.length, 0, 'background service must never trigger local block')
    await act(async () => { pollCb(); await new Promise((r) => setTimeout(r, 10)) })
    assert.equal(securityEvents.filter((e) => e.eventType === 'REMOTE_TOOL_BACKGROUND').length, 1, 'continuous presence must not flood reports')
    remoteControlProcesses = ['UltraViewer_Desktop']
    await act(async () => { pollCb(); await new Promise((r) => setTimeout(r, 10)) })
    assert.equal(criticalEnvironmentSignals.length, 1, 'visible remote tool retains strict policy')
    assert.equal(securityEvents.find((e) => e.eventType === 'REMOTE_CONTROL').severity, 'CRITICAL')
    backgroundRemoteProcesses = []
    remoteControlProcesses = []

    // Right-click, copy, cut, paste, Cmd+C are all prevented and emit on independent debounce keys
    let contextPrevented = false
    for (const fn of docListeners.get('contextmenu') ?? []) {
      fn({ preventDefault: () => { contextPrevented = true } })
    }
    assert.equal(contextPrevented, true)

    let copyPrevented = false
    let cutPrevented = false
    let pastePrevented = false
    for (const fn of docListeners.get('copy') ?? []) {
      fn({ preventDefault: () => { copyPrevented = true } })
    }
    for (const fn of docListeners.get('cut') ?? []) {
      fn({ preventDefault: () => { cutPrevented = true } })
    }
    for (const fn of docListeners.get('paste') ?? []) {
      fn({ preventDefault: () => { pastePrevented = true } })
    }
    assert.equal(copyPrevented, true)
    assert.equal(cutPrevented, true)
    assert.equal(pastePrevented, true)

    let cmdCPrevented = false
    for (const fn of winListeners.get('keydown') ?? []) {
      fn({ key: 'c', repeat: false, ctrlKey: false, altKey: false, metaKey: true, preventDefault: () => { cmdCPrevented = true } })
    }
    assert.equal(cmdCPrevented, true)
    assert.ok(securityEvents.some((e) => e.details.includes('Cmd+C')))

    // Repeat Escape keydown is prevented but NOT logged
    let escapePrevented = false
    for (const fn of winListeners.get('keydown') ?? []) {
      fn({ key: 'Escape', repeat: true, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => { escapePrevented = true } })
    }
    assert.equal(escapePrevented, true)

    // Renderer TAB_SWITCH shortcut does NOT swallow Electron Main TAB_SWITCH event
    for (const fn of winListeners.get('keydown') ?? []) {
      fn({ key: 'Escape', repeat: false, ctrlKey: false, altKey: false, metaKey: false, preventDefault: () => {} })
    }
    mainSecurityListener?.({
      eventType: 'TAB_SWITCH',
      details: 'Electron chặn tổ hợp phím: F5',
      timestampUtc: new Date().toISOString(),
    })
    assert.equal(securityEvents.filter((e) => e.eventType === 'TAB_SWITCH').length, 2)

    // Immediate blur still fires independently of DISALLOWED_PROCESS debounce
    for (const fn of winListeners.get('blur') ?? []) fn()
    assert.deepEqual(blurs, ['WINDOW_BLUR'])

    // Native monitor clears then re-detects MULTI_MONITOR -> reports a 2nd time
    snapshotDisplayCount = 1
    await act(async () => {
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(securityEvents.filter((e) => e.eventType === 'MULTI_MONITOR').length, 1)

    snapshotDisplayCount = 2
    await act(async () => {
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(securityEvents.filter((e) => e.eventType === 'MULTI_MONITOR').length, 2)

    // Policy changes cover both sources; allowed events must not poison debounce state.
    await act(async () => {
      rootInstance.render(React.createElement(Harness, { allowMultipleDisplays: true }))
    })
    const displayEvent = { eventType: 'MULTI_MONITOR', details: 'D01 Main display change', timestampUtc: new Date().toISOString() }
    mainSecurityListener(displayEvent)
    assert.equal(securityEvents.filter((e) => e.eventType === 'MULTI_MONITOR').length, 2)
    mainSecurityListener({ ...displayEvent, eventType: 'DISALLOWED_PROCESS', details: 'D01 unrelated process' })
    assert.equal(securityEvents.filter((e) => e.details === 'D01 unrelated process').length, 1)
    await act(async () => {
      rootInstance.render(React.createElement(Harness, { allowMultipleDisplays: false }))
    })
    mainSecurityListener(displayEvent)
    assert.equal(securityEvents.filter((e) => e.eventType === 'MULTI_MONITOR').length, 4)

    // Disabling focus monitoring suppresses DOM and Main focus events, independently of keyboard policy.
    await act(async () => {
      rootInstance.render(React.createElement(Harness, { enableFocusMonitoring: false }))
    })
    const beforeBlur = blurs.length
    const beforeEvents = securityEvents.length
    for (let i = 0; i < 3; i++) {
      for (const fn of winListeners.get('blur') ?? []) fn()
      fakeDoc.visibilityState = 'hidden'
      for (const fn of docListeners.get('visibilitychange') ?? []) fn()
      fakeDoc.visibilityState = 'visible'
      mainSecurityListener({ eventType: 'WINDOW_BLUR', details: 'demo focus loss' })
      mainSecurityListener({ eventType: 'FULLSCREEN_EXIT', details: 'demo fullscreen exit' })
    }
    assert.equal(blurs.length, beforeBlur)
    assert.equal(securityEvents.length, beforeEvents)
    await act(async () => {
      rootInstance.render(React.createElement(Harness))
    })
    for (const fn of winListeners.get('blur') ?? []) fn()
    assert.equal(blurs.length, beforeBlur + 1, 'strict policy must resume focus monitoring')

    // Hook loss after entering the exam fails closed once, while demo policy permits it.
    keyboardLockdownActive = false
    await act(async () => {
      rootInstance.render(React.createElement(Harness, { enableKeyboardLockdown: false }))
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(agentDisconnects.length, 0, 'demo policy must permit disabled keyboard lockdown')
    await act(async () => {
      rootInstance.render(React.createElement(Harness, { enforceEnvironment: false }))
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(agentDisconnects.length, 0, 'lobby reports must not terminate an exam that has not started')
    await act(async () => {
      rootInstance.render(React.createElement(Harness))
      await new Promise((r) => setTimeout(r, 10))
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(agentDisconnects.length, 1)
    assert.match(agentDisconnects[0], /khóa bàn phím/)
    assert.equal(securityEvents.filter((e) => e.details.includes('khóa bàn phím')).length, 2,
      'exam entry must re-evaluate a hook failure already reported in the lobby')
    keyboardLockdownActive = true
    await act(async () => { pollCb(); await new Promise((r) => setTimeout(r, 10)) })

    // Missing WindowsAgent fires onAgentDisconnect ONCE across repeated scans (no spam)
    windowsAgentPresent = false
    await act(async () => {
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
    })
    assert.equal(agentDisconnects.length, 2)

    // Late snapshot resolving AFTER unmount must NOT trigger onAgentDisconnect or onSecurityEvent
    windowsAgentPresent = true
    await act(async () => {
      pollCb()
      await new Promise((r) => setTimeout(r, 10))
    })
    let resolveLateSnapshot = null
    deferNextSnapshotResolve = (res) => {
      resolveLateSnapshot = res
    }
    pollCb()
    await act(async () => {
      rootInstance.unmount()
    })
    resolveLateSnapshot?.(null)
    await new Promise((r) => setTimeout(r, 15))
    assert.equal(agentDisconnects.length, 2, 'late snapshot after unmount must be ignored')
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
  }
})

test('M4 Anti-Cheat Audit Runtime: App honors server blur thresholds 2 and 4 without overwriting SERVER_LOCKED, and handles Lobby LOCKED/cancelled', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  async function runAuditScenario(mode, threshold = 2) {
    const originals = {
      document: globalThis.document,
      window: globalThis.window,
      navigator: globalThis.navigator,
      indexedDB: globalThis.indexedDB,
      fetch: globalThis.fetch,
      MediaRecorder: globalThis.MediaRecorder,
      AudioContext: globalThis.AudioContext,
      requestAnimationFrame: globalThis.requestAnimationFrame,
      cancelAnimationFrame: globalThis.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
      DateNow: Date.now,
    }
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

    class FakeNode {
      constructor(nodeType, nodeName) {
        this.nodeType = nodeType
        this.nodeName = nodeName
        this.parentNode = null
        this.childNodes = []
        this.ownerDocument = null
        this.listeners = new Map()
      }
      get firstChild() { return this.childNodes[0] ?? null }
      get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
      }
      appendChild(child) { return this.insertBefore(child, null) }
      insertBefore(child, refChild) {
        if (child.nodeType === 11) {
          for (const item of [...child.childNodes]) this.insertBefore(item, refChild)
          return child
        }
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = this
        child.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument
        if (!refChild) this.childNodes.push(child)
        else {
          const idx = this.childNodes.indexOf(refChild)
          if (idx >= 0) this.childNodes.splice(idx, 0, child)
          else this.childNodes.push(child)
        }
        return child
      }
      removeChild(child) {
        const idx = this.childNodes.indexOf(child)
        if (idx >= 0) { this.childNodes.splice(idx, 1); child.parentNode = null }
        return child
      }
      addEventListener(type, fn) {
        const set = this.listeners.get(type) ?? new Set()
        set.add(fn)
        this.listeners.set(type, set)
      }
      removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn) }
      dispatchEvent(event) {
        event.target ??= this
        event.preventDefault ??= () => {}
        event.stopPropagation ??= () => {}
        let current = this
        while (current) {
          event.currentTarget = current
          const set = current.listeners.get(event.type)
          if (set) for (const fn of Array.from(set)) fn(event)
          current = current.parentNode
        }
        return true
      }
    }
    class FakeText extends FakeNode {
      constructor(text) { super(3, '#text'); this._text = String(text) }
      get nodeValue() { return this._text }
      set nodeValue(val) { this._text = String(val) }
      get textContent() { return this._text }
      set textContent(val) { this._text = String(val) }
    }
    class FakeComment extends FakeNode {
      constructor(text) { super(8, '#comment'); this._text = String(text) }
      get nodeValue() { return this._text }
      set nodeValue(val) { this._text = String(val) }
    }
    class FakeElement extends FakeNode {
      constructor(tagName) {
        super(1, tagName.toUpperCase())
        this.tagName = tagName.toUpperCase()
        this.attrs = new Map()
        this.style = {}
        this._value = ''
        this.disabled = false
        this.type = ''
        this.id = ''
        this.className = ''
        this.isContentEditable = false
      }
      get value() { return this._value }
      set value(val) { this._value = String(val ?? '') }
      get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join('') }
      set textContent(val) {
        for (const c of [...this.childNodes]) this.removeChild(c)
        if (val !== '' && val !== null && val !== undefined) {
          this.appendChild(this.ownerDocument.createTextNode(String(val)))
        }
      }
      setAttribute(name, val) {
        const str = String(val)
        this.attrs.set(name, str)
        if (name === 'id') this.id = str
        if (name === 'class') this.className = str
        if (name === 'type') this.type = str
        if (name === 'disabled') this.disabled = true
      }
      getAttribute(name) { return this.attrs.get(name) ?? null }
      removeAttribute(name) { this.attrs.delete(name); if (name === 'disabled') this.disabled = false }
      hasAttribute(name) { return this.attrs.has(name) }
      focus() {}
      blur() {}
    }

    installFocusDom(FakeElement)
    const doc = new FakeNode(9, '#document')
    doc.visibilityState = 'visible'
    doc.activeElement = null
    doc.createElement = (tag) => { const el = new FakeElement(tag); el.ownerDocument = doc; return el }
    doc.createElementNS = (_ns, tag) => doc.createElement(tag)
    doc.createTextNode = (text) => { const n = new FakeText(text); n.ownerDocument = doc; return n }
    doc.createComment = (text) => { const n = new FakeComment(text); n.ownerDocument = doc; return n }
    doc.createDocumentFragment = () => { const f = new FakeNode(11, '#document-fragment'); f.ownerDocument = doc; return f }
    doc.documentElement = doc.createElement('html')
    doc.head = doc.createElement('head')
    doc.body = doc.createElement('body')
    doc.appendChild(doc.documentElement)
    doc.documentElement.appendChild(doc.head)
    doc.documentElement.appendChild(doc.body)

    const findAll = (rootNode, predicate, out = []) => {
      if (predicate(rootNode)) out.push(rootNode)
      for (const child of rootNode.childNodes ?? []) findAll(child, predicate, out)
      return out
    }
    const findById = (rootNode, id) => findAll(rootNode, (n) => n.id === id)[0]
    const findButton = (rootNode, label) => findAll(rootNode, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[0]
    const setInputValue = (el, value) => {
      const k = Object.keys(el).find((key) => key.startsWith('__reactProps$'))
      el.value = value
      if (k && el[k]?.onChange) el[k].onChange({ target: el, currentTarget: el })
    }
    const clickEl = (el) => {
      const k = Object.keys(el).find((key) => key.startsWith('__reactProps$'))
      if (k && el[k]?.onClick) return el[k].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
      return el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
    }
    const submitForm = (formEl) => {
      const k = Object.keys(formEl).find((key) => key.startsWith('__reactProps$'))
      if (k && formEl[k]?.onSubmit) return formEl[k].onSubmit({ preventDefault: () => {}, target: formEl, currentTarget: formEl })
      return formEl.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
    }

    let virtualNow = originals.DateNow()
    Date.now = () => virtualNow

    let rafId = 0
    let fakePerfNow = 0
    const origPerfNow = performance.now.bind(performance)
    performance.now = () => fakePerfNow
    const rafTimers = new Map()
    const winListeners = new Map()
    let lobbyPollCb = null
    let currentTicketCallCount = 0
    let blurApiCount = 0
    let disallowedApiCount = 0
    let resolveDelayedLock = null
    let antiCheatOffline = mode === 'offline-blur-lock-no-bypass'

    const fakeWindow = {
      document: doc,
      HTMLElement: FakeElement,
      HTMLInputElement: FakeElement,
      HTMLTextAreaElement: FakeElement,
      HTMLIFrameElement: class FakeHTMLIFrameElement {},
      setInterval: (fn, ms, ...args) => {
        if (ms === 5_000) lobbyPollCb = fn
        return globalThis.setInterval(fn, ms, ...args)
      },
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: (type, fn) => {
        const set = winListeners.get(type) ?? new Set()
        set.add(fn)
        winListeners.set(type, set)
      },
      removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
      kioskApi: {
        recoveryArchive: async () => true,
        getRuntimeInfo: async () => ({
          appName: 'Oral Exam Desktop Kiosk',
          appVersion: '0.1.1',
          isPackaged: false,
          isKioskMode: true,
          altTabTestMode: false,
          platform: 'win32',
          apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
          deviceId: 'oes-win-1234567890abcdef',
          kioskVersion: 'desktop-kiosk-0.1.1',
          displayCount: 1,
          isFullscreen: true,
          windowsAgentAvailable: true,
        }),
        getSecuritySnapshot: async () => ({
          deviceId: 'oes-win-1234567890abcdef',
          displayCount: 1,
          isFullscreen: true,
          windowsAgent: {
            deviceFingerprint: 'oes-win-1234567890abcdef',
            displayCount: 1,
            vmDetected: false,
            vmIndicators: [],
            remoteControlDetected: false,
            remoteControlProcesses: [],
            disallowedProcesses: [],
            keyboardLockdownRequested: true,
            keyboardLockdownActive: true,
            probedAtUtc: '2026-11-27T08:00:00Z',
          },
        }),
        authorizeExitAfterSubmit: async () => true,
        requestExit: async () => true,
        onSecurityEvent: () => () => {},
      },
    }
    doc.defaultView = fakeWindow
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    globalThis.document = doc
    globalThis.window = fakeWindow
    globalThis.HTMLInputElement = FakeElement
    globalThis.HTMLTextAreaElement = FakeElement
    globalThis.indexedDB = createFakeIndexedDb()

    let resolvePendingMic = null
    let lateMicTrackStopped = false
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        mediaDevices: {
          getUserMedia: async () => {
            if (mode === 'precheck-cancel-mic') {
              return new Promise((resolve) => {
                resolvePendingMic = () => {
                  const track = {
                    readyState: 'live',
                    stop() {
                      this.readyState = 'ended'
                      lateMicTrackStopped = true
                    },
                    onended: null,
                  }
                  resolve({ getTracks: () => [track], getAudioTracks: () => [track] })
                }
              })
            }
            const track = { readyState: 'live', stop() { this.readyState = 'ended' }, onended: null }
            return { getTracks: () => [track], getAudioTracks: () => [track] }
          },
        },
      },
    })
    globalThis.requestAnimationFrame = (cb) => {
      rafId += 1
      const id = rafId
      const timer = setTimeout(() => {
        rafTimers.delete(id)
        fakePerfNow += 100
        cb(fakePerfNow)
      }, 1)
      rafTimers.set(id, timer)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => {
      const timer = rafTimers.get(id)
      if (timer) { clearTimeout(timer); rafTimers.delete(id) }
    }
    globalThis.AudioContext = class FakeAudioContext {
      currentTime = 0
      destination = {}
      resume() { return Promise.resolve() }
      createOscillator() { return { frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() { queueMicrotask(() => this.onended?.()) }, onended: null } }
      createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} } }
      createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(160) } }
      createMediaStreamSource() { return { connect() {} } }
      close() { return Promise.resolve() }
    }
    globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported = (mimeType) => mimeType === 'audio/webm'
      constructor() { this.state = 'inactive'; this.ondataavailable = null; this.onstop = null }
      start() { this.state = 'recording' }
      stop() { this.state = 'inactive'; this.onstop?.() }
    }

    const nowIso = new Date(virtualNow).toISOString()
    const endIso = new Date(virtualNow + 600_000).toISOString()

    globalThis.fetch = async (url, init) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-audit',
          refreshToken: 'ref-audit',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV Audit', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        currentTicketCallCount += 1
        if (mode === 'lobby-locked') {
          const isThirdCall = currentTicketCallCount >= 3
          return jsonResponse({
            id: 't-lobby-lock',
            shiftId: 's1',
            shiftName: 'Ca 1',
            roomLab: 'Phòng 101',
            startTime: nowIso,
            endTime: endIso,
            shiftStatus: 'scheduled',
            requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
            studentId: 'u1',
            seatNumber: 1,
            status: isThirdCall ? 'LOCKED' : 'IN_PROGRESS',
            isExamPublished: false,
            isKioskLocked: isThirdCall,
            examSetId: 'set1',
            examSetCode: 'DE01',
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            hasFollowUp: false,
            maxFollowUpQuestions: 0,
            serverNowUtc: nowIso,
            questions: [],
          })
        }
        return jsonResponse({
          id: 't-audit',
          shiftId: 's1',
          shiftName: 'Ca 1',
          roomLab: 'Phòng 101',
          startTime: nowIso,
          endTime: endIso,
          shiftStatus: 'in_progress',
          requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'Thi cuoi ky',
          studentId: 'u1',
          seatNumber: 1,
          status: 'IN_PROGRESS',
          isExamPublished: true,
          examSetId: 'set1',
          examSetCode: 'DE01',
          examInputMode: 'VoiceOnly',
          transcriptBufferSeconds: 60,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
          serverNowUtc: nowIso,
          examStartedAt: nowIso,
          lockThreshold: threshold,
          questions: makeTicket().questions,
        })
      }
      if (urlStr.endsWith('/check-in')) {
        return jsonResponse({
          id: mode === 'lobby-locked' ? 't-lobby-lock' : 't-audit',
          shiftId: 's1',
          studentId: 'u1',
          seatNumber: 1,
          status: 'IN_PROGRESS',
          checkedInAt: nowIso,
          activeSessionToken: 'kiosk-tok-audit',
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-audit') || urlStr.endsWith('/official-exams/tickets/t-lobby-lock')) {
        const lockedByServerBlur = mode === 'offline-blur-lock-no-bypass' && blurApiCount >= threshold
        return jsonResponse({
          ticketId: mode === 'lobby-locked' ? 't-lobby-lock' : 't-audit',
          shiftId: 's1',
          status: lockedByServerBlur ? 'LOCKED' : 'IN_PROGRESS',
          isExamPublished: mode !== 'lobby-locked',
          isKioskLocked: lockedByServerBlur,
          violationCount: blurApiCount,
          maxViolations: threshold - 1,
          lockThreshold: threshold,
          remainingStrikes: Math.max(0, threshold - blurApiCount),
          serverNowUtc: nowIso,
          deviceId: 'oes-win-1234567890abcdef',
          deviceUnlockCount: 0,
          followUps: [],
        })
      }
      if (urlStr.endsWith('/heartbeat')) {
        return jsonResponse({
          ticketId: mode === 'lobby-locked' ? 't-lobby-lock' : 't-audit',
          shiftId: 's1',
          ticketStatus: 'IN_PROGRESS',
          shiftStatus: mode === 'lobby-locked' ? 'scheduled' : 'in_progress',
          serverUtcNow: nowIso,
          remainingShiftSeconds: 500,
          isLocked: false,
          deviceUnlockRequired: false,
          shouldTerminateExam: false,
          notice: null,
        })
      }
      if (urlStr.endsWith('/official-exams/anti-cheat/log')) {
        if (antiCheatOffline) {
          throw new TypeError('Failed to fetch')
        }
        const body = JSON.parse(String(init?.body ?? '{}'))
        if (body.eventType === 'WINDOW_BLUR') {
          blurApiCount += 1
          const currentBlur = blurApiCount
          if (currentBlur >= threshold) {
            const lockedResponse = jsonResponse({
              id: `log-blur-${threshold}`,
              clientEventId: body.clientEventId,
              ticketId: body.ticketId,
              shiftId: body.shiftId,
              studentId: body.studentId,
              eventType: 'WINDOW_BLUR',
              severity: 'critical',
              details: body.details,
              violationCount: currentBlur,
              isLocked: true,
              maxViolations: threshold - 1,
              lockThreshold: threshold,
              remainingStrikes: 0,
              occurredAt: nowIso,
            })
            if (mode === 'offline-blur-lock-no-bypass') {
              return lockedResponse
            }
            return new Promise((resolve) => {
              resolveDelayedLock = () => resolve(lockedResponse)
            })
          }
          return jsonResponse({
            id: `log-blur-${currentBlur}`,
            clientEventId: body.clientEventId,
            ticketId: body.ticketId,
            shiftId: body.shiftId,
            studentId: body.studentId,
            eventType: 'WINDOW_BLUR',
            severity: currentBlur >= threshold ? 'critical' : 'high',
            details: body.details,
            violationCount: currentBlur,
            isLocked: false,
            maxViolations: threshold - 1,
            lockThreshold: threshold,
            remainingStrikes: Math.max(0, threshold - currentBlur),
            occurredAt: nowIso,
          })
        }
        disallowedApiCount += 1
        return jsonResponse({
          id: `log-dis-${disallowedApiCount}`,
          clientEventId: body.clientEventId,
          ticketId: body.ticketId,
          shiftId: body.shiftId,
          studentId: body.studentId,
          eventType: body.eventType,
          severity: 'medium',
          details: body.details,
          violationCount: 6, // Simulate 6 right-click/copy logs while blurCount is still 0
          isLocked: false,
          maxViolations: threshold - 1,
          lockThreshold: threshold,
          remainingStrikes: Math.max(0, threshold - blurApiCount),
          occurredAt: nowIso,
        })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    }

    const container = doc.createElement('div')
    doc.body.appendChild(container)
    const rootInstance = createRoot(container)

    try {
      await act(async () => {
        rootInstance.render(React.createElement(App))
        await new Promise((r) => setTimeout(r, 20))
      })
      await act(async () => {
        setInputValue(findById(container, 'username'), 'sv01')
        setInputValue(findById(container, 'password'), 'Pass1234!')
      })
      await act(async () => {
        submitForm(findAll(container, (n) => n.tagName === 'FORM')[0])
        await new Promise((r) => setTimeout(r, 30))
      })
      await act(async () => {
        clickEl(findButton(container, 'Kiểm tra'))
        await new Promise((r) => setTimeout(r, 25))
      })
      if (mode === 'precheck-cancel-mic') {
        // Returning to Sign-In while getUserMedia is still pending must stay clickable, stop late track, and never lock SignInScreen
        const backBtn = findButton(container, 'Quay về đăng nhập')
        assert.ok(backBtn, 'PreCheckScreen must render Quay về đăng nhập button')
        assert.equal(backBtn.disabled, false, 'Quay về đăng nhập must stay enabled during mic test')
        await act(async () => {
          clickEl(backBtn)
          await new Promise((r) => setTimeout(r, 15))
        })
        assert.equal(typeof resolvePendingMic, 'function', 'getUserMedia must have been invoked')
        await act(async () => {
          resolvePendingMic()
          await new Promise((r) => setTimeout(r, 25))
        })
        assert.equal(lateMicTrackStopped, true, 'late-resolving mic track must be stopped immediately after leaving PreCheckScreen')
        const loginBtn = findButton(container, 'Đăng nhập')
        assert.ok(loginBtn, 'must be back on SignInScreen')
        assert.equal(loginBtn.disabled, false, 'SignInScreen submit button must NOT be stuck disabled (busy=false)')
        return
      }
      for (let frame = 0; frame < 100 && !findButton(container, 'Kiểm tra lại'); frame++) {
        await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
      }
      assert.ok(findButton(container, 'Kiểm tra lại'))
      await act(async () => {
        clickEl(findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
        await new Promise((r) => setTimeout(r, 25))
      })

      if (mode === 'lobby-locked') {
        assert.equal(typeof lobbyPollCb, 'function', 'Lobby polling interval must be active for scheduled shift')
        await act(async () => {
          lobbyPollCb()
          await new Promise((r) => setTimeout(r, 30))
        })
        assert.match(container.textContent, /Phiên thi đã tạm dừng/)
        assert.match(container.textContent, /Vé thi đã bị khóa từ hệ thống/)
        return
      }

      // Enter ExamScreen
      await act(async () => {
        clickEl(findButton(container, 'Bắt đầu làm bài'))
        await new Promise((r) => setTimeout(r, 25))
      })

      if (mode === 'offline-blur-lock-no-bypass') {
        // Queue each offline blur in IndexedDB and lock only at the ticket threshold.
        for (let step = 1; step <= threshold; step += 1) {
          virtualNow += 1_000
          await act(async () => {
            for (const fn of winListeners.get('blur') ?? []) fn()
            await new Promise((r) => setTimeout(r, 20))
          })
        }
        // Wait for retryOnce backoff + IndexedDB savePendingAntiCheatLog to settle on BlockedScreen
        for (let attempt = 0; attempt < 40 && !/Phiên thi đã bị tạm khóa/.test(container.textContent); attempt += 1) {
          await act(async () => {
            await new Promise((r) => setTimeout(r, 50))
          })
        }
        assert.equal(blurApiCount, 0, 'offline blurs must be queued locally rather than reaching server')
        assert.match(container.textContent, /Phiên thi đã bị tạm khóa/)
        assert.match(container.textContent, new RegExp(`rời cửa sổ làm bài lần thứ ${threshold}`))

        // Reconnect and flush every blur before checking the lock.
        antiCheatOffline = false
        await act(async () => {
          clickEl(findButton(container, 'Kiểm tra lại trạng thái vé'))
          await new Promise((r) => setTimeout(r, 60))
        })
        assert.equal(blurApiCount, threshold, 'all queued offline WINDOW_BLUR logs must be flushed to server without wiping')
        assert.match(container.textContent, /Phiên thi đã tạm dừng/)
        assert.doesNotMatch(container.textContent, /Kiểm tra microphone/)
        return
      }

      // 1. Right-click shows amber .banner-warning and NEVER mixes violationCount=6 into blurCount (stays 0/3)
      await act(async () => {
        doc.dispatchEvent({ type: 'contextmenu' })
        await new Promise((r) => setTimeout(r, 25))
      })
      const warnBannersAfterRightClick = findAll(
        container,
        (n) => n.tagName === 'DIV' && n.className.includes('banner-warning'),
      )
      assert.equal(warnBannersAfterRightClick.length, 1)
      assert.match(warnBannersAfterRightClick[0].textContent, /Giám thị đã nhận được cảnh báo/)
      assert.doesNotMatch(container.textContent, /Mất tiêu điểm: 0\/3/)

      for (let count = 1; count < threshold; count++) {
        virtualNow += 1_000
        await act(async () => {
          for (const fn of winListeners.get('blur') ?? []) fn()
          await new Promise((r) => setTimeout(r, 25))
        })
        const banners = findAll(
          container,
          (n) => n.tagName === 'DIV' && n.className.includes('banner-warning'),
        )
        assert.equal(banners.length, 1, 'each warning must render banner-warning')
        assert.ok(banners[0].textContent.includes('(' + count + '/' + (threshold - 1) + ')'))
        assert.equal(banners[0].textContent.includes('cuối cùng'), count === threshold - 1)
        assert.equal(blurApiCount, count)
        assert.match(container.textContent, /Nội dung bài thi đang được bảo vệ/)
        await act(async () => {
          for (const fn of winListeners.get('focus') ?? []) fn()
          await new Promise((r) => setTimeout(r, 10))
        })
        assert.doesNotMatch(container.textContent, /Nội dung bài thi đang được bảo vệ/)
      }

      // 3. Reaching the threshold immediately halts recording (even while server response is pending) and settles cleanly as SERVER_LOCKED.
      virtualNow += 1_000
      await act(async () => {
        for (const fn of winListeners.get('blur') ?? []) fn()
        await new Promise((r) => setTimeout(r, 15))
      })
      // Clicking Ghi âm while threshold blur log is still in flight must NOT start recording
      const recBtn = findButton(container, 'Ghi âm')
      if (recBtn) {
        await act(async () => {
          clickEl(recBtn)
          await new Promise((r) => setTimeout(r, 10))
        })
        assert.equal(
          findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Dừng ghi âm').length,
          0,
          'recording must be blocked immediately once threshold blur triggers',
        )
      }

      assert.equal(typeof resolveDelayedLock, 'function', 'threshold blur anti-cheat request must be in flight')
      await act(async () => {
        resolveDelayedLock()
        await new Promise((r) => setTimeout(r, 30))
      })
      // Must preserve SERVER_LOCKED heading ("Phiên thi đã tạm dừng") and NOT overwrite to ANTI_CHEAT ("Phiên thi đã bị tạm khóa")
      assert.match(container.textContent, /Phiên thi đã tạm dừng/)
      assert.match(container.textContent, /rời cửa sổ làm bài quá số lần cho phép/)
      assert.doesNotMatch(container.textContent, /Phiên thi đã bị tạm khóa/)
    } finally {
      for (const timer of rafTimers.values()) clearTimeout(timer)
      rafTimers.clear()
      await act(async () => {
        rootInstance.unmount()
      })
      Date.now = originals.DateNow
      performance.now = origPerfNow
      globalThis.document = originals.document
      globalThis.window = originals.window
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
      globalThis.indexedDB = originals.indexedDB
      globalThis.fetch = originals.fetch
      globalThis.MediaRecorder = originals.MediaRecorder
      globalThis.AudioContext = originals.AudioContext
      globalThis.requestAnimationFrame = originals.requestAnimationFrame
      globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
      globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
      delete globalThis.HTMLInputElement
      delete globalThis.HTMLTextAreaElement
    }
  }

  await runAuditScenario('exam-anticheat')
  await runAuditScenario('exam-anticheat', 4)
  await runAuditScenario('lobby-locked')
  await runAuditScenario('precheck-cancel-mic')
  await runAuditScenario('offline-blur-lock-no-bypass')
  await runAuditScenario('offline-blur-lock-no-bypass', 4)
})

test('encrypted take backups never enter the retry queue or overwrite the chosen roleplay audio', async () => {
  const previous = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticketId = 'take-test'
    const draftKey = buildTurnDraftKey(ticketId, 'roleplay', 0, null)
    const metadata = { draftKey, ticketId, createdAt: new Date().toISOString(), stage: 'RECORDED' }
    const first = new Blob(['first'])
    await saveTurnDraft({ metadata: { ...metadata, reviewCount: 1 }, audio: first })
    await saveTurnDraft({ metadata: { ...metadata, reviewCount: 2 }, audio: new Blob(['second']) })
    await saveTurnDraft({ metadata: { ...metadata, reviewCount: 2, selectedTakeNumber: 1 }, audio: first })
    const queue = await loadTicketTurnDrafts(ticketId)
    assert.equal(queue.length, 1)
    assert.equal(await queue[0].audio.text(), 'first')
    const backups = await loadTicketTurnDrafts(ticketId, true)
    assert.deepEqual((await Promise.all(backups.map(d => d.audio.text()))).sort(), ['first', 'second'])
    await clearTicketDrafts(ticketId)
    assert.equal((await loadTicketTurnDrafts(ticketId, true)).length, 0)
  } finally {
    globalThis.indexedDB = previous
  }
})

test('local review stays offline until the student confirms the selected audio', async () => {
  const previous = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticket = makeTicket()
    const draftKey = buildTurnDraftKey(ticket.id, 'q1', 0)
    const metadata = { ticketId: ticket.id, draftKey, questionId: 'q1', followUpIndex: 0,
      stage: 'RECORDED', createdAt: new Date().toISOString(), expectedRecordingCount: 0, reviewCount: 2, selectedTakeNumber: 1 }
    const times = ['2026-01-01T12:00:00.000Z', '2026-01-01T12:02:00.000Z']
    for (const [i, createdAt] of times.entries()) {
      await saveTurnDraft({ metadata: { ...metadata, createdAt, reviewCount: i + 1, selectedTakeNumber: undefined },
        audio: new Blob([i ? 'second' : 'first']) })
    }
    await saveTurnDraft({ metadata, audio: new Blob(['first']) })
    const uploads = []
    const answers = []
    const apiClient = {
      async createQuestionAudioUploadAuthorization() { return { objectKey: 'selected.webm', uploadUrl: 'https://example.test' } },
      async uploadAudio(_, audio) { uploads.push(await audio.text()) },
      async submitQuestionAnswer(_, __, body) { answers.push(body); return { recordingCount: 2, ticketId: ticket.id, questionId: "q1", submissionId:"ack2", followUpIndex:0, audioHashSha256:body.audioHashSha256 } },
    }
    await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: true })
    assert.equal(uploads.length, 0)
    await saveTurnDraft({ metadata: { ...metadata, queued: true }, audio: new Blob(['first']) })
    await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: false })
    assert.deepEqual(uploads, ['first'])
    assert.equal(answers.length, 1)
    assert.equal(answers[0].confirmedTakeNumber, 1)
    assert.equal(answers[0].localRecordingCount, 2)
    assert.equal(answers[0].enableTakeSelection, undefined)
    assert.deepEqual(answers[0].localTakeTimesUtc, times)
  } finally { globalThis.indexedDB = previous }
})

test('P2-A12 & P2-C08: reportPending drops permanent incident rejections without poisoning sync, and ExamScreen trims cloze passage content', () => {
  const appSource = read('src/App.tsx')
  const guardStart = appSource.indexOf('function isPermanentIncidentRejection')
  const guardBlock = appSource.slice(guardStart, appSource.indexOf('function App()', guardStart))
  assert.match(guardBlock, /error\.status === 400 \|\| error\.status === 422 \|\| error\.status === 404/)
  assert.match(guardBlock, /classifyByodConflict\(error\) \|\| isTicketLockedError\(error\) \|\| isTicketNotInProgressError\(error\)/)
  assert.match(guardBlock, /ANSWER_FINALIZED/)
  assert.match(guardBlock, /SYNC_WINDOW_ACTIVE/)
  assert.match(guardBlock, /INCIDENT_CONFLICT/)
  assert.match(guardBlock, /SESSION_WORKFLOW_REQUIRED/)
  assert.doesNotMatch(guardBlock, /TICKET_NOT_IN_PROGRESS|EXAM_NOT_STARTED|SESSION_NOT_HELD/)

  const reportLoopStart = appSource.indexOf('for (const [key, incident] of incidents.current)')
  const reportLoopBlock = appSource.slice(reportLoopStart, appSource.indexOf('if (ticketRef.current?.id === source.id) setRecordingRecoveryReport', reportLoopStart))
  assert.match(reportLoopBlock, /if \(!isPermanentIncidentRejection\(reportError\)\) throw reportError/)
  assert.ok(
    reportLoopBlock.indexOf('isPermanentIncidentRejection(reportError)') <
      reportLoopBlock.indexOf('incidents.current.delete(key)'),
    'permanent incident rejection must fall through to delete(key)',
  )

  const html = renderToStaticMarkup(
    React.createElement(ExamScreen, {
      ticket: makeTicket({
        questions: [
          {
            questionId: 'q-cloze',
            orderIndex: 1,
            title: 'Cloze Reading',
            content: 'First [1:____] paragraph.\n\nSecond [2:____] paragraph.\n\n   ',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
            items: [
              { id: 'item-1', orderIndex: 1, promptText: 'word1', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
              { id: 'item-2', orderIndex: 2, promptText: 'word2', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
            ],
          },
        ],
      }),
      studentName: 'Nguyen Van A',
      studentCode: 'SE123456',
      apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
      question: {
        questionId: 'q-cloze',
        orderIndex: 1,
        title: 'Cloze Reading',
        content: 'First [1:____] paragraph.\n\nSecond [2:____] paragraph.\n\n   ',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        items: [
          { id: 'item-1', orderIndex: 1, promptText: 'word1', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
          { id: 'item-2', orderIndex: 2, promptText: 'word2', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
        ],
      },
      questionIndex: 0,
      completedMainCount: 0,
      completedMainIds: [],
      activeFollowUp: null,
      generatingFollowUp: false,
      initialTranscript: '',
      transcript: '',
      recording: false,
      recordingElapsedSeconds: 0,
      transcribing: false,
      busy: false,
      finalizingWriting: false,
      blurCount: 0,
      remainingSeconds: 600,
      examRemainingSeconds: 600,
      sectionRemainingSeconds: 600,
      slotRemainingSeconds: null,
      isOnline: true,
      apiConnected: true,
      pendingTurnDraftsCount: 0,
      transcriptReviewPending: false,
      transcriptBufferRemaining: 0,
      recordingStream: null,
      onToggleRecording() {},
      activeQuestionItemId: 'item-1',
      submittedQuestionItemIds: [],
      submittedItemAnswers: {},
      onSelectQuestionItem() {},
      onSaveWritingLocal: async () => {},
      onSaveWriting: async () => true,
      hasWritingDraft: () => false,
      onWritingTextChange() {},
      onPlayMedia: async () => undefined,
      onCommitMediaPlay: async () => {},
      onPlayItemAudio: async () => {},
      onTranscript() {},
      onRestoreOriginalTranscript() {},
      onComplete: async () => {},
      onSubmit: async () => {},
      onAdvanceSection: async () => {},
      onAdvanceSlot: async () => {},
      onEmergencyExit() {},
    }),
  )
  const passageMatch = html.match(/<div class="passage-cloze"[^>]*>([\s\S]*?)<\/div>/)
  assert.ok(passageMatch, 'ExamScreen should render passage-cloze')
  const paragraphMatches = passageMatch[1].match(/<p>/g) ?? []
  assert.equal(paragraphMatches.length, 2, 'trailing blank lines must not produce an empty third <p>')
})
