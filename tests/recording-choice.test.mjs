import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const require = createRequire(import.meta.url)
const { RecordingReview } = require('../node_modules/.tmp/test-dist/components/RecordingReview.js')
const { recordingPolicy } = require('../node_modules/.tmp/test-dist/utils/recording-policy.js')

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
