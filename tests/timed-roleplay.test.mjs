import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { VoiceGate, captionAt, restoredReply } = require('../node_modules/.tmp/test-dist/utils/roleplay-turn.js')
const { recordingPolicy } = require('../node_modules/.tmp/test-dist/utils/recording-policy.js')
const { resolveQuestionPolicy } = require('../node_modules/.tmp/test-dist/utils/question-policy.js')
const { ApiClient } = require('../node_modules/.tmp/test-dist/services/api.js')
const q = { questionId: 'q', archetypeCode: 'AI_ROLEPLAY', roleplayResponseMode: 'AUDIO_ONLY',
  inputMode: 'VoiceWithTranscriptEdit', maxReRecordings: 2, maxFollowUpQuestions: 1, hasFollowUp: true }

test('timed dialogue ignores initial silence and clicks, joins pauses <3s and stops once', () => {
  const gate = new VoiceGate()
  assert.equal(gate.sample(0, 10000).stop, false)
  assert.equal(gate.sample(0.1, 10001).start, false)
  assert.equal(gate.sample(0, 10020).silence, 0)
  assert.equal(gate.sample(0, 30000).stop, false)
  assert.equal(gate.sample(0.1, 31000).start, false)
  assert.equal(gate.sample(0.1, 31080).start, true)
  assert.equal(gate.sample(0, 33980).stop, false)
  assert.equal(gate.sample(0.1, 34000).silence, 0)
  for (let i = 34001; i <= 129000; i += 1000) assert.equal(gate.sample(0.1, i).stop, false)
  assert.equal(gate.sample(0, 131001).stop, true)
  assert.equal(gate.sample(0, 131002).stop, false)
})

test('timed dialogue resets at 2.9 seconds and ends once at the next full 3 seconds', () => {
  const gate = new VoiceGate()
  gate.sample(0.12, 0)
  assert.equal(gate.sample(0.12, 80).start, true)
  assert.equal(gate.sample(0, 2980).stop, false)
  assert.deepEqual(gate.sample(0.12, 2981), { start: false, stop: false, silence: 0 })
  assert.equal(gate.sample(0, 5980).stop, false)
  assert.equal(gate.sample(0, 5981).stop, true)
  assert.equal(gate.sample(0.12, 5982).start, false)
})

test('new dialogue is VoiceOnly and single capture without changing legacy limits', () => {
  const legacy = { ...q, roleplayResponseMode: undefined }
  assert.equal(resolveQuestionPolicy(q, {}).inputMode, 'VoiceOnly')
  assert.equal(resolveQuestionPolicy(q, {}).maxFollowUpQuestions, Infinity)
  assert.equal(resolveQuestionPolicy(legacy, {}).maxFollowUpQuestions, 1)
  for (const i of [0, 1, 6, 50]) {
    const p = recordingPolicy(q, null, i, false)
    assert.equal(p.remaining, 1)
    assert.equal(p.reviewBeforeSending, false)
    assert.equal(p.nextLocalCount, undefined)
    assert.equal(recordingPolicy(legacy, null, i, false).remaining, 3)
  }
})

test('restore redacted generated audio only, never reopen finished or processing responses', () => {
  const row = { submissionId: 'last', followUpIndex: 18, followUpGenerationStatus: 'GENERATED',
    generatedFollowUpPrompt: 'do not show', roleplayPlaybackState: 'COMPLETED' }
  const active = restoredReply(q, row)
  assert.equal(active.prompt, '')
  assert.equal(active.followUpIndex, 19)
  assert.equal(active.roleplayPlaybackState, 'COMPLETED')
  assert.equal(restoredReply({ ...q, roleplayFinished: true }, row), undefined)
  assert.equal(restoredReply(q, { ...row, followUpGenerationStatus: 'PROCESSING' }), undefined)
  assert.equal(restoredReply({ ...q, roleplayResponseMode: 'TEXT_ONLY' }, row).prompt, 'do not show')
})

test('captions reveal words in order and keep the final text intact', () => {
  const text = 'Hello, your order is ready.'
  assert.equal(captionAt(text, 0), '')
  assert.equal(captionAt(text, .1), 'Hello, ')
  assert.equal(captionAt(text, 1), text)
})

test('dialogue API binds playback and finish to the exact ticket, response and question', async t => {
  const api = new ApiClient({ baseUrl: 'http://localhost/api/v1' })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.body])
    return Response.json({ audioBase64:'AQI=',contentType:'audio/wav',playbackState:'NOT_PLAYED' })
  })
  assert.equal((await api.roleplayAudio('a', 'b')).playbackState, 'NOT_PLAYED')
  await api.roleplayPlayback('a', 'b', 'PLAYING')
  await api.roleplayPlayback('a', 'b', 'COMPLETED')
  await api.finishRoleplay('a', 'q')
  assert.ok(calls.every(([url, method]) => url.includes('/tickets/a/') && method === 'POST'))
  assert.match(calls[0][0], /submissions\/b\/roleplay-audio$/)
  assert.deepEqual(calls.slice(1, 3).map(c => JSON.parse(c[2]).playbackState), ['PLAYING', 'COMPLETED'])
  assert.match(calls[3][0], /questions\/q\/finish-roleplay$/)
})
