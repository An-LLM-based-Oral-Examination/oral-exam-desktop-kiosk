import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ExamSessionInfo } from '../node_modules/.tmp/test-dist/components/ExamSessionInfo.js'

const state = { sectionId: 'a', allocatedSeconds: 240, carryOverSeconds: 60, sectionOrderIndex: 1 }
function render(seconds, changes = {}) {
  return renderToStaticMarkup(createElement(ExamSessionInfo, {
    ticket: { activeSectionId: 'a', sectionStates: [{ ...state, ...changes }] },
    hasSections: true, sharedSectionClock: true, examRemainingSeconds: 900,
    sectionRemainingSeconds: seconds, scale: 110, onTextScale() {},
  }))
}

test('part countdown accounts for carryover, thresholds and actual deadline', () => {
  for (const [remaining, tone, percent] of [[360,'normal',100],[150,'warning',50],[60,'warning',20],[30,'urgent',10],[0,'urgent',0]]) {
    const html = render(remaining)
    assert.match(html, new RegExp('data-tone="' + tone + '"'))
    assert.match(html, new RegExp('aria-valuenow="' + percent + '"'))
  }
  assert.match(render(120, { startedAt: '2026-01-01T10:00Z', deadlineUtc: '2026-01-01T10:04Z' }), /aria-valuenow="50"/)
})

test('font popup offers five percentages, with only the current scale selected', () => {
  const html = render(300)
  assert.match(html, /aria-label="Cỡ chữ 110%"/)
  assert.doesNotMatch(html, /<strong>Cỡ chữ<\/strong>/)
  assert.match(html, /aria-label="Cỡ chữ"/)
  for (const level of [80,90,100,110,120]) {
    assert.ok(html.includes('aria-pressed="' + (level === 110) + '">' + level + '%'))
  }
})
