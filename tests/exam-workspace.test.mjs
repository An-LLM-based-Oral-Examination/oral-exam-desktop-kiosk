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

test('timed Roleplay omits recording controls, turn limits and all transcript history', () => {
  for (const roleplayResponseMode of ['TEXT_ONLY', 'AUDIO_ONLY', 'AUDIO_AND_TEXT']) {
    const q = { ...question, roleplayResponseMode, archetypeCode: 'AI_ROLEPLAY', maxReRecordings: 2 }
    const html = renderToStaticMarkup(React.createElement(ExamScreen, { ...props, question: q,
      ticket: { ...ticket, questions: [q], followUps: [{questionId: q.questionId, transcriptWhisper: 'private-transcript'}] },
      activeFollowUp: { prompt: 'hidden reply', followUpIndex: 8, parentSubmissionId: 'last' } }))
    assert.match(html, /timed-dialogue/)
    assert.doesNotMatch(html, /private-transcript|hidden reply|Infinity|practice-mic-orb|voice-once-notice/)
  }
})

test('untimed Bài hides Bài clock box and exposes shared section timing with collapsible context above answers', () => {
  const html = renderToStaticMarkup(React.createElement(ExamScreen, { ...props, ticket: { ...ticket, activeSlotId: null } }))
  assert.match(html, /role="region" aria-label="Bài làm"/)
  assert.match(html, /<header[^>]*aria-label="Thông tin chung"/)
  assert.ok(html.indexOf('aria-label="Thông tin chung"') < html.indexOf('aria-label="Bài làm"'))
  assert.equal((html.match(/aria-expanded="false" aria-controls="exam-(?:general|outline)-panel"/g) ?? []).length, 2)
  assert.match(html, /id="exam-general-panel"[^>]*hidden=""/)
  assert.match(html, /id="exam-outline-panel"[^>]*hidden=""/)
  assert.doesNotMatch(html, /Thời gian Bài|Theo thời gian Phần/)
  assert.doesNotMatch(html, /00:00/)
  assert.match(html, /Thời gian Phần/)
  assert.match(html, /Daily life/)
  assert.match(html, /aria-label="Bắt đầu ghi âm"/)
  assert.match(html, /Nộp bài →/)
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
  assert.match(html, /Mất kết nối/)
  assert.match(html, /2 chờ đồng bộ/)
  assert.match(html, /Test student/)
  assert.match(html, /Phòng 101/)
  assert.doesNotMatch(html, /Phòng Phòng/)
})

test('PEN reading preserves numbered clues without exposing an editable field', () => {
  const html = renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, question: { ...question, archetypeCode: 'READ_ALOUD_CLOZE', content: 'Local (2) cus _ _ _ _ and (3) man____.' }
  }))
  assert.match(html, /exam-cloze-chip">\(2\) cus _ _ _ _/)
  assert.match(html, /exam-cloze-chip">\(3\) man____/)
  assert.doesNotMatch(html, /<textarea|<input|Nhấn nút|phím Space/)
})

test('listening has notes and an audio budget, audio-only tasks conceal written prompts', () => {
  const render = code => renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, ticket: { ...ticket, slotStates: [{ ...ticket.slotStates[0], remainingAudioPlays: 0, maxAudioPlays: 2 }] },
    question: { ...question, archetypeCode: code, allowNotepad: true, audioObjectKey: 'clip',
      items: [{ id: 'item-1', orderIndex: 1, promptText: 'Spoken question', promptTtsAudioKey: 'voice' }] },
    onPlayItemAudio: async () => {},
    onPlayMedia: async () => 'blob:demo'
  }))
  const listening = render('LISTENING_SPEAKING')
  assert.match(listening, /<article[^>]*>[\s\S]*Ghi chú cá nhân[\s\S]*<\/article>/)
  assert.match(listening, /Còn 0\/2 lượt nghe/)
  assert.match(listening, /class="exam-audio-toggle"[^>]*disabled/)
  assert.match(listening, /Spoken question/)
  assert.match(listening, /<button[^>]*disabled[^>]*>Nghe câu hỏi<\/button>/)
  const audio = render('AUDIO_QA')
  assert.match(audio, /exam-audio-player/)
  assert.doesNotMatch(audio, /Spoken question|Daily life|Describe your daily routine|Ghi chú cá nhân/)
})

function renderPenTask(code, options = {}, presentation = {}, overrides = {}) {
  const task = { ...question, questionTypeCode: code, prepSeconds: 60,
    authoringConfigJson: JSON.stringify({ presentation: { version: 1, ...presentation } }), ...options }
  return renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, question: task, ticket: { ...ticket, questions: [task],
      slotStates: [{ ...ticket.slotStates[0], startedAt: '2026-12-15T00:00:00Z' }] },
    serverNowMs: Date.parse('2026-12-15T00:00:10Z'), ...overrides
  }))
}

test('reading and listening expose grouped prompts without any preparation gate', () => {
  const items = [1, 2, 3].map(orderIndex => ({ id: 'i'+orderIndex, orderIndex, promptText: 'Prompt '+orderIndex }))
  const reading = renderPenTask('READING_MULTI_ORAL', {items})
  for (const item of items) {
    const selected = renderPenTask('READING_MULTI_ORAL', { items }, {}, { activeQuestionItemId: item.id })
    assert.ok(selected.includes(item.promptText))
    assert.equal(selected.match(/Prompt [123]/g)?.length, 1)
  }
  assert.doesNotMatch(reading, /exam-prep-banner|Còn 50 giây|Thời gian chuẩn bị/)
  assert.match(reading, /class="practice-mic-orb[^"]*"[^>]*aria-label="Bắt đầu ghi âm"/)
  assert.doesNotMatch(reading, /class="practice-mic-orb[^>]+disabled/)
  const listening = renderPenTask('LISTENING_SPEAKING', { items, audioObjectKey: 'listen' },
    { groups: [{ label: 'Listening', count: 1 }, { label: 'Reading and Listening', count: 2 }] },
    { onPlayMedia: async () => 'blob:demo' })
  assert.doesNotMatch(listening, /exam-prep-banner|Còn 50 giây|Thời gian chuẩn bị/)
  assert.doesNotMatch(listening, /class="exam-audio-toggle"[^>]+disabled/)
  assert.match(listening, />Listening<.*Prompt 1/s)
  const integrated = renderPenTask('LISTENING_SPEAKING', { items, audioObjectKey: 'listen' },
    { groups: [{ label: 'Listening', count: 1 }, { label: 'Reading and Listening', count: 2 }] },
    { activeQuestionItemId: 'i3' })
  assert.match(integrated, />Reading and Listening<.*Prompt 3/s)
  assert.doesNotMatch(integrated, /Prompt [12]/)
  assert.doesNotMatch(listening, /section-completion-bar/)
  assert.match(listening, /Nộp bài →/)
})

test('only the last slot in the last section offers submission', () => {
  const render = changes => renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, ticket: { ...ticket, ...changes }
  }))
  assert.match(render({}), /Nộp bài →/)
  assert.match(render({sections: [...ticket.sections, {sectionId:'next',orderIndex:2,title:'Writing',slotIds:['next']}] }), /Hoàn thành Phần →/)
  assert.match(render({slotStates: [...ticket.slotStates, {...ticket.slotStates[0],slotId:'next',slotOrderInSection:2}] }), /Sang Bài kế tiếp →/)
})

test('invalid group sizes leave every prompt ungrouped and IDs intact', () => {
  const items = [{ id:'x',orderIndex:1,promptText:'Keep me' }]
  const html = renderPenTask('LISTENING_SPEAKING', { items }, { groups: [{ label: 'Invalid group', count: 2 }] })
  assert.match(html, /Keep me/)
  assert.doesNotMatch(html, /Invalid group/)
})

test('roleplay shows both roles, the situation and cues alongside AI turns', () => {
  const html = renderPenTask('AI_ROLEPLAY', {content:'A broken laptop.'},
    { studentRole: 'Customer', examinerRole: 'Shop assistant', cues: ['Ask about cost','Thank the assistant'], privateNotes:'SECRET' },
    { activeFollowUp: { followUpIndex:1, prompt:'When do you need it?' } })
  for (const text of ['Customer','Shop assistant','A broken laptop.','Ask about cost','Thank the assistant','When do you need it?']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html,/SECRET/)
})

test('a visible dialogue belongs only to an explicitly marked reading passage', () => {
  const text = 'Alex: Hello!\nSam: Good morning.'
  const html = renderPenTask('READING_MULTI_ORAL', {content:text}, {textFormat:'dialogue'})
  assert.match(html, /<strong>Alex<\/strong>.*<strong>Sam<\/strong>/s)
  const audioOnly = renderPenTask('AUDIO_QA', {content:text}, {textFormat:'dialogue'})
  assert.doesNotMatch(audioOnly, /Good morning/)
})

test('cloze fallback uses one voice turn without exposing an editable field', () => {
  const q = { ...question, questionTypeCode: 'READ_ALOUD_CLOZE', content: '(1) c______', inputMode: 'VoiceOnly' }
  const render = extra => renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, ticket: { ...ticket, activeSlotId: null, questions: [q] }, question: q,
    onSelectQuestion() {}, ...extra,
  }))
  const html = render({})
  assert.match(html, /pen-cloze/)
  assert.equal(html.match(/aria-label="Bắt đầu ghi âm"/g)?.length, 1)
  assert.match(html, /Câu hỏi chỉ ghi âm một lần\./)
  assert.doesNotMatch(html, /Describe your daily routine|Chuẩn bị ·|<textarea|Thời gian Bài/)
  assert.doesNotMatch(render({ completedMainIds: [q.questionId], completedMainCount: 1 }), /Bắt đầu ghi âm/)
})

const { examLanguage, ExamLanguageContext } = require('../node_modules/.tmp/test-dist/i18n/exam.js')
const { translateExamMessage } = require('../node_modules/.tmp/test-dist/i18n/messages.js')

test('course language applies to exam controls and preserves authored text', () => {
  for (const code of ['ENT001', ' ent503 ', 'PEN401', 'PRN231', 'SWD392', null]) {
    const en = ['ENT001', ' ent503 ', 'PEN401'].includes(code)
    const language = examLanguage(code)
    assert.equal(language, en ? 'en' : 'vi')
    const html = renderToStaticMarkup(React.createElement(ExamLanguageContext.Provider, { value: language },
      React.createElement(ExamScreen, { ...props, ticket: { ...ticket, courseCode: code } })))
    assert.match(html, /Describe your daily routine/)
    assert.match(html, en ? /Start recording/ : /Bắt đầu ghi âm/)
    assert.match(html, en ? /Exam details/ : /Thông tin kỳ thi/)
    if (en) assert.doesNotMatch(html, /Ghi âm|Thời gian toàn bài|Thoát khẩn cấp/)
  }
})

test('English alerts preserve diagnostic codes and distinguish saved from pending', () => {
  assert.match(translateExamMessage('ACTIVE_SESSION_CONFLICT · HTTP 409 · Phiên đã thay đổi.'), /^ACTIVE_SESSION_CONFLICT · HTTP 409 · A newer/)
  assert.match(translateExamMessage('Đã hoàn thành Phần hiện tại và chuyển sang Phần tiếp theo.'), /Part complete/)
  assert.match(translateExamMessage('Bài viết đã được lưu.'), /Writing saved/)
  assert.match(translateExamMessage('Một số câu trả lời đang chờ gửi. Bài làm vẫn được giữ trên máy và hệ thống sẽ tự thử lại.'), /waiting to sync/)
})
const { recordingPolicy } = require('../node_modules/.tmp/test-dist/utils/recording-policy.js')

test('recording budgets use stable word ids, independent playback and legacy one-take fallback', () => {
  const q = { maxReRecordings: 1, allowRecordingPlayback: false, recordingStates: [
    {questionItemId: 'a', recordingCount: 1, playbackUrl: 'private'},
    {questionItemId: 'b', recordingCount: 2},
  ] }
  assert.equal(recordingPolicy(q, 'a', 0, true).remaining, 1)
  assert.equal(recordingPolicy(q, 'a', 0, true).playback, null)
  assert.equal(recordingPolicy(q, 'b', 0, true).remaining, 0)
  assert.equal(recordingPolicy(q, 'c', 0, false).remaining, 2)
  assert.equal(recordingPolicy({}, null, 0, true).remaining, 0)
})

test('one active word per item, no cloze paragraph, and saved recordings may be replaced', () => {
  const q = { ...question, archetypeCode: 'ORAL_CLOZE_READ_ALOUD', maxReRecordings: 1,
    items: ['a','b'].map((id,index) => ({ id, promptText: 'customs', orderIndex: index+1 })) }
  const html = renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props, question: q, onSelectQuestion() {}, ticket: { ...ticket, questions:[q], activeSlotId:null },
    activeQuestionItemId:'a', submittedQuestionItemIds:['a'], recordedTake:{count:1,audio:new Blob(['test'])},
  }))
  assert.match(html, /vocabulary-list/)
  assert.match(html, /Ghi lại \(1\)/)
  assert.match(html, /Nghe lại/)
  assert.doesNotMatch(html, /Describe your daily routine/)
})

test('individual word tasks retain a single selector and separate recorder at any item count', () => {
  for (const size of [1, 2, 5, 12, 40]) {
    const items = Array.from({ length: size }, (_, i) => ({
      id: 'item-' + i, promptText: 'target-' + i, orderIndex: i + 1,
    }))
    const q = { ...question, archetypeCode: 'ORAL_CLOZE_READ_ALOUD', items }
    const html = renderToStaticMarkup(React.createElement(ExamScreen, {
      ...props, question: q, ticket: { ...ticket, questions: [q], activeSlotId: null },
      onSelectQuestion() {}, activeQuestionItemId: items.at(-1).id, recording: true,
    }))
    assert.match(html, /data-word-items="true".*data-centered="false"/)
    assert.doesNotMatch(html, /class="task-questions"|class="word-reading"|class="answer-receipt"/)
    const [list, recorder] = html.split('class="answer-column"')
    assert.equal(list.match(/class="word-number"/g)?.length, size)
    assert.equal(list.split('class="vocabulary-list"')[1].match(/<button[^>]*disabled/g)?.length, size)
    assert.ok(recorder.includes(items.at(-1).promptText))
    assert.match(recorder, /practice-mic-orb is-recording/)
  }
})

test('roleplay requires explicit send even after last attempt and locks after send', () => {
  const q = {...question, archetypeCode:'AI_ROLEPLAY', maxReRecordings:1}
  const take = {count:2,reviewing:true,audio:new Blob(['test'])}
  const html = renderToStaticMarkup(React.createElement(ExamScreen,{...props,question:q,recordedTake:take}))
  assert.match(html,/Gửi câu trả lời/)
  assert.doesNotMatch(html,/Ghi lại/)
  assert.equal(recordingPolicy(q,null,1,false,take).remaining,0)
  assert.equal(recordingPolicy(q,null,0,true).remaining,0)
  assert.equal(recordingPolicy(q,null,2,false).remaining,2)
  assert.equal(recordingPolicy({...q,maxReRecordings:0},null,0,false).reviewBeforeSending,false)
})

test('multi-take selection respects playback policy and server locks across reloads', () => {
  const state = { questionItemId: 'a', recordingCount: 2, selectedTakeNumber: 1,
    takes: [1, 2].map(takeNumber => ({ takeNumber, playbackUrl: 'url-' + takeNumber })) }
  const q = { maxReRecordings: 1, recordingStates: [state] }
  const policy = recordingPolicy(q, 'a', 0, true)
  assert.equal(policy.canChoose, true)
  assert.equal(policy.remaining, 0)
  assert.equal(policy.playback, 'url-1')
  const silent = recordingPolicy({ ...q, allowRecordingPlayback: false }, 'a', 0, true)
  assert.deepEqual(silent.takes.map(t => t.playback), [null, null])
  assert.equal(silent.canChoose, true)
  assert.equal(recordingPolicy(q, 'b', 0, false).count, 0)
  state.isFinalized = true
  const sealed = recordingPolicy(q, 'a', 0, true, { count: 2, selectedTakeNumber: 2 })
  assert.equal(sealed.selectedTakeNumber, 1)
  assert.equal(sealed.canChoose, false)
  assert.equal(sealed.remaining, 0)
})

test('custom questionTypeCodes follow archetypeCode presentation rules across STIMULUS_MULTI_ORAL, ORAL_REPRODUCTION, and AI_ROLEPLAY', () => {
  const stimulusItems = [
    { id: 's1', orderIndex: 1, promptText: 'Summarize the main point.' },
    { id: 's2', orderIndex: 2, promptText: 'Explain the speaker stance.' },
  ]
  const customStimulus = {
    ...question,
    questionTypeCode: 'PART2_READING_CUSTOM',
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    allowNotepad: true,
    content: 'Alex: Welcome!\nSam: Glad to join.',
    authoringConfigJson: JSON.stringify({ presentation: { version: 1, textFormat: 'dialogue' } }),
    items: stimulusItems,
  }
  const stimulusHtml = renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props,
    question: customStimulus,
    ticket: { ...ticket, questions: [customStimulus] },
    activeQuestionItemId: 's1',
    onSelectQuestionItem() {},
  }))
  assert.match(stimulusHtml, /data-archetype="STIMULUS_MULTI_ORAL"/)
  assert.match(stimulusHtml, /class="reading-dialogue"/)
  assert.match(stimulusHtml, /<strong>Alex<\/strong>.*<strong>Sam<\/strong>/s)
  assert.match(stimulusHtml, /class="item-hit"/)
  assert.match(stimulusHtml, /class="pen-notes"/)
  assert.match(stimulusHtml, /class="exam-pane-resizer"/)

  const customRepro = {
    ...question,
    questionTypeCode: 'PART4A_REPRO_CUSTOM',
    archetypeCode: 'ORAL_REPRODUCTION',
    content: 'Summarize your earlier essay.',
  }
  const reproHtml = renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props,
    question: customRepro,
    ticket: { ...ticket, questions: [customRepro] },
  }))
  assert.match(reproHtml, /data-kind="ORAL_REPRODUCTION"/)
  assert.match(reproHtml, /data-archetype="ORAL_REPRODUCTION"/)
  assert.match(reproHtml, /data-centered="true"/)
  assert.match(reproHtml, /Bài viết Phần 3 đã được ẩn theo quy chế/)
  assert.doesNotMatch(reproHtml, /annotation-toggle/)

  const customRoleplay = {
    ...question,
    questionTypeCode: 'PART4B_ROLEPLAY_CUSTOM',
    archetypeCode: 'AI_ROLEPLAY',
    content: 'A delayed shipment inquiry.',
    authoringConfigJson: JSON.stringify({
      presentation: { version: 1, studentRole: 'Buyer', examinerRole: 'Support agent', cues: ['Ask for ETA'] },
    }),
  }
  const roleplayHtml = renderToStaticMarkup(React.createElement(ExamScreen, {
    ...props,
    question: customRoleplay,
    ticket: { ...ticket, questions: [customRoleplay] },
    activeFollowUp: { followUpIndex: 1, prompt: 'What is your order number?' },
  }))
  assert.match(roleplayHtml, /data-kind="AI_ROLEPLAY"/)
  assert.match(roleplayHtml, /data-archetype="AI_ROLEPLAY"/)
  for (const text of ['Buyer', 'Support agent', 'A delayed shipment inquiry.', 'Ask for ETA', 'What is your order number?']) {
    assert.ok(roleplayHtml.includes(text), text)
  }
})

test('English outline uses Exam structure and Writing panel without word limits avoids null text', () => {
  const { WritingAnswerPanel } = require('../node_modules/.tmp/test-dist/components/WritingAnswerPanel.js')
  const { readFileSync } = require('node:fs')

  const enHtml = renderToStaticMarkup(React.createElement(ExamLanguageContext.Provider, { value: 'en' },
    React.createElement(ExamScreen, { ...props, ticket: { ...ticket, courseCode: 'PEN401' } })))
  assert.match(enHtml, /Exam structure/)
  assert.doesNotMatch(enHtml, /Exam Structurer/)

  const writingHtml = renderToStaticMarkup(React.createElement(ExamLanguageContext.Provider, { value: 'en' },
    React.createElement(WritingAnswerPanel, {
      value: 'Draft text', authoringConfigJson: null, busy: false, finalizing: false, submitted: false,
      onChange() {}, onSubmit() {},
    })))
  assert.doesNotMatch(writingHtml, /Maximum: null words|Target met/)

  const annotationMenuSource = readFileSync(new URL('../src/features/reading-annotation/AnnotationMenu.tsx', import.meta.url), 'utf8')
  assert.match(annotationMenuSource, /t\('Xong', 'Done'\)/)
  assert.doesNotMatch(annotationMenuSource, />Xong</)
})
