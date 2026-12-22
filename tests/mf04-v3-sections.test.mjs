import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ApiClient,
  ApiProblemError,
  isSectionLockedError,
} from '../node_modules/.tmp/test-dist/services/api.js'
import { resolveQuestionPolicy } from '../node_modules/.tmp/test-dist/utils/question-policy.js'
import {
  canRequestFollowUpForActiveScope,
  getFollowUpWaitBudgetMs,
  canRequestFollowUpForActiveSection,
  firstQuestionIndexForActiveScope,
  firstQuestionIndexForSection,
  getActiveSectionState,
  getExamRemainingSeconds,
  getSectionRemainingSeconds,
  mergeSectionRuntime,
  requiresSectionAdvanceConfirmation,
} from '../node_modules/.tmp/test-dist/utils/section-runtime.js'
import { ExamScreen } from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

const legacyTicket = {
  id: 'ticket-v3',
  shiftId: 'shift-v3',
  shiftName: 'Ca 1',
  roomLab: 'LAB 301',
  startTime: '2026-12-01T08:00:00Z',
  endTime: '2026-12-01T09:00:00Z',
  shiftStatus: 'in_progress',
  sessionTitle: 'SWD392 Final',
  studentId: 'student-1',
  seatNumber: 1,
  status: 'IN_PROGRESS',
  examSetId: 'set-1',
  examSetCode: 'SWD392-SET01',
  examInputMode: 'VoiceOnly',
  transcriptBufferSeconds: null,
  hasFollowUp: false,
  maxFollowUpQuestions: 0,
  serverNowUtc: '2026-12-01T08:10:00Z',
  questions: [],
}

function readSource(relativePath) {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
}

test('MF-04 v3 parses additive section payload while preserving legacy nullable ticket policy', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const path = String(url)
    if (path.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'access', refreshToken: 'refresh', expiresIn: 900, mustChangePassword: false,
        user: { id: 'student-1', email: 'student@fpt.edu.vn', fullName: 'Student', role: 'student' },
      })
    }
    if (path.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        ...legacyTicket,
        activeSectionId: 'section-1',
        examDeadlineUtc: '2026-12-01T09:00:00Z',
        sections: [{
          sectionId: 'section-1', orderIndex: 1, title: 'Phần 1', description: null,
          durationMinutes: 20, questionIds: ['question-1'],
        }],
        sectionStates: [{
          sectionStateId: 'state-1', sectionId: 'section-1', sectionOrderIndex: 1,
          status: 'IN_PROGRESS', allocatedSeconds: 1200, carryOverSeconds: 0,
          startedAt: '2026-12-01T08:10:00Z', deadlineUtc: '2026-12-01T08:30:00Z',
          completedAt: null, completionReason: null, unusedSecondsCarriedOut: 0,
          remainingSeconds: 1200,
        }],
        questions: [{
          questionId: 'question-1', orderIndex: 1, title: 'Q1', content: 'Explain',
          bloomLevel: 'Understand', difficulty: 'medium', imageUrl: null, imageDescription: null,
          structureSlotId: 'slot-1', sectionId: 'section-1', sectionOrderIndex: 1,
          slotOrderInSection: 1, questionTypeName: 'Đọc hiểu code', maxPoints: 2.5,
          inputMode: 'VoiceWithTranscriptEdit', transcriptBufferSeconds: 60,
          hasFollowUp: true, maxFollowUpQuestions: 2,
        }],
      })
    }
    throw new Error(`Unexpected URL ${path}`)
  }
  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    await client.login('student', 'password')
    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.transcriptBufferSeconds, 0)
    assert.equal(ticket.sections?.[0].title, 'Phần 1')
    assert.equal(ticket.sectionStates?.[0].status, 'IN_PROGRESS')
    assert.equal(ticket.questions[0].maxPoints, 2.5)
    assert.deepEqual(resolveQuestionPolicy(ticket.questions[0], ticket), {
      inputMode: 'VoiceWithTranscriptEdit',
      allowsTranscriptEdit: true,
      transcriptBufferSeconds: 60,
      hasFollowUp: true,
      maxFollowUpQuestions: 2,
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MF-04 v3 completeSection uses the additive route and SECTION_LOCKED stays distinct', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url)
    calls.push({ path, init })
    if (path.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'access', refreshToken: 'refresh', expiresIn: 900, mustChangePassword: false,
        user: { id: 'student-1', email: 'student@fpt.edu.vn', fullName: 'Student', role: 'student' },
      })
    }
    if (path.endsWith('/sections/section-1/complete')) {
      const completed = {
        sectionStateId: 'state-1', sectionId: 'section-1', sectionOrderIndex: 1,
        status: 'COMPLETED', allocatedSeconds: 1200, carryOverSeconds: 0,
        startedAt: '2026-12-01T08:00:00Z', deadlineUtc: '2026-12-01T08:20:00Z',
        completedAt: '2026-12-01T08:15:00Z', completionReason: 'MANUAL_NEXT',
        unusedSecondsCarriedOut: 300, remainingSeconds: 0,
      }
      return jsonResponse({
        ticketId: 'ticket-v3', completedSection: completed, nextSection: null,
        unusedSecondsCarriedOver: 300, activeSectionId: null, allSectionsFinished: true,
        serverUtcNow: '2026-12-01T08:15:00Z', sectionStates: [completed],
      })
    }
    throw new Error(`Unexpected URL ${path}`)
  }
  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    await client.login('student', 'password')
    const result = await client.completeSection('ticket-v3', 'section-1', {
      reason: 'MANUAL_NEXT', confirmUnanswered: false,
    })
    assert.equal(result.unusedSecondsCarriedOver, 300)
    const call = calls.find((item) => item.path.endsWith('/sections/section-1/complete'))
    assert.equal(call.init.method, 'POST')
    assert.deepEqual(JSON.parse(call.init.body), { reason: 'MANUAL_NEXT', confirmUnanswered: false })

    const sectionError = new ApiProblemError({
      type: 'https://oralexam.fpt.edu.vn/errors/section-locked', detail: 'SECTION_LOCKED',
    }, 409)
    assert.equal(isSectionLockedError(sectionError), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MF-04 v3 section runtime uses server deadlines, selects active section, and preserves legacy fallback', () => {
  const ticket = {
    ...legacyTicket,
    endTime: '2026-12-01T09:00:00Z',
    examDeadlineUtc: '2026-12-01T08:50:00Z',
    activeSectionId: 'section-2',
    questions: [
      { questionId: 'q1', sectionId: 'section-1' },
      { questionId: 'q2', sectionId: 'section-2' },
    ],
    sections: [{ sectionId: 'section-1' }, { sectionId: 'section-2' }],
    sectionStates: [
      { sectionId: 'section-1', status: 'COMPLETED', deadlineUtc: '2026-12-01T08:20:00Z' },
      { sectionId: 'section-2', status: 'IN_PROGRESS', deadlineUtc: '2026-12-01T08:30:00Z' },
    ],
  }
  const now = Date.parse('2026-12-01T08:29:45Z')
  assert.equal(getActiveSectionState(ticket).sectionId, 'section-2')
  assert.equal(getSectionRemainingSeconds(ticket, now), 15)
  assert.equal(getExamRemainingSeconds(ticket, now), 1215)
  assert.equal(firstQuestionIndexForSection(ticket, 'section-2'), 1)

  const merged = mergeSectionRuntime(ticket, {
    activeSectionId: 'section-3',
    sectionStates: [{ sectionId: 'section-3', status: 'IN_PROGRESS', deadlineUtc: '2026-12-01T08:40:00Z' }],
  })
  assert.equal(merged.activeSectionId, 'section-3')
  assert.equal(merged.sectionStates[0].sectionId, 'section-3')
  assert.equal(mergeSectionRuntime(merged, { activeSectionId: null }).activeSectionId, null)

  const legacyNow = Date.parse('2026-12-01T08:59:45Z')
  assert.equal(getSectionRemainingSeconds(legacyTicket, legacyNow), 15)
})

test('MF-04 runtime follows the backend active slot and never leaves the previous slot on screen', () => {
  const ticket = {
    ...legacyTicket,
    activeSectionId: 'section-1',
    activeSlotId: 'slot-2',
    questions: [
      { questionId: 'q-old', sectionId: 'section-1', structureSlotId: 'slot-1' },
      { questionId: 'q-next', sectionId: 'section-1', structureSlotId: 'slot-2' },
      { questionId: 'q-next-2', sectionId: 'section-1', structureSlotId: 'slot-2' },
    ],
  }

  assert.equal(firstQuestionIndexForActiveScope(ticket, []), 1)
  assert.equal(firstQuestionIndexForActiveScope(ticket, ['q-next']), 2)
  assert.equal(firstQuestionIndexForActiveScope(ticket, ['q-next', 'q-next-2']), 1)
})

test('MF-04 exam hides normal background synchronization activity from students', () => {
  const source = readSource('src/screens/ExamScreen.tsx')
  assert.doesNotMatch(source, /Đang đồng bộ/)
  assert.doesNotMatch(source, /Đang nhận diện/)
  assert.doesNotMatch(source, /Đang lưu câu trả lời/)
  assert.doesNotMatch(source, /Đang phân tích câu trả lời/)
})

test('MF-04 v3 exam UI places total, section, and optional slot time beside their owning scope', () => {
  const ticket = {
    ...legacyTicket,
    activeSectionId: 'section-2',
    examDeadlineUtc: '2026-12-01T09:00:00Z',
    sections: [
      { sectionId: 'section-1', orderIndex: 1, title: 'Kiến thức nền', durationMinutes: 20, questionIds: ['q1'] },
      { sectionId: 'section-2', orderIndex: 2, title: 'Vận dụng', durationMinutes: 25, questionIds: ['q2', 'q4'], slotIds: ['slot-2a', 'slot-2b'] },
      { sectionId: 'section-3', orderIndex: 3, title: 'Mở rộng', durationMinutes: 15, questionIds: ['q3'] },
    ],
    sectionStates: [
      { sectionId: 'section-1', sectionOrderIndex: 1, status: 'COMPLETED', carryOverSeconds: 0 },
      { sectionId: 'section-2', sectionOrderIndex: 2, status: 'IN_PROGRESS', carryOverSeconds: 75 },
      { sectionId: 'section-3', sectionOrderIndex: 3, status: 'NOT_STARTED', carryOverSeconds: 0 },
    ],
    slotStates: [
      { slotId: 'slot-2a', sectionId: 'section-2', slotOrderInSection: 1, status: 'IN_PROGRESS', allocatedSeconds: 600 },
      { slotId: 'slot-2b', sectionId: 'section-2', slotOrderInSection: 2, status: 'NOT_STARTED', allocatedSeconds: null },
    ],
    questions: [
      { questionId: 'q1', sectionId: 'section-1' },
      {
        questionId: 'q2', orderIndex: 2, title: 'Thiết kế hệ thống', content: 'Trình bày phương án.',
        bloomLevel: 'Apply', difficulty: 'medium', sectionId: 'section-2',
        questionTypeName: 'Tình huống', maxPoints: 2.5, inputMode: 'VoiceOnly',
        structureSlotId: 'slot-2a', hasFollowUp: false,
        items: [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }],
      },
      { questionId: 'q4', sectionId: 'section-2', structureSlotId: 'slot-2b', hasFollowUp: true, maxFollowUpQuestions: 2 },
      { questionId: 'q3', sectionId: 'section-3' },
    ],
  }
  const html = renderToStaticMarkup(React.createElement(ExamScreen, {
    ticket,
    question: ticket.questions[1],
    questionIndex: 1,
    completedMainCount: 1,
    completedMainIds: ['q1'],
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
    examRemainingSeconds: 1800,
    sectionRemainingSeconds: 600,
    transcriptReviewPending: false,
    transcriptBufferRemaining: 0,
    onToggleRecording() {},
    onTranscript() {},
    onRestoreOriginalTranscript() {},
    async onComplete() {},
    async onSubmit() {},
    async onAdvanceSection() {},
  }))

  assert.match(html, /aria-label="Tổng thời gian còn lại của bài thi">30:00/)
  assert.match(html, /aria-label="Cấu trúc đề thi gồm 3 phần"/)
  assert.match(html, /Phần 2\/3 · Vận dụng<\/strong><small>25 phút · Còn 10:00/)
  assert.match(html, /2 bài · 4 câu/)
  assert.match(html, /aria-expanded="true" aria-controls="section-outline-section-2"/)
  assert.match(html, /Bài 1<\/b><span>3 câu<\/span><span>10 phút/)
  assert.match(html, /Bài 2<\/b><span>1 câu<\/span><small>Có thể có 2 câu hỏi phụ/)
  assert.match(html, /Kiến thức nền/)
  assert.match(html, /Đã hoàn thành/)
  assert.match(html, /Vận dụng/)
  assert.match(html, /section-step is-in-progress/)
  assert.match(html, /Mở rộng/)
  assert.match(html, /Chưa mở/)
  assert.doesNotMatch(html, /Tình huống/)
  assert.doesNotMatch(html, /Trọng số 2,5 điểm/)
  assert.match(html, /Hoàn thành và sang phần tiếp/)
  assert.doesNotMatch(html, /0\/2,5 điểm/)
})

test('MF-04 v3 unanswered manual transition requires explicit modal confirmation before API call', () => {
  assert.equal(requiresSectionAdvanceConfirmation(0), false)
  assert.equal(requiresSectionAdvanceConfirmation(1), true)
  assert.equal(requiresSectionAdvanceConfirmation(4), true)

  const source = readSource('src/screens/ExamScreen.tsx')
  assert.match(source, /requiresSectionAdvanceConfirmation\(unansweredInCurrentScope\)/)
  assert.match(source, /ticket\.activeSlotId[\s\S]*countUnansweredQuestions\(activeSlotQuestions\)/)
  const advance = source.slice(source.indexOf('const requestSectionAdvance'), source.indexOf('const showSectionAdvance'))
  assert.match(advance, /if \(finishesExam\) \{\s*setSubmitConfirmMode\('final-section'\)\s*return/)
  assert.match(advance, /if \(needsAdvanceWarning\) \{\s*setShowAdvanceConfirm\(true\)\s*return[\s\S]*onAdvanceSlot\(false\)/)
  assert.match(source, /mode === 'final-section' && finishesExam[\s\S]*onAdvanceSlot\(needsAdvanceWarning\)[\s\S]*onAdvanceSection\?\.\(needsAdvanceWarning\)/)
  assert.match(source, /Xác nhận hoàn thành phần/)
  assert.doesNotMatch(source, /Vẫn còn \{unansweredInSection\} câu chưa trả lời/)
  assert.match(source, /onAdvanceSlot\(true\)[\s\S]*onAdvanceSection\?\.\(true\)/)
})

test('MF-04 v3 section timeout starts sealing inside the backend five-second grace and prevents duplicate transitions', () => {
  const source = readSource('src/App.tsx')
  const timeoutEffectStart = source.indexOf("sectionTimeoutTriggeredRef.current !== activeSection.sectionId")
  const timeoutEffectEnd = source.indexOf('async function uploadAndSubmitTurn', timeoutEffectStart)
  const timeoutEffect = source.slice(timeoutEffectStart, timeoutEffectEnd)
  assert.ok(timeoutEffectStart >= 0)
  assert.match(timeoutEffect, /sectionTransitionInFlightRef\.current/)
  assert.match(timeoutEffect, /completeActiveSectionRef\.current\('SECTION_TIMEOUT', true\)/)
  assert.match(timeoutEffect, /}, 250\)/)
  assert.ok(250 < 5_000, 'timeout polling must start the seal operation inside the 5-second backend grace')

  const transitionStart = source.indexOf('async function completeActiveSection(')
  const transitionEnd = source.indexOf('async function submitExam(', transitionStart)
  const transitionSource = source.slice(transitionStart, transitionEnd)
  assert.ok(transitionSource.includes('await finalizeClosingCapture(currentTicket)'))
  assert.ok(transitionSource.indexOf('await finalizeClosingCapture(currentTicket)') < transitionSource.indexOf('apiClient.completeSection('))
  assert.match(transitionSource, /reason,[\s\S]*confirmUnanswered/)
})

test('MF-04 v3 follow-up cutoff skips generation below 15 seconds and allows the exact boundary', () => {
  const ticket = {
    ...legacyTicket,
    activeSectionId: 'section-1',
    sections: [{ sectionId: 'section-1' }],
    sectionStates: [{
      sectionId: 'section-1', status: 'IN_PROGRESS', deadlineUtc: '2026-12-01T08:30:00Z',
    }],
  }
  assert.equal(canRequestFollowUpForActiveSection(ticket, Date.parse('2026-12-01T08:29:45Z')), true)
  assert.equal(canRequestFollowUpForActiveSection(ticket, Date.parse('2026-12-01T08:29:46Z')), false)
  assert.equal(canRequestFollowUpForActiveSection(legacyTicket, Date.parse('2026-12-01T08:59:59Z')), true)

  const ticketWithActiveSlot = {
    ...ticket,
    activeSlotId: 'slot-1',
    slotStates: [{
      slotId: 'slot-1', status: 'IN_PROGRESS', deadlineUtc: '2026-12-01T08:20:00Z',
    }],
  }
  assert.equal(canRequestFollowUpForActiveScope(ticketWithActiveSlot, Date.parse('2026-12-01T08:19:45Z')), true)
  assert.equal(canRequestFollowUpForActiveScope(ticketWithActiveSlot, Date.parse('2026-12-01T08:19:46Z')), false)

  const source = readSource('src/App.tsx')
  assert.match(source, /canRequestFollowUpForActiveScope\(ticket, serverNow\(\)\)/)
  assert.match(source, /followUpAbortController\.abort\(\)/)
  assert.match(source, /followUpError instanceof Error && followUpError\.name === 'AbortError'/)
  assert.match(source, /followUpAbortController\.signal\.aborted/)
  assert.match(source, /followUpScopeRef\.current/)
  assert.match(source, /setGeneratingFollowUp\(false\)[\s\S]*sectionTransitionInFlightRef\.current = true/)
})

test('MF-04 v3 answer progression stays inside the active section before manual transition', () => {
  const source = readSource('src/App.tsx')
  const progressionStart = source.indexOf('const nextUnansweredIndex = ticket.questions.findIndex(')
  const progressionEnd = source.indexOf('if (nextUnansweredIndex < 0)', progressionStart)
  const progression = source.slice(progressionStart, progressionEnd)
  assert.ok(progressionStart >= 0)
  assert.match(progression, /!ticket\.activeSlotId \|\| q\.structureSlotId === ticket\.activeSlotId/)
  assert.match(progression, /!ticket\.activeSectionId \|\| q\.sectionId === ticket\.activeSectionId/)
  assert.match(source, /ticket\.activeSectionId[\s\S]*Đã hoàn thành các câu hỏi trong Phần hiện tại/)
})

test('MF-04 v3 recovery keeps SECTION_LOCKED local to its draft and honors backend fast-forward or auto-submit', () => {
  const turnSyncSource = readSource('src/services/turn-sync.ts')
  assert.match(
    turnSyncSource,
    /if \(isSectionLockedError\(turnError\)\) \{[\s\S]*onSectionLocked[\s\S]*continue/,
  )

  const fastForwarded = mergeSectionRuntime({
    ...legacyTicket,
    activeSectionId: 'section-1',
    sections: [{ sectionId: 'section-1' }, { sectionId: 'section-2' }],
    sectionStates: [{ sectionId: 'section-1', status: 'IN_PROGRESS' }],
  }, {
    activeSectionId: 'section-2',
    sectionStates: [
      { sectionId: 'section-1', status: 'TIMED_OUT' },
      { sectionId: 'section-2', status: 'IN_PROGRESS' },
    ],
  })
  assert.equal(fastForwarded.activeSectionId, 'section-2')
  assert.equal(fastForwarded.sectionStates[0].status, 'TIMED_OUT')
  assert.equal(getActiveSectionState(fastForwarded).sectionId, 'section-2')

  const appSource = readSource('src/App.tsx')
  assert.match(appSource, /if \(checkedIn\.autoSubmittedOnTimeout\) \{[\s\S]*transitionToSubmitted\(updatedTicket\.id\)/)
  assert.match(appSource, /mergeSectionRuntime\(currentTicket, state\)/)
})

test('PEN cloze honors backend inputMode and follow-up policy without hardcoded overrides', () => {
  const policyFromTicket = resolveQuestionPolicy(
    { archetypeCode: 'ORAL_CLOZE_READ_ALOUD' },
    { examInputMode: 'VoiceWithTranscriptEdit', transcriptBufferSeconds: 45, hasFollowUp: true, maxFollowUpQuestions: 3 },
  )
  assert.equal(policyFromTicket.inputMode, 'VoiceWithTranscriptEdit')
  assert.equal(policyFromTicket.allowsTranscriptEdit, true)
  assert.equal(policyFromTicket.transcriptBufferSeconds, 45)
  assert.equal(policyFromTicket.hasFollowUp, true)
  assert.equal(policyFromTicket.maxFollowUpQuestions, 3)

  const policyFromQuestion = resolveQuestionPolicy(
    { archetypeCode: 'ORAL_CLOZE_READ_ALOUD', inputMode: 'VoiceWithTranscriptEdit', transcriptBufferSeconds: 90, hasFollowUp: true, maxFollowUpQuestions: 2 },
    { examInputMode: 'VoiceOnly', hasFollowUp: false, maxFollowUpQuestions: 0 },
  )
  assert.equal(policyFromQuestion.inputMode, 'VoiceWithTranscriptEdit')
  assert.equal(policyFromQuestion.allowsTranscriptEdit, true)
  assert.equal(policyFromQuestion.transcriptBufferSeconds, 90)
  assert.equal(policyFromQuestion.hasFollowUp, true)
  assert.equal(policyFromQuestion.maxFollowUpQuestions, 2)
})

test('PEN presentation isolates notes, hides audio prompts, and enables mic immediately without prep countdown', () => {
  function render(questionTypeCode, prepSeconds = 0) {
    const question = { questionTypeCode, questionId: 'q', structureSlotId: 'slot', title: 'SECRET',
      content: 'SECRET l____', allowNotepad: true, prepSeconds,
      items: [{ id: 'a', orderIndex: 1, promptText: 'SECRET', promptTtsAudioKey: 'clip' }] }
    return renderToStaticMarkup(React.createElement(ExamScreen, {
      question, questionIndex: 0, ticket: { id: 't', questions: [question], activeSlotId: 'slot',
        slotStates: [{ slotId: 'slot', startedAt: '2026-01-01T00:00:00Z' }] },
      serverNowMs: Date.parse('2026-01-01T00:00:12Z'), activeQuestionItemId: 'a',
      completedMainIds: [], remainingSeconds: 100, initialTranscript: '', transcript: '', onPlayMedia() {},
    }))
  }
  assert.doesNotMatch(render('AUDIO_QA'), /SECRET|Ghi chú cá nhân|Thiếu âm thanh/)
  assert.match(render('LISTENING_SPEAKING'), /Ghi chú cá nhân/)
  assert.doesNotMatch(render('READING_MULTI_ORAL'), /Ghi chú cá nhân/)
  const clozeWithPrepHtml = render('READ_ALOUD_CLOZE', 30)
  assert.doesNotMatch(clozeWithPrepHtml, /Còn 18 giây|exam-prep-banner|Thời gian chuẩn bị/)
  assert.doesNotMatch(clozeWithPrepHtml, /class="practice-mic-orb[^"]*"[^>]*disabled/)
  assert.match(clozeWithPrepHtml, /class="practice-mic-orb[^"]*"[^>]*aria-label="Bắt đầu ghi âm"/)
  assert.match(render('READ_ALOUD_CLOZE'), /vocabulary-list/)
})

test('follow-up waits for STT only when needed and respects the active scope', () => {
  assert.equal(getFollowUpWaitBudgetMs({}, 0, true), 18000)
  assert.equal(getFollowUpWaitBudgetMs({}, 0, false), 30000)
  const deadlineUtc = new Date(18000).toISOString()
  const ticket = { activeSlotId: 'b', slotStates: [
    { slotId: 'a', status: 'IN_PROGRESS', deadlineUtc: new Date(1000).toISOString() },
    { slotId: 'b', deadlineUtc },
  ] }
  assert.equal(getFollowUpWaitBudgetMs(ticket, 0, false), 18000)
  assert.equal(getFollowUpWaitBudgetMs({ ...ticket, examDeadlineUtc: deadlineUtc }, 20000, false), 0)
  assert.equal(getFollowUpWaitBudgetMs({ sections: [{}], sectionStates: [{ status: 'IN_PROGRESS', deadlineUtc }] }, 1000, false), 17000)
})
