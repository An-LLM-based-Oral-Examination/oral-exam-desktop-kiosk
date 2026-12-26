import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ExamScreen } from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'
import { SectionReview, sectionEntries } from '../node_modules/.tmp/test-dist/components/SectionNavigation.js'

const question = { questionId: 'q', sectionId: 'part', structureSlotId: 'reading', orderIndex: 1,
  questionTypeCode: 'READING_MULTI_ORAL', title: 'Read', content: 'Text', items: [
    { id: 'a', orderIndex: 1, promptText: 'First' }, { id: 'b', orderIndex: 2, promptText: 'Second' },
  ] }
const another = { questionId: 'next', sectionId: 'part', structureSlotId: 'listening', orderIndex: 2 }
const ticket = { id: 't', activeSectionId: 'part',
  sections: [{ sectionId: 'part', orderIndex: 1, slotIds: ['reading', 'listening'] }],
  sectionStates: [{ sectionId: 'part', sectionOrderIndex: 1, status: 'IN_PROGRESS' }],
  questions: [question, another, { ...another, sectionId: 'locked', questionId: 'other' }] }

function render(extra) {
  return renderToStaticMarkup(createElement(ExamScreen, {
    ticket, question, questionIndex: 0, completedMainIds: [], remainingSeconds: 300, initialTranscript: '', transcript: '',
    activeQuestionItemId: 'a', submittedQuestionItemIds: ['a'], onSelectQuestion() {}, onAdvanceSection() {}, ...extra,
  }))
}

test('shared clock offers only active section entries, with read-only review of saved items', () => {
  const html = render()
  assert.match(html, /class="exam-navigation"[\s\S]*class="task-tabs"[\s\S]*class="section-clock"/)
  assert.match(html, /aria-expanded="false" aria-label="Hiện tất cả câu hỏi"/)
  assert.doesNotMatch(html, /section-completion-bar|>Second</)
  assert.match(html, /Bài 2, 0\/1 câu đã lưu/)
  assert.doesNotMatch(html, /Bài 3,|Thời gian Bài|Sang Bài kế tiếp/)
  assert.match(html, /aria-label="Câu 1, đã lưu"/)
  assert.doesNotMatch(html, /class="task-questions"|Not started|Chưa làm|class="answer-receipt"/)
  assert.match(html, /class="item-question" data-saved="true"/)
  assert.match(render({ activeQuestionItemId: 'b' }), /aria-label="Câu 2"/)
  assert.doesNotMatch(render({ question: another, questionIndex: 1, activeQuestionItemId: null }), /class="task-questions"/)
  assert.doesNotMatch(html, /<button[^>]+aria-label="Bài 2, 0\/1 câu đã lưu"[^>]*disabled/)
  for (const state of ['recording', 'transcribing', 'generatingFollowUp']) {
    const blocked = render({ [state]: true })
    assert.match(blocked, /<button[^>]+aria-label="Bài 2, 0\/1 câu đã lưu"[^>]*disabled/)
    assert.match(blocked, /class="section-advance-btn"[^>]*disabled/)
  }
})

test('confirmation counts unanswered item numbers in the same order as navigation', () => {
  const entries = sectionEntries([another, question], [], new Set(['a']))
  const html = renderToStaticMarkup(createElement(SectionReview, { entries }))
  assert.match(html, /Bài 1<\/span> Câu 2/)
  assert.match(html, /Bài 2<\/span> Câu 1/)
  assert.match(html, /Khi hoàn thành, bạn sẽ không thể quay lại\./)
  assert.doesNotMatch(html, /Đã trả lời|ghi chú/)
  const done = renderToStaticMarkup(createElement(SectionReview, { entries: entries.map(entry => ({ ...entry, saved: true })) }))
  assert.doesNotMatch(done, /Câu chưa trả lời/)
})

test('saving the third item first keeps its local number and leaves the first two unanswered', () => {
  const reading = { ...question, items: [...question.items, { id: 'c', orderIndex: 3, promptText: 'Third' }] }
  const html = render({ question: reading, ticket: { ...ticket, questions: [reading, another] },
    activeQuestionItemId: 'c', submittedQuestionItemIds: ['c'] })
  assert.match(html, /Bài 1, 1\/3 câu đã lưu/)
  assert.match(html, /aria-label="Câu 3, đã lưu" aria-current="step"/)
  const entries = sectionEntries([reading, another], [], new Set(['c']))
  const review = renderToStaticMarkup(createElement(SectionReview, { entries }))
  assert.match(review, /Bài 1<\/span> Câu 1, 2<\/div>/)
})

import { ExamLanguageContext } from '../node_modules/.tmp/test-dist/i18n/exam.js'

test('question cards replace item tabs by archetype regardless of part number', () => {
  for (const kind of ['READING_MULTI_ORAL', 'LISTENING_SPEAKING', 'CUE_CARD_MULTI']) {
    const q = { ...question, questionTypeCode: kind }
    const html = render({ question: q, ticket: { ...ticket, questions: [q, another] } })
    assert.equal(html.includes('class="task-questions"'), kind === 'CUE_CARD_MULTI')
    assert.match(html, /class="item-hit"/)
  }
})

test('SectionReview separates pending-confirmation takes from unanswered items without forbidden strings', () => {
  const entries = sectionEntries(
    [question, another],
    [],
    new Set(['a']),
    ['reading', 'listening'],
    (questionId, itemId) => questionId === 'q' && itemId === 'b',
  )
  const htmlVi = renderToStaticMarkup(createElement(SectionReview, { entries }))
  assert.match(htmlVi, /Câu chờ xác nhận[\s\S]*Bài 1<\/span> Câu 2/)
  assert.match(htmlVi, /Câu chưa trả lời[\s\S]*Bài 2<\/span> Câu 1/)
  assert.doesNotMatch(htmlVi, /Câu chưa trả lời[\s\S]*Bài 1/)
  assert.doesNotMatch(htmlVi, /Đã trả lời|ghi chú/)

  const htmlEn = renderToStaticMarkup(createElement(ExamLanguageContext.Provider, { value: 'en' },
    createElement(SectionReview, { entries })))
  assert.match(htmlEn, /Pending confirmation[\s\S]*Task 1<\/span> Question 2/)
  assert.match(htmlEn, /Unanswered questions[\s\S]*Task 2<\/span> Question 1/)

  const savedPending = entries.map(entry => ({ ...entry, saved: true }))
  const htmlSaved = renderToStaticMarkup(createElement(SectionReview, { entries: savedPending }))
  assert.doesNotMatch(htmlSaved, /Câu chờ xác nhận|Câu chưa trả lời/)
})

test('a locally confirmed take awaiting sync is neither blank nor awaiting selection', () => {
  const entries = sectionEntries([question], [], new Set(['a']), [], undefined, (_, item) => item === 'b')
  const html = renderToStaticMarkup(createElement(SectionReview, { entries }))
  assert.match(html, /chờ đồng bộ[\s\S]*Câu 2/)
  assert.doesNotMatch(html, /Câu chờ xác nhận|Câu chưa trả lời/)
  assert.equal(entries[1].saved, false)
})
