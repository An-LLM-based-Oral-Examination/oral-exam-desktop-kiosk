import { createFakeIndexedDb as createFakeIndexedDbForRuntime } from './helpers/fake-indexeddb.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClient } from '../node_modules/.tmp/test-dist/services/api.js'
import {
  mergeSectionRuntime,
  resolveCompletedMainQuestionIds,
  resolveFirstUnsubmittedQuestionItemId,
} from '../node_modules/.tmp/test-dist/utils/section-runtime.js'
import {
  ExamScreen,
  WRITING_LOCAL_DEBOUNCE_MS,
  WRITING_SERVER_SYNC_INTERVAL_MS,
} from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'
import { LobbyScreen } from '../node_modules/.tmp/test-dist/screens/LobbyScreen.js'
import { SubmittedScreen } from '../node_modules/.tmp/test-dist/screens/SubmittedScreen.js'
import { WritingAnswerPanel } from '../node_modules/.tmp/test-dist/components/WritingAnswerPanel.js'

const readSource = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeTicket(overrides = {}) {
  return {
    id: 'ticket-dk',
    shiftId: 'shift-dk',
    shiftName: 'Ca 1',
    roomLab: 'P301',
    startTime: '2026-12-06T08:00:00Z',
    endTime: '2026-12-06T09:00:00Z',
    shiftStatus: 'in_progress',
    requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'SWP391 Final',
    studentId: 'student-1',
    seatNumber: 12,
    status: 'IN_PROGRESS',
    examSetId: 'set-1',
    examSetCode: 'BANK-0123456789abcdef01234567',
    examCode: 'DE-FE-07',
    examInputMode: 'VoiceOnly',
    transcriptBufferSeconds: 0,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    serverTimeUtc: '2026-12-06T08:05:00Z',
    questions: [
      {
        questionId: 'q-1',
        orderIndex: 1,
        title: 'Question 1',
        content: 'Main content',
        bloomLevel: 'Apply',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
      },
    ],
    ...overrides,
  }
}

function makeExamScreenProps(question, overrides = {}) {
  const ticket = makeTicket({ questions: [question], ...(overrides.ticketOverrides ?? {}) })
  const { ticketOverrides: _ignored, ...rest } = overrides
  return {
    ticket,
    question,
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
    remainingSeconds: 1800,
    examRemainingSeconds: 1800,
    sectionRemainingSeconds: 900,
    transcriptReviewPending: false,
    transcriptBufferRemaining: 0,
    activeQuestionItemId: null,
    onToggleRecording() {},
    onTranscript() {},
    onRestoreOriginalTranscript() {},
    async onComplete() {},
    async onSubmit() {},
    async onPlayMedia() {},
    async onSaveWritingLocal() {},
    async onSaveWriting() {},
    ...rest,
  }
}

test('audio player pauses and resumes the same play and stops on unmount', async () => {
  const require = createRequire(import.meta.url)
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const { QuestionStimulusPanel, PausedPlaybackContext, releaseAudio } = require('../node_modules/.tmp/test-dist/components/QuestionStimulusPanel.js')
  const dom = createFakeDomForRuntime()
  const originals = { document: globalThis.document, window: globalThis.window, Audio: globalThis.Audio, act: globalThis.IS_REACT_ACT_ENVIRONMENT }
  const revoke = URL.revokeObjectURL
  const fakeWindow = { document: dom.doc, HTMLElement: dom.FakeElement, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc; globalThis.window = fakeWindow; globalThis.IS_REACT_ACT_ENVIRONMENT = true
  let audio; let requests = 0; let revoked = 0
  globalThis.Audio = class {
    constructor() { audio = this; this.paused = true; this.currentTime = 0; this.duration = 125 }
    async play() { this.paused = false }
    pause() { this.paused = true }
    removeAttribute() {}
    load() {}
  }
  URL.revokeObjectURL = () => { revoked += 1 }
  const container = dom.doc.createElement('div'); dom.doc.body.appendChild(container)
  const rootInstance = createRoot(container)
  try {
    const paused = new Map()
    const showPlayer = () => rootInstance.render(React.createElement(React.StrictMode, null,
      React.createElement(PausedPlaybackContext.Provider, { value: paused },
        React.createElement(QuestionStimulusPanel, {
          playbackId: 'listening', audioObjectKey: 'audio', submittedItemIds: new Set(), submittedItemAnswers: {}, playingMedia: false,
          interactionBusy: false, onPlayMedia: async () => { requests += 1; return 'blob:test' },
        }))))
    await act(async () => showPlayer())
    const button = () => dom.findAll(container, (node) => node.tagName === 'BUTTON')[0]
    await act(async () => { await dom.clickEl(button()); await Promise.resolve() })
    assert.equal(requests, 1); assert.equal(audio.paused, false)
    await act(async () => { audio.onloadedmetadata(); audio.currentTime = 15; audio.ontimeupdate() })
    assert.match(container.textContent, /00:15/); assert.match(container.textContent, /02:05/)
    assert.equal(dom.findAll(container, (node) => node.tagName === 'INPUT').length, 0)
    await act(async () => dom.clickEl(button())); assert.equal(audio.paused, true)
    await act(async () => rootInstance.render(null))
    assert.equal(paused.size, 1)
    await act(async () => showPlayer())
    assert.match(container.textContent, /00:15/)
    assert.equal(paused.size, 0)
    await act(async () => { await dom.clickEl(button()); await Promise.resolve() })
    assert.equal(audio.paused, false); assert.equal(requests, 1)
    await act(async () => rootInstance.unmount())
    paused.forEach(releaseAudio)
    assert.equal(audio.paused, true); assert.equal(revoked, 1)
  } finally {
    URL.revokeObjectURL = revoke
    globalThis.document = originals.document; globalThis.window = originals.window
    globalThis.Audio = originals.Audio; globalThis.IS_REACT_ACT_ENVIRONMENT = originals.act
  }
})

test('completed main items keep the recording panel available for an active follow-up', () => {
  const question = {
    questionId: 'q-follow-up', orderIndex: 1, title: 'Follow up', content: 'Explain your solution',
    archetypeCode: 'STIMULUS_MULTI_ORAL', inputMode: 'VoiceWithTranscriptEdit',
    items: [{ id: 'item-1', orderIndex: 1, promptText: 'Main item' }],
  }
  const completed = {
    completedMainCount: 1, completedMainIds: [question.questionId],
    submittedQuestionItemIds: ['item-1'], activeQuestionItemId: 'item-1',
  }
  const render = (state) => renderToStaticMarkup(React.createElement(
    ExamScreen, makeExamScreenProps(question, { ...completed, ...state }),
  ))
  const active = render({ activeFollowUp: { prompt: 'Explain the row lock', followUpIndex: 1 } })
  assert.match(active, /Explain the row lock/)
  assert.match(active, /aria-label="Bắt đầu ghi âm"/)
  assert.doesNotMatch(active, /practice-complete-card/)
  const pending = render({ generatingFollowUp: true, busy: true })
  assert.doesNotMatch(pending, /practice-complete-card/)
  const completedHtml = render({})
  assert.match(completedHtml, /practice-complete-card/)
  assert.doesNotMatch(completedHtml, /aria-label="Bắt đầu ghi âm"/)
})

test('Lobby allows return before exam start but hides return for an active or pending exam', () => {
  const render = (ticketOverrides = {}, props = {}) => renderToStaticMarkup(React.createElement(
    LobbyScreen, { ticket: makeTicket(ticketOverrides), offlineDraftAvailable: false,
      hasCompleteDraft: false, onStart: async () => {}, onResumeSubmit: async () => {},
      onReturnToSignIn: () => {}, ...props },
  ))
  assert.match(render({ status: 'SCHEDULED', examStartedAt: null }), /Quay về đăng nhập/)
  assert.match(render({ status: 'IN_PROGRESS', examStartedAt: null }), /Quay về đăng nhập/)
  assert.doesNotMatch(render({ examStartedAt: '2026-12-06T08:00:00Z' }), /Quay về đăng nhập/)
  assert.doesNotMatch(render({}, { offlineDraftAvailable: true }), /Quay về đăng nhập/)
  assert.doesNotMatch(render({}, { hasCompleteDraft: true }), /Quay về đăng nhập/)
  assert.match(render({}, { busy: true }), /disabled=""[^>]*>Quay về đăng nhập/)
})

test('DK-1: ExamScreen renders Audio, sub-items, and opt-in allowNotepad scratchpad cleanly', () => {
  // 1. AUDIO_PROMPT_ORAL without sub-items: Audio visible, opt-in collapsible scratchpad shown when allowNotepad === true
  const audioPromptHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamScreenProps(
        {
          questionId: 'q-audio',
          orderIndex: 1,
          title: 'Listening Prompt',
          content: 'Nghe đoạn audio sau rồi trình bày ý chính.',
          bloomLevel: 'Understand',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'AUDIO_PROMPT_ORAL',
          audioObjectKey: 'exam-media/prompt-1.mp3',
          allowNotepad: true,
          items: [],
        },
        { studentName: 'Nguyễn Văn A', studentCode: 'SE180001' },
      ),
    ),
  )
  assert.match(audioPromptHtml, /Nghe âm thanh/)
  assert.doesNotMatch(audioPromptHtml, /pen-notes|textarea/)
  assert.match(audioPromptHtml, /Nguyễn Văn A/)
  assert.match(audioPromptHtml, /SE180001/)
  assert.match(audioPromptHtml, /aria-label="Tổng thời gian còn lại của bài thi">30:00/)
  assert.doesNotMatch(audioPromptHtml, /Understand|Trung bình|Trọng số|Thi chính thức|SHA-256/)
  assert.doesNotMatch(audioPromptHtml, /v41-item-list/)

  // 2. ORAL_STANDARD: all prompts remain visible; submitted, active, and pending items are distinct
  const oralStandardSubItemsHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamScreenProps(
        {
          questionId: 'q-std-items',
          orderIndex: 1,
          title: 'Kiến trúc phần mềm',
          content: 'Trả lời từng câu hỏi nhỏ dưới đây.',
          bloomLevel: 'Analyze',
          difficulty: 'hard',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'ORAL_STANDARD',
          audioObjectKey: null,
          allowNotepad: false,
          items: [
            { id: 'item-1', orderIndex: 1, promptText: 'Nêu ưu điểm của Clean Architecture.', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
            { id: 'item-2', orderIndex: 2, promptText: 'So sánh Repository và Specification.', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
            { id: 'item-3', orderIndex: 3, promptText: 'Nêu vai trò của Dependency Rule.', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
          ],
        },
        {
          activeQuestionItemId: 'item-2',
          submittedQuestionItemIds: ['item-1'],
          submittedItemAnswers: { 'item-1': 'Kiến trúc chia thành các vòng độc lập.' },
        },
      ),
    ),
  )
  assert.match(oralStandardSubItemsHtml, /v41-item-list/)
  assert.match(oralStandardSubItemsHtml, /Câu 1/)
  assert.match(oralStandardSubItemsHtml, /Câu 2/)
  assert.match(oralStandardSubItemsHtml, /Câu 3/)
  assert.match(oralStandardSubItemsHtml, /Nêu ưu điểm của Clean Architecture\./)
  assert.match(oralStandardSubItemsHtml, /So sánh Repository và Specification\./)
  assert.match(oralStandardSubItemsHtml, /Nêu vai trò của Dependency Rule\./)
  assert.match(oralStandardSubItemsHtml, /Đã lưu/)
  assert.match(oralStandardSubItemsHtml, /Đang làm/)
  assert.match(oralStandardSubItemsHtml, /Chưa trả lời/)
  assert.match(oralStandardSubItemsHtml, /Kiến trúc chia thành các vòng độc lập\./)
  assert.match(oralStandardSubItemsHtml, /Trả lời câu này/)
  assert.doesNotMatch(oralStandardSubItemsHtml, /Phát ngữ liệu âm thanh/)
  assert.doesNotMatch(oralStandardSubItemsHtml, /Ghi chú nháp/)

  // 3. Plain ORAL_STANDARD with no audio, no items, no notepad: no stimulus panel
  const plainOralHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamScreenProps({
        questionId: 'q-plain',
        orderIndex: 1,
        title: 'Plain question',
        content: 'Explain SOLID.',
        bloomLevel: 'Understand',
        difficulty: 'easy',
        imageUrl: null,
        imageDescription: null,
        archetypeCode: 'ORAL_STANDARD',
        audioObjectKey: null,
        allowNotepad: false,
        items: [],
      }),
    ),
  )
  assert.doesNotMatch(plainOralHtml, /v41-stimulus-panel/)
})

test('DK-12: photo confirmation hides the accepted preview and offers an explicit retake choice', () => {
  const source = readSource('src/screens/PreCheckScreen.tsx')
  assert.match(source, /setShowPhotoConfirm\(true\)/)
  assert.match(source, /Sử dụng ảnh này\?/)
  assert.match(source, /setPhotoAccepted\(true\)/)
  assert.match(source, /previewUrl && !photoAccepted/)
  assert.match(source, /photoAccepted \? \(/)
  assert.match(source, /Đã xác nhận ảnh điểm danh/)
})

test('DK-2: Writing auto-save separates finalizingWriting from busy, keeps textarea editable, and uses 500ms local / 15s server cadence', () => {
  assert.equal(WRITING_LOCAL_DEBOUNCE_MS, 500)
  assert.ok(
    WRITING_SERVER_SYNC_INTERVAL_MS === 15_000,
    `Expected server sync interval 15s, got ${WRITING_SERVER_SYNC_INTERVAL_MS}`,
  )

  const writingQuestion = {
    questionId: 'q-write',
    orderIndex: 1,
    title: 'System Design Essay',
    content: 'Write a design proposal.',
    bloomLevel: 'Create',
    difficulty: 'hard',
    imageUrl: null,
    imageDescription: null,
    archetypeCode: 'TEXT_WRITING',
    gradingMode: 'TEXT_RUBRIC',
    items: [],
  }

  // The initial screen must finish reading the local journal before enabling writing.
  const recoveryHtml = renderToStaticMarkup(React.createElement(
    ExamScreen, makeExamScreenProps(writingQuestion, { busy: true, finalizingWriting: false }),
  ))
  assert.match(recoveryHtml, /Đang khôi phục bài viết/)
  assert.match(recoveryHtml, /<textarea[^>]*disabled=""/)
  // Once recovery has finished, background synchronization must not disable editing.
  const editableHtml = renderToStaticMarkup(
    React.createElement(
      WritingAnswerPanel,
      { value: 'Recovered essay', busy: true, finalizing: false, submitted: false,
        onChange() {}, onSubmit() {} },
    ),
  )
  const editableTextarea = editableHtml.match(/<textarea[^>]*aria-label="Nội dung bài viết"[^>]*>/)?.[0] ?? ''
  assert.ok(editableTextarea.length > 0, 'Writing textarea must render')
  assert.doesNotMatch(editableTextarea, /\bdisabled\b/, 'Textarea must NOT be disabled during background sync or non-finalizing busy state')

  const switchingHtml = renderToStaticMarkup(React.createElement(WritingAnswerPanel, {
    value: 'During navigation', transitioning: true, busy: true, finalizing: false,
    submitted: false, onChange() {}, onSubmit() {},
  }))
  assert.match(switchingHtml, /<textarea[^>]*disabled=""/)

  // When finalizingWriting is true, textarea IS disabled
  const finalizingHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamScreenProps(writingQuestion, { busy: true, finalizingWriting: true }),
    ),
  )
  const finalizingTextarea = finalizingHtml.match(/<textarea[^>]*aria-label="Nội dung bài viết"[^>]*>/)?.[0] ?? ''
  assert.match(finalizingTextarea, /\bdisabled\b/, 'Textarea must be disabled only when finalizing writing')

  // Verify App.tsx does NOT call setBusy(true) on background sync (!finalize) and deduplicates unchanged contentHash
  const appSource = readSource('src/App.tsx')
  const saveStart = appSource.indexOf('async function saveWritingAnswer(')
  const saveEnd = appSource.indexOf('async function completeActiveSlot(', saveStart)
  assert.ok(saveStart > 0 && saveEnd > saveStart)
  const saveBody = appSource.slice(saveStart, saveEnd)
  const backgroundBranchEnd = saveBody.indexOf('setFinalizingWriting(true)')
  assert.ok(backgroundBranchEnd > 0)
  const backgroundBranch = saveBody.slice(0, backgroundBranchEnd)
  assert.doesNotMatch(backgroundBranch, /setBusy\(true\)/, 'Background writing auto-save must never toggle setBusy(true)')
  assert.match(backgroundBranch, /lastSyncedWritingHashByKeyRef\.current\.get\(key\) !== local\.contentHash/)
  assert.match(saveBody, /setFinalizingWriting\(true\)/)
  assert.match(saveBody, /setFinalizingWriting\(false\)/)

  const examScreenSource = readSource('src/screens/ExamScreen.tsx')
  assert.doesNotMatch(
    examScreenSource,
    /\[hasSavedWritingDraft, isWriting, onSaveWritingLocal,/,
    'Parent re-renders must not reset the 3-second local-save timeout',
  )
  assert.doesNotMatch(
    examScreenSource,
    /\[hasSavedWritingDraft, isOnline, isWriting, onSaveWriting,/,
    'Parent re-renders must not reset the server-sync interval',
  )
  assert.match(
    appSource,
    /!currentTicket\.activeSectionId \|\| candidate\.sectionId === currentTicket\.activeSectionId/,
    'Writing progression must stay inside the active section',
  )
})

test('DK-3: ApiClient parses examCode while LobbyScreen hides exam identifiers from students', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't-code',
        shiftId: 's-1',
        shiftName: 'Ca 1',
        roomLab: 'P402',
        startTime: '2026-12-06T08:00:00Z',
        endTime: '2026-12-06T09:00:00Z',
        shiftStatus: 'in_progress',
        requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'PRN231',
        studentId: 'sv-1',
        seatNumber: 8,
        status: 'IN_PROGRESS',
        examSetId: 'set-internal-1',
        examSetCode: 'BANK-9f8e7d6c5b4a3210fedcba98',
        examCode: 'PRN-FE-04',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverNowUtc: '2026-12-06T08:05:00Z',
        questions: [],
        submittedQuestionItemIds: [' item-1 ', 'item-2', 'item-1', ''],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-code/check-in')) {
      return jsonResponse({
        id: 't-code',
        shiftId: 's-1',
        studentId: 'sv-1',
        seatNumber: 8,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: '2026-12-06T08:05:00Z',
        examSetId: 'set-internal-1',
        examSetCode: 'BANK-9f8e7d6c5b4a3210fedcba98',
        examCode: 'PRN-FE-04',
        activeSessionToken: 'sess-token',
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-code')) {
      return jsonResponse({
        ticketId: 't-code',
        shiftId: 's-1',
        status: 'IN_PROGRESS',
        examCode: 'PRN-FE-04',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        serverNowUtc: '2026-12-06T08:05:00Z',
        deviceId: 'oes-win-1234567890abcdef',
        deviceLockedAt: '2026-12-06T08:05:00Z',
        deviceUnlockCount: 0,
        followUps: [],
        submittedQuestionItemIds: ['item-1', 'item-2'],
      })
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.examCode, 'PRN-FE-04')
    assert.deepEqual(ticket.submittedQuestionItemIds, ['item-1', 'item-2'])

    const checkedIn = await client.checkIn('t-code')
    assert.equal(checkedIn.examCode, 'PRN-FE-04')

    const state = await client.getTicketState('t-code')
    assert.equal(state.examCode, 'PRN-FE-04')
    assert.deepEqual(state.submittedQuestionItemIds, ['item-1', 'item-2'])
  } finally {
    globalThis.fetch = originalFetch
  }

  // LobbyScreen hides both public and internal exam identifiers from students.
  const assignedHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({
        examSetCode: 'BANK-9f8e7d6c5b4a3210fedcba98',
        examCode: 'PRN-FE-04',
      }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
    }),
  )
  assert.doesNotMatch(assignedHtml, /PRN-FE-04/)
  assert.doesNotMatch(assignedHtml, /BANK-9f8e7d6c5b4a3210fedcba98/)
  assert.doesNotMatch(assignedHtml, /Mã bộ đề/)

  // Missing examCode must not leak the internal exam-set code either.
  const pendingHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({
        examSetCode: 'BANK-9f8e7d6c5b4a3210fedcba98',
        examCode: null,
      }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
    }),
  )
  assert.doesNotMatch(pendingHtml, /Mã đề/)
  assert.doesNotMatch(pendingHtml, /BANK-9f8e7d6c5b4a3210fedcba98/)
})

test('DK-4: multi-item completion requires all sub-items submitted and BYOD recovery picks first unsubmitted item', () => {
  const multiItemQuestion = {
    questionId: 'q-multi',
    orderIndex: 1,
    title: 'Multi-item Question',
    content: 'Stimulus',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    items: [
      { id: 'item-3', orderIndex: 3, promptText: 'Sub 3', internalWeight: 0.34, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
      { id: 'item-1', orderIndex: 1, promptText: 'Sub 1', internalWeight: 0.33, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
      { id: 'item-2', orderIndex: 2, promptText: 'Sub 2', internalWeight: 0.33, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
    ],
  }
  const singleQuestion = {
    questionId: 'q-single',
    orderIndex: 2,
    title: 'Single Question',
    content: 'Prompt',
    bloomLevel: 'Understand',
    difficulty: 'easy',
    imageUrl: null,
    imageDescription: null,
    items: [],
  }
  const questions = [multiItemQuestion, singleQuestion]
  const followUps = [
    {
      submissionId: 'sub-1',
      parentSubmissionId: null,
      questionId: 'q-multi',
      followUpIndex: 0,
      followUpPrompt: null,
      generatedFollowUpPrompt: null,
      transcriptWhisper: 'answer 1',
      audioObjectKey: null,
      audioHashSha256: null,
    },
    {
      submissionId: 'sub-2',
      parentSubmissionId: null,
      questionId: 'q-single',
      followUpIndex: 0,
      followUpPrompt: null,
      generatedFollowUpPrompt: null,
      transcriptWhisper: 'single answer',
      audioObjectKey: null,
      audioHashSha256: null,
    },
  ]

  // Only 1 of 3 items submitted: q-multi must NOT be marked done, q-single (no items) IS done
  assert.deepEqual(
    resolveCompletedMainQuestionIds(questions, followUps, ['item-1']),
    ['q-single'],
  )

  // All 3 items submitted: both q-multi and q-single are done
  assert.deepEqual(
    resolveCompletedMainQuestionIds(questions, followUps, ['item-1', 'item-2', 'item-3']),
    ['q-multi', 'q-single'],
  )

  // BYOD recovery picks first unsubmitted item in orderIndex order (never resets to already-submitted item-1)
  assert.equal(resolveFirstUnsubmittedQuestionItemId(multiItemQuestion, []), 'item-1')
  assert.equal(resolveFirstUnsubmittedQuestionItemId(multiItemQuestion, ['item-1']), 'item-2')
  assert.equal(resolveFirstUnsubmittedQuestionItemId(multiItemQuestion, ['item-1'], 'item-1'), 'item-2')
  assert.equal(resolveFirstUnsubmittedQuestionItemId(multiItemQuestion, ['item-1', 'item-2']), 'item-3')
  assert.equal(resolveFirstUnsubmittedQuestionItemId(singleQuestion, ['item-1']), null)

  // mergeSectionRuntime retains submittedQuestionItemIds from server state
  const merged = mergeSectionRuntime(
    makeTicket({ submittedQuestionItemIds: ['item-1'] }),
    { submittedQuestionItemIds: ['item-1', 'item-2'] },
  )
  assert.deepEqual(merged.submittedQuestionItemIds, ['item-1', 'item-2'])
})

test('Copy & v4.1 compliance: concise section confirmation, BYOD seat/room wording, student-friendly SubmittedScreen, and officer-only emergency exit', () => {
  const examSource = readSource('src/screens/ExamScreen.tsx')
  assert.match(examSource, /Xác nhận hoàn thành phần/)
  assert.doesNotMatch(examSource, /Các câu trống sẽ được ghi nhận 0 điểm/)
  assert.doesNotMatch(examSource, /thời gian còn dư của phần này sẽ không được chuyển sang phần tiếp theo/)

  const lobbyHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({ roomLab: '', seatNumber: 5 }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      onStart: async () => {},
      onResumeSubmit: async () => {},
    }),
  )
  assert.match(lobbyHtml, /Số ghế/)
  assert.match(lobbyHtml, /Phòng thi/)
  assert.doesNotMatch(lobbyHtml, /Số máy/)
  assert.doesNotMatch(lobbyHtml, /Phòng Lab/)

  const submittedHtml = renderToStaticMarkup(
    React.createElement(SubmittedScreen, {
      isExitPending: false,
      onExit: async () => {},
    }),
  )
  assert.doesNotMatch(submittedHtml, /\bSUBMITTED\b/)
  assert.match(submittedHtml, /không hiển thị điểm/i)

  const appSource = readSource('src/App.tsx')
  assert.match(appSource, /Thoát khẩn cấp \(Chỉ dành cho Cán bộ Khảo thí\)/)
  assert.match(appSource, /Chỉ dành cho Cán bộ Khảo thí/)

  // Stale closure guard on periodic writing sync interval
  const intervalIdx = examSource.lastIndexOf('WRITING_SERVER_SYNC_INTERVAL_MS')
  assert.ok(intervalIdx > 0)
  const intervalEffectStart = examSource.lastIndexOf('useEffect(() => {', intervalIdx)
  const intervalEffectEnd = examSource.indexOf('}, [sealedWriting, writingRecoveryKey, hasSavedWritingDraft, isOnline', intervalIdx)
  assert.ok(intervalEffectStart >= 0 && intervalEffectEnd > intervalEffectStart)
  const intervalEffect = examSource.slice(intervalEffectStart, intervalEffectEnd)
  assert.match(intervalEffect, /let cancelled = false/)
  assert.match(intervalEffect, /if \(cancelled\) return/)
  assert.match(intervalEffect, /cancelled = true/)
})

function createFakeDomForRuntime() {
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
    set nodeValue(v) { this._text = String(v) }
    get textContent() { return this._text }
    set textContent(v) { this._text = String(v) }
  }
  class FakeComment extends FakeNode {
    constructor(text) { super(8, '#comment'); this._text = String(text) }
    get nodeValue() { return this._text }
    set nodeValue(v) { this._text = String(v) }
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
    set value(v) { this._value = String(v ?? '') }
    get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join('') }
    set textContent(v) {
      for (const c of [...this.childNodes]) this.removeChild(c)
      if (v !== '' && v !== null && v !== undefined) this.appendChild(this.ownerDocument.createTextNode(String(v)))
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
    removeAttribute(name) {
      this.attrs.delete(name)
      if (name === 'disabled') this.disabled = false
    }
    hasAttribute(name) { return this.attrs.has(name) }
    focus() {}
    blur() {}
    closest() { return null }
    contains(target) {
      let cur = target
      while (cur) {
        if (cur === this) return true
        cur = cur.parentNode
      }
      return false
    }
    getClientRects() { return [{ width: 10, height: 10 }] }
    querySelectorAll(selector) {
      if (selector === '[role="dialog"]') {
        return findAll(this, (n) => n.tagName && n.getAttribute?.('role') === 'dialog')
      }
      if (selector.includes('button')) {
        return findAll(this, (n) => n.tagName === 'BUTTON' && !n.disabled)
      }
      return []
    }
    querySelector(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1)
        return findAll(this, (n) => typeof n.className === 'string' && n.className.split(/\s+/).includes(cls))[0] ?? null
      }
      return this.querySelectorAll(selector)[0] ?? null
    }
  }
  const doc = new FakeNode(9, '#document')
  doc.visibilityState = 'visible'
  doc.activeElement = null
  doc.createElement = (tag) => { const el = new FakeElement(tag); el.ownerDocument = doc; return el }
  doc.createElementNS = (_ns, tag) => doc.createElement(tag)
  doc.createTextNode = (text) => { const node = new FakeText(text); node.ownerDocument = doc; return node }
  doc.createComment = (text) => { const node = new FakeComment(text); node.ownerDocument = doc; return node }
  doc.createDocumentFragment = () => { const frag = new FakeNode(11, '#document-fragment'); frag.ownerDocument = doc; return frag }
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
  return {
    doc,
    FakeElement,
    findAll,
    findById: (rootNode, id) => findAll(rootNode, (n) => n.id === id)[0],
    findButton: (rootNode, label) => findAll(rootNode, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[0],
    setInputValue(el, value) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      el.value = value
      if (reactPropsKey && el[reactPropsKey]?.onChange) el[reactPropsKey].onChange({ target: el, currentTarget: el })
    },
    clickEl(el) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      if (reactPropsKey && el[reactPropsKey]?.onClick) {
        return el[reactPropsKey].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
      }
      el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
      return undefined
    },
    submitForm(formEl) {
      const reactPropsKey = Object.keys(formEl).find((k) => k.startsWith('__reactProps$'))
      if (reactPropsKey && formEl[reactPropsKey]?.onSubmit) {
        return formEl[reactPropsKey].onSubmit({ preventDefault: () => {}, target: formEl, currentTarget: formEl })
      }
      formEl.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
      return undefined
    },
  }
}

test('Red-Team fix: early-opened shift before startTime enters ExamScreen and submitExam flushes unsaved writing draft before submission', async () => {
  const require = createRequire(import.meta.url)
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    AudioContext: globalThis.AudioContext,
    MediaRecorder: globalThis.MediaRecorder,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const dom = createFakeDomForRuntime()
  let rafId = 0
  let fakePerfNow = 1000
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => fakePerfNow
  const rafTimers = new Map()

  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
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
        isKioskMode: false,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-earlyshift111122223333',
        kioskVersion: 'desktop-kiosk-0.1.1',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: 'oes-win-earlyshift111122223333',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-earlyshift111122223333',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: new Date().toISOString(),
        },
      }),
      authorizeExitAfterSubmit: async () => true,
      requestExit: async () => true,
      enterAuthenticatedMode: async () => true,
      enterSignInMode: async () => true,
      onSecurityEvent: () => () => {},
    },
  }
  dom.doc.defaultView = fakeWindow

  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.indexedDB = createFakeIndexedDbForRuntime()
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
          getAudioTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
        }),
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
    createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(160) } }
    createMediaStreamSource() { return { connect() {} } }
    close() { return Promise.resolve() }
  }
  globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported(mimeType) { return mimeType === 'audio/webm' }
  }

  // Shift was opened EARLY by EO: startTime is 15 minutes in the FUTURE, examDeadlineUtc is 3s in the future
  // so we can type into the writing textarea and let deadline auto-submit flush it!
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const futureStartIso = new Date(nowMs + 15 * 60_000).toISOString()
  const endIso = new Date(nowMs + 75 * 60_000).toISOString()
  const shortDeadlineIso = new Date(nowMs + 1_200).toISOString()
  const callSequence = []
  let capturedWritingDraftBody = null
  let capturedAnswerBody = null

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    const parsedBody = typeof init.body === 'string' ? JSON.parse(init.body) : null
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-early',
        refreshToken: 'ref-early',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u-early', email: 'sv@fpt.edu.vn', fullName: 'SV Early', role: 'student' },
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't-early',
        shiftId: 's-early',
        shiftName: 'Ca 1',
        roomLab: 'P305',
        startTime: futureStartIso,
        endTime: endIso,
        shiftStatus: 'in_progress',
        isExamPublished: true,
        requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'SWD392 Final',
        studentId: 'u-early',
        seatNumber: 3,
        status: 'IN_PROGRESS',
        examSetId: 'set-1',
        examSetCode: 'BANK-00112233445566778899aabb',
        examCode: 'SWD-FE-01',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverNowUtc: nowIso,
        examStartedAt: nowIso,
        examDeadlineUtc: shortDeadlineIso,
        questions: [
          {
            questionId: 'q-writing-early',
            orderIndex: 1,
            title: 'Architecture Essay',
            content: 'Explain event-driven architecture.',
            bloomLevel: 'Evaluate',
            difficulty: 'hard',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'TEXT_WRITING',
            gradingMode: 'TEXT_RUBRIC',
            items: [],
          },
        ],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-early/check-in')) {
      return jsonResponse({
        id: 't-early',
        shiftId: 's-early',
        studentId: 'u-early',
        seatNumber: 3,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: nowIso,
        examSetId: 'set-1',
        examCode: 'SWD-FE-01',
        examDeadlineUtc: shortDeadlineIso,
        activeSessionToken: 'kiosk-sess-early',
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-early')) {
      return jsonResponse({
        ticketId: 't-early',
        shiftId: 's-early',
        status: 'IN_PROGRESS',
        examCode: 'SWD-FE-01',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        serverNowUtc: nowIso,
        deviceId: 'oes-win-earlyshift111122223333',
        deviceLockedAt: nowIso,
        deviceUnlockCount: 0,
        examDeadlineUtc: shortDeadlineIso,
        followUps: [],
        submittedQuestionItemIds: [],
      })
    }
    if (urlStr.endsWith('/heartbeat')) {
      return jsonResponse({
        ticketId: 't-early',
        shiftId: 's-early',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: new Date().toISOString(),
        remainingShiftSeconds: 3600,
        examDeadlineUtc: shortDeadlineIso,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        notice: null,
      })
    }
    if (urlStr.endsWith('/questions/q-writing-early/writing-draft')) {
      callSequence.push('writing-draft')
      capturedWritingDraftBody = parsedBody
      return jsonResponse({
        submissionId: 'sub-w-1',
        ticketId: 't-early',
        questionId: 'q-writing-early',
        questionItemId: null,
        draftVersion: parsedBody.draftVersion,
        wordCount: 9,
        savedAt: new Date().toISOString(),
        idempotentReplay: false,
      })
    }
    if (urlStr.endsWith('/questions/q-writing-early/answers')) {
      callSequence.push('answer')
      capturedAnswerBody = parsedBody
      return jsonResponse({
        submissionId: 'sub-w-1',
        ticketId: 't-early',
        questionId: 'q-writing-early',
        questionItemId: null,
        followUpIndex: 0,
        writtenAnswerText: parsedBody.writtenAnswerText,
        audioObjectKey: null,
        audioHashSha256: null,
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
    }
    if (urlStr.endsWith('/tickets/t-early/recovery')) return jsonResponse({ ticketId: 't-early', incidents: [], pendingCount: 0 })
    if (urlStr.endsWith('/tickets/t-early/submission') && init.method === 'GET') {
      const { createHash } = await import('node:crypto'); const hash = text => createHash('sha256').update(text).digest('hex')
      const answers = [{questionId:'q-writing-early',submissionId:'sub-w-1',sha256:hash(capturedAnswerBody.writtenAnswerText),answerKind:'WRITING'}]
      return jsonResponse({ ticketId: 't-early', status: 'SUBMITTED', submittedAt: new Date().toISOString(),
        examConfigVersion: 'a'.repeat(32) + '.1', totalSubmissions: answers.length, pendingSubmissions: 0, gradedSubmissions: 0, failedSubmissions: 0,
        requiredAnswers: answers.map(a => ({ ...a, state: 'RECEIVED', followUpIndex: 0 })) })
    }
    if (urlStr.endsWith('/tickets/t-early/submission')) {
      callSequence.push('submission')
      return jsonResponse({
        ticketId: 't-early',
        status: 'SUBMITTED',
        submittedAt: new Date().toISOString(),
        submissionCount: 1,
        isKioskLocked: true,
      })
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const rootInstance = createRoot(container)

  try {
    await act(async () => {
      rootInstance.render(React.createElement(App))
      await new Promise((r) => setTimeout(r, 20))
    })

    // Sign in
    await act(async () => {
      dom.setInputValue(dom.findById(container, 'username'), 'sv001')
      dom.setInputValue(dom.findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      const form = dom.findAll(container, (n) => n.tagName === 'FORM')[0]
      await dom.submitForm(form)
      await new Promise((r) => setTimeout(r, 20))
    })

    // Mic check + Check-in
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Kiểm tra'))
    })
    // Render each fake-clock sampling step before inspecting readiness.
    for (let frame = 0; frame < 100 && !dom.findButton(container, 'Kiểm tra lại'); frame++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    }
    assert.ok(dom.findButton(container, 'Kiểm tra lại'), 'Microphone must pass after two seconds of sampled sound')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 20))
    })

    // Start exam BEFORE startTime (early shift open by EO) -> MUST enter ExamScreen!
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Bắt đầu làm bài →'))
      await new Promise((r) => setTimeout(r, 20))
    })

    const textarea = dom.findAll(
      container,
      (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết',
    )[0]
    assert.ok(textarea, 'Early-opened shift before startTime must enter ExamScreen and render writing textarea')

    // Type freshly written answer (< 45s before examDeadlineUtc) without clicking "Hoàn thành bài viết"
    const typedEssay = 'Event-driven systems decouple producers and consumers reliably.'
    await act(async () => {
      dom.setInputValue(textarea, typedEssay)
    })

    // Wait for ExamDeadlineUtc auto-submit to fire and flush the unsaved writing draft BEFORE /submission
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1_800))
    })

    assert.deepEqual(
      callSequence,
      ['answer', 'submission'],
      'after expiry submitExam must directly deliver the essay before calling /submission',
    )
    assert.equal(capturedWritingDraftBody, null)
    assert.equal(capturedAnswerBody?.writtenAnswerText, typedEssay)
    assert.equal(capturedAnswerBody?.audioObjectKey, null)
    assert.match(container.textContent, /Bài làm đã được lưu an toàn/)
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
    globalThis.AudioContext = originals.AudioContext
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})

test('Wave 1 P0 hotfixes: mergeSectionRuntime preserves slotStates, ConsumeSlotAudioPlay accepts null limits, parseProblem reads currentDraftVersion, LobbyScreen exposes media retry', async () => {
  // 1. mergeSectionRuntime merges activeSlotId & slotStates and never wipes existing slotStates on empty array
  const slot1 = {
    slotStateId: 'ss-1',
    sectionStateId: 'sec-state-1',
    slotId: 'slot-1',
    sectionId: 'sec-1',
    slotOrderInSection: 1,
    status: 'COMPLETED',
    allocatedSeconds: 180,
    carryOverSeconds: 0,
    startedAt: '2026-12-06T08:00:00Z',
    deadlineUtc: '2026-12-06T08:03:00Z',
    completedAt: '2026-12-06T08:02:00Z',
    completionReason: 'MANUAL_NEXT',
    unusedSecondsCarriedOut: 60,
    remainingSeconds: 0,
    audioPlayCount: 1,
    maxAudioPlays: 2,
    remainingAudioPlays: 1,
    lastAudioPlayedAt: '2026-12-06T08:00:30Z',
  }
  const slot2 = { ...slot1, slotStateId: 'ss-2', slotId: 'slot-2', sectionId: 'sec-2', status: 'IN_PROGRESS' }

  const mergedWithNewSlots = mergeSectionRuntime(
    makeTicket({ activeSlotId: 'slot-1', slotStates: [slot1] }),
    { activeSectionId: 'sec-2', activeSlotId: 'slot-2', slotStates: [slot1, slot2] },
  )
  assert.equal(mergedWithNewSlots.activeSlotId, 'slot-2')
  assert.equal(mergedWithNewSlots.slotStates?.length, 2)

  const mergedWithEmptySlots = mergeSectionRuntime(mergedWithNewSlots, { slotStates: [] })
  assert.equal(mergedWithEmptySlots.slotStates?.length, 2)

  // 2. ApiClient handles nullable maxAudioPlays/remainingAudioPlays and extracts currentDraftVersion on 409 STALE_DRAFT_VERSION
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const urlStr = String(url)
    if (urlStr.includes('/consume-audio-play')) {
      return jsonResponse({
        ticketId: 't-audio',
        slotId: 'slot-untimed',
        audioPlayCount: 2,
        maxAudioPlays: null,
        remainingAudioPlays: null,
        lastAudioPlayedAt: '2026-12-06T08:10:00Z',
      })
    }
    if (urlStr.includes('/writing-draft')) {
      return jsonResponse(
        {
          status: 409,
          title: 'Xung đột phiên bản nháp',
          detail: 'Phiên bản nháp đã cũ.',
          errorCode: 'STALE_DRAFT_VERSION',
          currentDraftVersion: 5,
        },
        409,
      )
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const audioRes = await client.consumeSlotAudioPlay('t-audio', 'slot-untimed')
    assert.equal(audioRes.audioPlayCount, 2)
    assert.equal(audioRes.maxAudioPlays, null)
    assert.equal(audioRes.remainingAudioPlays, null)

    let caught = null
    try {
      await client.saveWritingDraft('t-audio', 'q-1', {
        questionItemId: null,
        writtenAnswerText: 'draft',
        draftVersion: 2,
        timeSpentSeconds: 10,
        contentHash: 'abc',
      })
    } catch (err) {
      caught = err
    }
    assert.ok(caught, 'Expected 409 STALE_DRAFT_VERSION error')
    assert.equal(caught.problem.errorCode, 'STALE_DRAFT_VERSION')
    assert.equal(caught.problem.currentDraftVersion, 5)
  } finally {
    globalThis.fetch = originalFetch
  }

  // 3. LobbyScreen shows retry media button & sign-in escape when mediaCacheState === 'error'
  const errorLobbyHtml = renderToStaticMarkup(
    React.createElement(LobbyScreen, {
      ticket: makeTicket({ shiftStatus: 'in_progress', isExamPublished: true }),
      offlineDraftAvailable: false,
      hasCompleteDraft: false,
      mediaCacheState: 'error',
      onStart: async () => {},
      onResumeSubmit: async () => {},
      onRetryMediaCache: () => {},
      onReturnToSignIn: () => {},
    }),
  )
  assert.match(errorLobbyHtml, /Thử tải lại âm thanh/)
  assert.match(errorLobbyHtml, /Quay về đăng nhập/)
})

test('AUDITED and LOCKED ticket statuses route to BlockedScreen (not SubmittedScreen) and Section completion notice has zero carry-over text', async () => {
  const require = createRequire(import.meta.url)
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  const appSource = readSource('src/App.tsx')
  assert.doesNotMatch(appSource, /thời gian dư sang Phần tiếp theo/)
  assert.match(appSource, /Đã hoàn thành Phần hiện tại và chuyển sang Phần tiếp theo\./)

  for (const terminalStatus of ['AUDITED', 'LOCKED']) {
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const originals = {
      document: globalThis.document,
      window: globalThis.window,
      indexedDB: globalThis.indexedDB,
      fetch: globalThis.fetch,
      IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
    }
    const dom = createFakeDomForRuntime()
    const fakeWindow = {
      document: dom.doc,
      HTMLElement: dom.FakeElement,
      HTMLInputElement: dom.FakeElement,
      HTMLTextAreaElement: dom.FakeElement,
      HTMLIFrameElement: class FakeHTMLIFrameElement {},
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      addEventListener: () => {},
      removeEventListener: () => {},
      kioskApi: {
        getRuntimeInfo: async () => ({
          appName: 'Oral Exam Desktop Kiosk',
          appVersion: '0.1.1',
          isPackaged: false,
          isKioskMode: false,
          altTabTestMode: false,
          platform: 'win32',
          apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
          deviceId: 'oes-win-audited11112222333344',
          kioskVersion: 'desktop-kiosk-0.1.1',
          displayCount: 1,
          isFullscreen: true,
          windowsAgentAvailable: true,
        }),
        getSecuritySnapshot: async () => ({
          deviceId: 'oes-win-audited11112222333344',
          displayCount: 1,
          isFullscreen: true,
          windowsAgent: {
            deviceFingerprint: 'oes-win-audited11112222333344',
            displayCount: 1,
            vmDetected: false,
            vmIndicators: [],
            remoteControlDetected: false,
            remoteControlProcesses: [],
            disallowedProcesses: [],
            keyboardLockdownRequested: true,
            keyboardLockdownActive: true,
            probedAtUtc: new Date().toISOString(),
          },
        }),
        authorizeExitAfterSubmit: async () => true,
        requestExit: async () => true,
        enterAuthenticatedMode: async () => true,
        enterSignInMode: async () => true,
        onSecurityEvent: () => () => {},
      },
    }
    dom.doc.defaultView = fakeWindow
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    globalThis.document = dom.doc
    globalThis.window = fakeWindow
    globalThis.HTMLInputElement = dom.FakeElement
    globalThis.HTMLTextAreaElement = dom.FakeElement
    globalThis.indexedDB = createFakeIndexedDbForRuntime()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true, mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } },
    })

    const nowIso = new Date().toISOString()
    const endIso = new Date(Date.now() + 3_600_000).toISOString()
    globalThis.fetch = async (url) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-aud',
          refreshToken: 'ref-aud',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u-aud', email: 'sv@fpt.edu.vn', fullName: 'SV Audited', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse({
          id: `t-${terminalStatus}`,
          shiftId: 's-aud',
          shiftName: 'Ca 1',
          roomLab: 'P101',
          startTime: nowIso,
          endTime: endIso,
          shiftStatus: 'in_progress',
          isExamPublished: true,
          requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'PRN231',
          studentId: 'u-aud',
          seatNumber: 1,
          status: terminalStatus,
          isKioskLocked: terminalStatus === 'LOCKED',
          examSetId: 'set-1',
          examSetCode: 'SET-1',
          examInputMode: 'VoiceOnly',
          transcriptBufferSeconds: 0,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
          serverNowUtc: nowIso,
          questions: [],
        })
      }
      if (urlStr.endsWith(`/official-exams/tickets/t-${terminalStatus}`)) {
        return jsonResponse({
          ticketId: `t-${terminalStatus}`,
          shiftId: 's-aud',
          status: terminalStatus,
          isExamPublished: true,
          isKioskLocked: terminalStatus === 'LOCKED',
          violationCount: 0,
          maxViolations: 3,
          lockThreshold: 4,
          remainingStrikes: 4,
          serverNowUtc: nowIso,
          deviceId: 'oes-win-audited11112222333344',
          deviceUnlockCount: 0,
          followUps: [],
        })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    }

    const container = dom.doc.createElement('div')
    dom.doc.body.appendChild(container)
    const rootInstance = createRoot(container)
    try {
      await act(async () => {
        rootInstance.render(React.createElement(App))
        await new Promise((r) => setTimeout(r, 20))
      })
      await act(async () => {
        dom.setInputValue(dom.findById(container, 'username'), 'sv001')
        dom.setInputValue(dom.findById(container, 'password'), 'Password123!')
      })
      await act(async () => {
        const form = dom.findAll(container, (n) => n.tagName === 'FORM')[0]
        await dom.submitForm(form)
        await new Promise((r) => setTimeout(r, 40))
      })
      assert.match(container.textContent, /Phiên thi đã được khóa từ hệ thống/, `${terminalStatus} must route to BlockedScreen`)
      assert.doesNotMatch(container.textContent, /Bài làm đã được lưu an toàn/, `${terminalStatus} must NOT route to SubmittedScreen`)
    } finally {
      await act(async () => {
        rootInstance.unmount()
      })
      globalThis.document = originals.document
      globalThis.window = originals.window
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
      globalThis.indexedDB = originals.indexedDB
      globalThis.fetch = originals.fetch
      globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
      delete globalThis.HTMLInputElement
      delete globalThis.HTMLTextAreaElement
    }
  }
})

test('VoiceWithTranscriptEdit manual completeActiveSlot(MANUAL_NEXT) and completeActiveSection(MANUAL_NEXT) finalize a pending transcript after recording stops', async () => {
  const require = createRequire(import.meta.url)
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    AudioContext: globalThis.AudioContext,
    MediaRecorder: globalThis.MediaRecorder,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const dom = createFakeDomForRuntime()
  let rafId = 0
  let fakePerfNow = 1000
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => fakePerfNow
  const rafTimers = new Map()

  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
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
        isKioskMode: false,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-manualnext1111222233',
        kioskVersion: 'desktop-kiosk-0.1.1',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: 'oes-win-manualnext1111222233',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-manualnext1111222233',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: new Date().toISOString(),
        },
      }),
      authorizeExitAfterSubmit: async () => true,
      requestExit: async () => true,
      enterAuthenticatedMode: async () => true,
      enterSignInMode: async () => true,
      uploadAudioToR2: async () => ({ ok: true, status: 200 }),
      onSecurityEvent: () => () => {},
    },
  }
  dom.doc.defaultView = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.indexedDB = createFakeIndexedDbForRuntime()
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
          getAudioTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
        }),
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
    createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(180) } }
    createMediaStreamSource() { return { connect() {} } }
    close() { return Promise.resolve() }
  }
  globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported(mimeType) { return mimeType === 'audio/webm' }
    constructor() { this.state = 'inactive'; this.ondataavailable = null; this.onstop = null }
    start() {
      this.state = 'recording'
      setTimeout(() => {
        this.ondataavailable?.({ data: new Blob(['fake-webm-audio-bytes'], { type: 'audio/webm' }) })
      }, 2)
    }
    requestData() {}
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['fake-webm-audio-bytes'], { type: 'audio/webm' }) })
      this.onstop?.()
    }
  }

  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const endIso = new Date(nowMs + 3_600_000).toISOString()
  const slot1Deadline = new Date(nowMs + 300_000).toISOString()
  const slot2Deadline = new Date(nowMs + 600_000).toISOString()
  const sec1Deadline = new Date(nowMs + 600_000).toISOString()
  const sec2Deadline = new Date(nowMs + 1_200_000).toISOString()

  const callOrder = []
  const makeSectionStates = (sec1Status, sec2Status) => [
    {
      sectionStateId: 'ss-sec-1',
      sectionId: 'sec-1',
      sectionOrderIndex: 1,
      status: sec1Status,
      allocatedSeconds: 600,
      carryOverSeconds: 0,
      startedAt: nowIso,
      deadlineUtc: sec1Deadline,
      completedAt: sec1Status === 'COMPLETED' ? nowIso : null,
      completionReason: sec1Status === 'COMPLETED' ? 'MANUAL_NEXT' : null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: sec1Status === 'COMPLETED' ? 0 : 600,
    },
    {
      sectionStateId: 'ss-sec-2',
      sectionId: 'sec-2',
      sectionOrderIndex: 2,
      status: sec2Status,
      allocatedSeconds: 600,
      carryOverSeconds: 0,
      startedAt: sec2Status === 'IN_PROGRESS' ? nowIso : null,
      deadlineUtc: sec2Status === 'IN_PROGRESS' ? sec2Deadline : null,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 600,
    },
  ]
  const makeSlotStates = (s1Status, s2Status) => [
    {
      slotStateId: 'ss-slot-1',
      sectionStateId: 'ss-sec-1',
      slotId: 'slot-1',
      sectionId: 'sec-1',
      slotOrderInSection: 1,
      status: s1Status,
      allocatedSeconds: 300,
      carryOverSeconds: 0,
      startedAt: nowIso,
      deadlineUtc: slot1Deadline,
      completedAt: s1Status === 'COMPLETED' ? nowIso : null,
      completionReason: s1Status === 'COMPLETED' ? 'MANUAL_NEXT' : null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: s1Status === 'COMPLETED' ? 0 : 300,
      audioPlayCount: 0,
      maxAudioPlays: null,
      remainingAudioPlays: null,
      lastAudioPlayedAt: null,
    },
    {
      slotStateId: 'ss-slot-2',
      sectionStateId: 'ss-sec-1',
      slotId: 'slot-2',
      sectionId: 'sec-1',
      slotOrderInSection: 2,
      status: s2Status,
      allocatedSeconds: 300,
      carryOverSeconds: 0,
      startedAt: s2Status === 'IN_PROGRESS' ? nowIso : null,
      deadlineUtc: s2Status === 'IN_PROGRESS' ? slot2Deadline : null,
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 300,
      audioPlayCount: 0,
      maxAudioPlays: null,
      remainingAudioPlays: null,
      lastAudioPlayedAt: null,
    },
  ]

  let activeSectionIdState = 'sec-1'
  let activeSlotIdState = 'slot-1'
  let sectionStatesState = makeSectionStates('IN_PROGRESS', 'NOT_STARTED')
  let slotStatesState = makeSlotStates('IN_PROGRESS', 'NOT_STARTED')

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-mn',
        refreshToken: 'ref-mn',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u-mn', email: 'sv@fpt.edu.vn', fullName: 'SV ManualNext', role: 'student' },
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't-mn',
        shiftId: 's-mn',
        shiftName: 'Ca 1',
        roomLab: 'P101',
        startTime: nowIso,
        endTime: endIso,
        shiftStatus: 'in_progress',
        isExamPublished: true,
        requiredKioskVersion: '0.1.1', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'PRN231',
        studentId: 'u-mn',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        examSetId: 'set-1',
        examSetCode: 'SET-1',
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverNowUtc: nowIso,
        examStartedAt: nowIso,
        examDeadlineUtc: endIso,
        activeSectionId: activeSectionIdState,
        activeSlotId: activeSlotIdState,
        activeSlotDeadlineUtc: slot1Deadline,
        activeSlotRemainingSeconds: 300,
        sections: [
          {
            sectionId: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 10,
            questionIds: ['q-1', 'q-2'],
            hasStrictSlotTimers: true,
            allowSlotCarryOver: false,
            slotIds: ['slot-1', 'slot-2'],
          },
          {
            sectionId: 'sec-2',
            orderIndex: 2,
            title: 'Phần 2',
            description: null,
            durationMinutes: 10,
            questionIds: ['q-3'],
            hasStrictSlotTimers: false,
            allowSlotCarryOver: false,
            slotIds: ['slot-3'],
          },
        ],
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
        questions: [
          {
            questionId: 'q-1',
            structureSlotId: 'slot-1',
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 1,
            orderIndex: 1,
            title: 'Slot 1 Question',
            content: 'Explain SOLID.',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'ORAL_STANDARD',
            inputMode: 'VoiceWithTranscriptEdit',
            transcriptBufferSeconds: 60,
          },
          {
            questionId: 'q-2',
            structureSlotId: 'slot-2',
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            slotOrderInSection: 2,
            orderIndex: 2,
            title: 'Slot 2 Question',
            content: 'Explain CQRS.',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'ORAL_STANDARD',
            inputMode: 'VoiceWithTranscriptEdit',
            transcriptBufferSeconds: 60,
          },
          {
            questionId: 'q-3',
            structureSlotId: 'slot-3',
            sectionId: 'sec-2',
            sectionOrderIndex: 2,
            slotOrderInSection: 1,
            orderIndex: 3,
            title: 'Section 2 Question',
            content: 'Explain Event Sourcing.',
            bloomLevel: 'Evaluate',
            difficulty: 'hard',
            imageUrl: null,
            imageDescription: null,
            archetypeCode: 'ORAL_STANDARD',
            inputMode: 'VoiceOnly',
          },
        ],
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-mn/check-in')) {
      return jsonResponse({
        id: 't-mn',
        shiftId: 's-mn',
        studentId: 'u-mn',
        seatNumber: 1,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: nowIso,
        activeSessionToken: 'kiosk-sess-mn',
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/t-mn')) {
      return jsonResponse({
        ticketId: 't-mn',
        shiftId: 's-mn',
        status: 'IN_PROGRESS',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 0,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 4,
        serverNowUtc: nowIso,
        deviceId: 'oes-win-manualnext1111222233',
        deviceUnlockCount: 0,
        activeSectionId: activeSectionIdState,
        activeSlotId: activeSlotIdState,
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
        followUps: [],
      })
    }
    if (urlStr.endsWith('/heartbeat')) {
      return jsonResponse({
        ticketId: 't-mn',
        shiftId: 's-mn',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: nowIso,
        remainingShiftSeconds: 3600,
        examDeadlineUtc: endIso,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        notice: null,
        activeSectionId: activeSectionIdState,
        activeSlotId: activeSlotIdState,
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
      })
    }
    if (urlStr.includes('/audio-upload-authorizations')) {
      const qId = urlStr.split('/questions/')[1].split('/')[0]
      callOrder.push(`auth:${qId}`)
      return jsonResponse({
        objectKey: `kiosk/${qId}.webm`,
        fileName: `${qId}.webm`,
        uploadUrl: 'https://r2.example.test/upload',
        expiresAt: endIso,
        requiredHeaders: { 'Content-Type': 'audio/webm' },
        recordingLeaseToken: `lease-${qId}`,
      })
    }
    if (urlStr.endsWith('/speech/stt')) {
      callOrder.push('stt')
      return jsonResponse({ text: 'Transcript finalized cleanly without deadlock.' })
    }
    if (urlStr.includes('/answers')) {
      const qId = urlStr.split('/questions/')[1].split('/')[0]
      callOrder.push(`answer:${qId}`)
      return jsonResponse({
        submissionId: `sub-${qId}`,
        ticketId: 't-mn',
        questionId: qId,
        questionItemId: null,
        followUpIndex: 0,
        audioObjectKey: `kiosk/${qId}.webm`,
        audioHashSha256: JSON.parse(init.body).audioHashSha256,
        status: 'RECORDED',
        canRequestFollowUp: false,
      })
    }
    if (urlStr.endsWith('/slots/slot-1/complete')) {
      callOrder.push(`complete-slot:slot-1:${JSON.parse(String(init.body)).reason}`)
      slotStatesState = makeSlotStates('COMPLETED', 'IN_PROGRESS')
      activeSlotIdState = 'slot-2'
      return jsonResponse({
        ticketId: 't-mn',
        completedSlot: slotStatesState[0],
        nextSlot: slotStatesState[1],
        unusedSecondsCarriedOver: 0,
        activeSlotId: 'slot-2',
        activeSectionId: 'sec-1',
        allSlotsInSectionFinished: false,
        serverUtcNow: nowIso,
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
      })
    }
    if (urlStr.endsWith('/slots/slot-2/complete')) {
      callOrder.push(`complete-slot:slot-2:${JSON.parse(String(init.body)).reason}`)
      slotStatesState = makeSlotStates('COMPLETED', 'COMPLETED')
      activeSlotIdState = null
      return jsonResponse({
        ticketId: 't-mn',
        completedSlot: slotStatesState[1],
        nextSlot: null,
        unusedSecondsCarriedOver: 0,
        activeSlotId: null,
        activeSectionId: 'sec-1',
        allSlotsInSectionFinished: true,
        serverUtcNow: nowIso,
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
      })
    }
    if (urlStr.endsWith('/sections/sec-1/complete')) {
      callOrder.push(`complete-section:sec-1:${JSON.parse(String(init.body)).reason}`)
      sectionStatesState = makeSectionStates('COMPLETED', 'IN_PROGRESS')
      slotStatesState = makeSlotStates('COMPLETED', 'COMPLETED')
      activeSectionIdState = 'sec-2'
      activeSlotIdState = null
      return jsonResponse({
        ticketId: 't-mn',
        completedSection: sectionStatesState[0],
        nextSection: sectionStatesState[1],
        unusedSecondsCarriedOver: 0,
        activeSectionId: 'sec-2',
        activeSlotId: null,
        allSectionsFinished: false,
        serverUtcNow: nowIso,
        sectionStates: sectionStatesState,
        slotStates: slotStatesState,
      })
    }
    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const rootInstance = createRoot(container)
  try {
    await act(async () => {
      rootInstance.render(React.createElement(App))
      await new Promise((r) => setTimeout(r, 20))
    })
    await act(async () => {
      dom.setInputValue(dom.findById(container, 'username'), 'sv001')
      dom.setInputValue(dom.findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      await dom.submitForm(dom.findAll(container, (n) => n.tagName === 'FORM')[0])
      await new Promise((r) => setTimeout(r, 20))
    })
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Kiểm tra'))
    })
    for (let frame = 0; frame < 100 && !dom.findButton(container, 'Kiểm tra lại'); frame++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    }
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 20))
    })
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Bắt đầu làm bài'))
      await new Promise((r) => setTimeout(r, 20))
    })

    const waitUntilInAct = async (predicate, label) => {
      for (let attempt = 0; attempt < 100 && !predicate(); attempt += 1) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 5))
        })
      }
      assert.ok(predicate(), `Timed out waiting for: ${label}`)
    }

    async function stopRecordingBeforeAdvance(label) {
      assert.ok(dom.findButton(container, label).disabled)
      await act(async () => { dom.clickEl(dom.findButton(container, 'Dừng')) })
      await waitUntilInAct(() => Boolean(dom.findButton(container, 'Xác nhận và lưu câu trả lời')), 'review pending')
    }
    // Await the recording state before advancing the fake clock, as on Slot 2.
    await act(async () => { dom.clickEl(dom.findButton(container, 'Ghi âm')) })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Dừng')), 'recording active on Slot 1')
    fakePerfNow += 2_500
    await stopRecordingBeforeAdvance('Sang Bài kế tiếp')
    await act(async () => {
      const nextSlotBtn = dom.findButton(container, 'Sang Bài kế tiếp')
      assert.ok(
        nextSlotBtn,
        `Missing "Sang Bài kế tiếp" button. Buttons=${JSON.stringify(
          dom.findAll(container, (n) => n.tagName === 'BUTTON').map((b) => b.textContent),
        )}; text=${container.textContent.slice(0, 400)}`,
      )
      dom.clickEl(nextSlotBtn)
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Xác nhận sang bài kế tiếp')), 'confirm next slot dialog')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Xác nhận sang bài kế tiếp'))
    })
    await waitUntilInAct(
      () =>
        /Explain CQRS\./.test(container.textContent) &&
        callOrder.includes('answer:q-1') &&
        callOrder.includes('complete-slot:slot-1:MANUAL_NEXT'),
      'transition to Slot 2 after finalizing Slot 1',
    )
    assert.match(container.textContent, /Explain CQRS\./, 'Must transition to Slot 2 after finalizing Slot 1')
    assert.ok(callOrder.includes('answer:q-1') && callOrder.includes('complete-slot:slot-1:MANUAL_NEXT'))

    // Start recording on Slot 2 (last slot of Section 1) -> click "Hoàn thành Phần →" -> finalizes q-2, completes slot-2 AND section-1
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Ghi âm'))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Dừng')), 'recording active on Slot 2')
    fakePerfNow += 2_500
    await stopRecordingBeforeAdvance('Hoàn thành Phần')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Hoàn thành Phần'))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Xác nhận hoàn thành phần')), 'confirm complete section dialog')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Xác nhận hoàn thành phần'))
    })
    await waitUntilInAct(
      () =>
        /Explain Event Sourcing\./.test(container.textContent) &&
        callOrder.includes('answer:q-2') &&
        callOrder.includes('complete-slot:slot-2:MANUAL_NEXT') &&
        callOrder.includes('complete-section:sec-1:MANUAL_NEXT'),
      'transition to Section 2 after finalizing Slot 2',
    )
    assert.match(container.textContent, /Explain Event Sourcing\./, 'Must transition to Section 2 after finalizing Slot 2')
    assert.ok(callOrder.includes('answer:q-2'))
    assert.ok(callOrder.includes('complete-slot:slot-2:MANUAL_NEXT'))
    assert.ok(callOrder.includes('complete-section:sec-1:MANUAL_NEXT'))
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
    globalThis.AudioContext = originals.AudioContext
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})
