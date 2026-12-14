import assert from 'node:assert/strict'
import test from 'node:test'
import { startEvidenceAudioRecorder, recordingAnswerScopeKey } from '../node_modules/.tmp/test-dist/services/evidence-audio-recorder.js'

const metadata = {
  captureId: 'capture-a', ticketId: 'ticket-a', studentId: 'student-a', shiftId: 'shift-a',
  deviceId: 'device-a', questionId: 'question-a', questionItemId: 'item-a', sectionId: 'section-a',
  slotId: 'slot-a', followUpIndex: 0, parentSubmissionId: null, followUpPrompt: null,
  startedAtUtc: '2026-12-12T00:00:00Z', mimeType: 'audio/webm',
}
function fixture({ gate = Promise.resolve(), stopGate = Promise.resolve(), appendFails = false, emitsStop = true } = {}) {
  const stored = []
  let state = 'RECORDING'
  let pending = Promise.resolve()
  let stopCalls = 0
  const writer = {
    metadata,
    append(chunk) {
      pending = pending.then(async () => {
        await gate
        if (appendFails) throw new Error('Disk full')
        stored.push(await chunk.text())
      })
      void pending.catch(() => undefined)
      return pending
    },
    flush: () => pending,
    async stop() { await pending; await stopGate; state = 'STOPPED' },
    async preserveInterrupted() { await pending; state = 'RECORDING' },
  }
  const recorder = {
    state: 'inactive', ondataavailable: null, onerror: null, onstop: null,
    start() { this.state = 'recording' },
    stop() {
      stopCalls++
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['last chunk']) })
      if (emitsStop) this.onstop?.()
    },
  }
  const repository = { createCapture: async (scope) => { writer.metadata = scope; return writer } }
  const options = { stream: {}, metadata, repository, createRecorder: () => recorder }
  return { options, recorder, stored, state: () => state, stopCalls: () => stopCalls }
}

test('capture manifest must persist before the microphone starts; failed storage cannot be bypassed', async () => {
  let started = false
  await assert.rejects(startEvidenceAudioRecorder({ stream: {}, metadata,
    repository: { createCapture: async () => { throw new Error('No durable storage') } },
    createRecorder() { started = true },
  }), /Chưa bắt đầu thu âm/)
  assert.equal(started, false)
})

test('a scope that expires during manifest persistence never starts recording for the previous slot', async () => {
  let release
  const f = fixture()
  const storedWriter = await f.options.repository.createCapture(metadata)
  let current = true
  let started = false
  const start = startEvidenceAudioRecorder({ ...f.options,
    repository: { createCapture: () => new Promise((resolve) => { release = () => resolve(storedWriter) }) },
    canStart: () => current,
    createRecorder() { started = true; return f.recorder },
  })
  current = false
  release()
  await assert.rejects(start, /Câu hỏi đã chuyển/)
  assert.equal(started, false)
})

test('the same question still cannot start while slot, section or final submission transition is pending', async () => {
  for (const transition of ['slot', 'section', 'submit']) {
    const f = fixture()
    let release
    const writer = await f.options.repository.createCapture(metadata)
    let transitioning = false
    let starts = 0
    const pending = startEvidenceAudioRecorder({ ...f.options,
      repository: { createCapture: () => new Promise((resolve) => { release = () => resolve(writer) }) },
      canStart: () => !transitioning,
      createRecorder() { starts++; return f.recorder },
    })
    transitioning = true
    release()
    await assert.rejects(pending, /Câu hỏi đã chuyển/, transition)
    assert.equal(starts, 0, transition)
  }
})

test('answer scope distinguishes item, question, follow-up and section even without slot runtime', () => {
  const original = { ...metadata, slotId: null }
  const key = recordingAnswerScopeKey(original)
  for (const delta of [{ questionId: 'other-question' }, { questionItemId: 'other-item' },
    { sectionId: 'other-section' }, { followUpIndex: 1 }, { ticketId: 'other-ticket' }]) {
    assert.notEqual(recordingAnswerScopeKey({ ...original, ...delta }), key)
  }
})

test('normal stop returns the full audio only after the final emitted chunk has committed', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const f = fixture({ gate })
  const session = await startEvidenceAudioRecorder(f.options)
  f.recorder.ondataavailable({ data: new Blob(['first chunk']) })
  const result = session.stop()
  assert.equal(session.stop(), result, 'double stop shares one result')
  let settled = false
  void result.then(() => { settled = true })
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(settled, false)
  assert.equal(f.state(), 'RECORDING')
  release()
  assert.equal(await (await result).text(), 'first chunklast chunk')
  assert.deepEqual(f.stored, ['first chunk', 'last chunk'])
  assert.equal(f.state(), 'STOPPED')
  assert.equal(f.stopCalls(), 1)
})

test('interrupted recording stays evidence-only and can never return a Blob to answer submission', async () => {
  const f = fixture()
  const session = await startEvidenceAudioRecorder(f.options)
  f.recorder.ondataavailable({ data: new Blob(['interrupted prefix']) })
  session.interrupt()
  await assert.rejects(session.stop(), /không tự nộp/)
  assert.equal(f.state(), 'RECORDING')
  assert.deepEqual(f.stored, ['interrupted prefix', 'last chunk'])
})

test('interrupt during final chunk commit or manifest seal never returns an answer and retains interruption marker', async () => {
  for (const boundary of ['flush', 'seal']) {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const f = fixture(boundary === 'flush' ? { gate } : { stopGate: gate })
    const session = await startEvidenceAudioRecorder(f.options)
    const result = session.stop()
    await new Promise((resolve) => setTimeout(resolve, 5))
    session.interrupt()
    release()
    await assert.rejects(result, /không tự nộp/, boundary)
    assert.equal(f.state(), 'RECORDING', boundary)
  }
})

test('chunk write failure stops recording, reports one failure and never seals an ordinary answer', async () => {
  const f = fixture({ appendFails: true })
  let failures = 0
  const session = await startEvidenceAudioRecorder({ ...f.options, onFailure: () => { failures++ } })
  f.recorder.ondataavailable({ data: new Blob(['cannot commit']) })
  await new Promise((resolve) => setTimeout(resolve, 5))
  await assert.rejects(session.stop(), /không tự nộp/)
  assert.equal(f.recorder.state, 'inactive')
  assert.equal(f.state(), 'RECORDING')
  assert.equal(failures, 1)
})

test('missing final stop event is evidence-only rather than submitting a truncated buffer after timeout', async () => {
  const f = fixture({ emitsStop: false })
  const session = await startEvidenceAudioRecorder({ ...f.options, stopTimeoutMs: 10 })
  await assert.rejects(session.stop(), /không tự nộp/)
  assert.equal(f.state(), 'RECORDING')
})

test('late data from a previous capture remains bound to its own evidence writer', async () => {
  const a = fixture()
  const b = fixture()
  const old = await startEvidenceAudioRecorder(a.options)
  old.interrupt()
  await assert.rejects(old.stop())
  const next = await startEvidenceAudioRecorder({ ...b.options, metadata: { ...metadata, captureId: 'capture-b' } })
  a.recorder.ondataavailable({ data: new Blob(['late old chunk']) })
  await next.stop()
  assert.deepEqual(b.stored, ['last chunk'])
})
