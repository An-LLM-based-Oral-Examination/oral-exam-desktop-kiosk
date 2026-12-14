import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const require = createRequire(import.meta.url)
const { ExamScreen } = require('../node_modules/.tmp/test-dist/screens/ExamScreen.js')
const { ExamSessionInfo } = require('../node_modules/.tmp/test-dist/components/ExamSessionInfo.js')
const { ExamOutline } = require('../node_modules/.tmp/test-dist/components/ExamOutline.js')
const { clampExamSplitShare, getExamSplitBounds } = require('../node_modules/.tmp/test-dist/components/ExamWorkSurfaces.js')

const question = { questionId: 'question', sectionId: 'part', structureSlotId: 'slot', title: 'Daily life', content: 'Describe your daily routine.', gradingMode: 'AUDIO_RUBRIC', inputMode: 'VoiceOnly', maxFollowUpQuestions: 0 }
const ticket = { id: 'ticket', shiftName: 'Ca ENT104', roomLab: 'Phòng 101', courseCode: 'ENT104', courseName: 'English', questions: [question], activeSectionId: 'part', activeSlotId: 'slot',
  sections: [{ sectionId: 'part', orderIndex: 1, title: 'Speaking', durationMinutes: 8, slotIds: ['slot'] }],
  sectionStates: [{ sectionId: 'part', sectionOrderIndex: 1, status: 'IN_PROGRESS' }],
  slotStates: [{ slotId: 'slot', sectionId: 'part', slotOrderInSection: 1, allocatedSeconds: null, status: 'IN_PROGRESS' }] }
const props = { ticket, question, questionIndex: 0, completedMainCount: 0, activeFollowUp: null, generatingFollowUp: false, initialTranscript: '', transcript: '', recording: false, recordingElapsedSeconds: 0, transcribing: false, busy: false,
  remainingSeconds: 900, examRemainingSeconds: 900, sectionRemainingSeconds: 400, slotRemainingSeconds: null, transcriptReviewPending: false, transcriptBufferRemaining: 0,
  onToggleRecording() {}, onTranscript() {}, onRestoreOriginalTranscript() {}, async onComplete() {}, async onSubmit() {}, async onAdvanceSection() {}, async onAdvanceSlot() {}, onEmergencyExit() {} }

test('untimed Bài exposes shared section timing with collapsible context above answers', () => {
  const html = renderToStaticMarkup(React.createElement(ExamScreen, { ...props, ticket: { ...ticket, activeSlotId: null } }))
  assert.match(html, /role="region" aria-label="Bài làm"/)
  assert.match(html, /<header[^>]*aria-label="Thông tin chung"/)
  assert.ok(html.indexOf('aria-label="Thông tin chung"') < html.indexOf('aria-label="Bài làm"'))
  assert.equal((html.match(/aria-expanded="false" aria-controls="exam-(?:general|outline)-panel"/g) ?? []).length, 2)
  assert.match(html, /id="exam-general-panel"[^>]*hidden=""/)
  assert.match(html, /id="exam-outline-panel"[^>]*hidden=""/)
  assert.match(html, /Theo thời gian Phần/)
  assert.doesNotMatch(html, /00:00/)
  assert.match(html, /Thời gian Phần/)
  assert.match(html, /Daily life/)
  assert.match(html, /aria-label="Bắt đầu ghi âm"/)
  assert.match(html, /Hoàn thành phần cuối/)
  assert.match(html, /section-task-summary is-current/)
  assert.doesNotMatch(html, /exam-progress-summary|<progress|aria-label="Tiến độ bài thi"/)
  assert.doesNotMatch(html, /CÂU TRẢ LỜI|SẴN SÀNG TRẢ LỜI|Đến lượt của bạn|Dành một chút|Dừng để kiểm tra nội dung|exam-transition-status/)
})

test('writing split keeps both panes readable at desktop bounds and safely restores equal sizing', () => {
  for (const width of [1024, 1366, 1920]) {
    const leftmost = clampExamSplitShare(-100, width)
    const rightmost = clampExamSplitShare(200, width)
    assert.ok(width * leftmost / 100 >= 260)
    assert.ok(width * (1 - rightmost / 100) - 14 >= 319.99)
    assert.equal(clampExamSplitShare(Number.NaN, width), 50)
    assert.ok(getExamSplitBounds(width).min < getExamSplitBounds(width).max)
  }
})

test('second section outline identifies its single writing task and preserves completed first section', () => {
  const writing = { ...question, questionId: 'writing', sectionId: 'writing-part', structureSlotId: 'writing-slot', archetypeCode: 'TEXT_WRITING' }
  const writingTicket = { ...ticket, questions: [question, writing], activeSectionId: 'writing-part', activeSlotId: 'writing-slot',
    sections: [...ticket.sections, { sectionId: 'writing-part', orderIndex: 2, title: 'Bài viết', durationMinutes: 10, slotIds: ['writing-slot'] }],
    sectionStates: [{ ...ticket.sectionStates[0], status: 'COMPLETED' }, { sectionId: 'writing-part', sectionOrderIndex: 2, status: 'IN_PROGRESS' }],
    slotStates: [...ticket.slotStates, { slotId: 'writing-slot', sectionId: 'writing-part', slotOrderInSection: 1, allocatedSeconds: 600, status: 'IN_PROGRESS' }] }
  const html = renderToStaticMarkup(React.createElement(ExamOutline, { ticket: writingTicket, question: writing, questionIndex: 1, activeQuestionItemId: null, sectionRemainingSeconds: 500 }))
  assert.match(html, /Phần 2\/2 · Bài viết/)
  assert.match(html, /10 phút · Còn 08:20/)
  assert.match(html, /section-status is-completed">Đã hoàn thành/)
  assert.match(html, /section-status is-in-progress">Đang làm/)
  assert.match(html, /section-task-summary is-current/)
  assert.match(html, /Bài 1<\/b><span>1 câu<\/span><span>10 phút/)
})

test('timed Bài and follow-up expose one shared Bài countdown; actual expiry remains zero', () => {
  for (const seconds of [42, 0]) {
    const html = renderToStaticMarkup(React.createElement(ExamScreen, { ...props, slotRemainingSeconds: seconds,
      activeFollowUp: { followUpIndex: 1, prompt: 'Why do you enjoy this activity?' } }))
    assert.match(html, /Thời gian Bài/)
    assert.match(html, new RegExp(seconds ? '00:42' : '00:00'))
    assert.match(html, /Câu hỏi phụ/)
    assert.doesNotMatch(html, /Theo thời gian Phần/)
    assert.equal((html.match(/aria-label="Thời gian Bài"/g) ?? []).length, 1)
  }
})

test('offline session context explains pending answers without hiding the connection problem', () => {
  const html = renderToStaticMarkup(React.createElement(ExamSessionInfo, { ticket, studentName: 'Test student', studentCode: 'SE01', examRemainingSeconds: 900, sectionRemainingSeconds: 400, hasSections: true, completedMainCount: 0,
    isOnline: false, pendingTurnDraftsCount: 2, onEmergencyExit() {}, children: null }))
  assert.match(html, /Mất kết nối — bài làm vẫn được lưu/)
  assert.match(html, /2 câu trả lời đang chờ đồng bộ/)
  assert.match(html, /Test student/)
  assert.match(html, /Phòng 101/)
  assert.doesNotMatch(html, /Phòng Phòng/)
})
