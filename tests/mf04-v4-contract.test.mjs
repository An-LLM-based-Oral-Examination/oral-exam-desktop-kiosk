import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApiClient,
  ApiProblemError,
  isAudioPlayLimitExceededError,
  isSlotLockedError,
  isStaleDraftVersionError,
  isUnansweredSectionError,
  isUnansweredSlotError,
} from '../node_modules/.tmp/test-dist/services/api.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function slotState(overrides = {}) {
  return {
    slotStateId: 'slot-state-1',
    sectionStateId: 'section-state-1',
    slotId: 'slot-1',
    sectionId: 'section-1',
    slotOrderInSection: 1,
    status: 'IN_PROGRESS',
    allocatedSeconds: 300,
    carryOverSeconds: 0,
    startedAt: '2026-12-02T06:00:00Z',
    deadlineUtc: '2026-12-02T06:05:00Z',
    completedAt: null,
    completionReason: null,
    unusedSecondsCarriedOut: 0,
    remainingSeconds: 300,
    audioPlayCount: 0,
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    lastAudioPlayedAt: null,
    ...overrides,
  }
}

test('MF-04 v4.1 parses slot, item, writing draft, and private media contracts additively', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => jsonResponse({
    id: 'ticket-1', shiftId: 'shift-1', shiftName: 'Ca 1', roomLab: 'Lab 1',
    startTime: '2026-12-02T06:00:00Z', endTime: '2026-12-02T07:00:00Z',
    shiftStatus: 'ReadyToTest', sessionTitle: 'PEN401', studentId: 'student-1',
    seatNumber: 1, status: 'IN_PROGRESS', examSetId: 'set-1', examSetCode: 'PEN401',
    examInputMode: 'VoiceOnly', transcriptBufferSeconds: 0, hasFollowUp: false,
    maxFollowUpQuestions: 0, serverUtcNow: '2026-12-02T06:00:00Z',
    activeSectionId: 'section-1', activeSlotId: 'slot-1',
    activeSlotDeadlineUtc: '2026-12-02T06:05:00Z', activeSlotRemainingSeconds: 300,
    sections: [{
      sectionId: 'section-1', orderIndex: 1, title: 'Writing', description: null,
      durationMinutes: 30, hasStrictSlotTimers: true, allowSlotCarryOver: false,
      questionIds: ['question-1'], slotIds: ['slot-1'],
    }],
    sectionStates: [], slotStates: [slotState()],
    mediaPreCache: [{
      questionId: 'question-1', questionItemId: null, mediaKind: 'STIMULUS_AUDIO',
      objectKey: 'exam-media/track.mp3', downloadUrl: 'https://example.r2.cloudflarestorage.com/track',
      expiresAt: '2026-12-02T06:05:00Z',
    }],
    questions: [{
      questionId: 'question-1', orderIndex: 1, title: 'Essay', content: 'Write an essay',
      bloomLevel: 'Apply', difficulty: 'medium', imageUrl: null, imageDescription: null,
      structureSlotId: 'slot-1', sectionId: 'section-1', archetypeCode: 'TEXT_WRITING',
      gradingMode: 'TEXT_RUBRIC', durationSeconds: 300, allowNotepad: true,
      items: [{
        id: 'item-1', orderIndex: 1, promptText: 'Prompt', internalWeight: 1,
        promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null,
      }],
      savedWritingDraft: {
        submissionId: 'submission-1', questionId: 'question-1', questionItemId: null,
        writtenAnswerText: 'Draft', draftVersion: 2, savedAt: '2026-12-02T06:01:00Z',
      },
    }],
  })

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.activeSlotId, 'slot-1')
    assert.equal(ticket.sections[0].hasStrictSlotTimers, true)
    assert.equal(ticket.slotStates[0].remainingAudioPlays, 2)
    assert.equal(ticket.mediaPreCache[0].objectKey, 'exam-media/track.mp3')
    assert.equal(ticket.questions[0].gradingMode, 'TEXT_RUBRIC')
    assert.equal(ticket.questions[0].items[0].id, 'item-1')
    assert.equal(ticket.questions[0].savedWritingDraft.draftVersion, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('MF-04 v4.1 client calls slot, play, writing, and media endpoints with exact payloads', async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url)
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : null })
    if (path.endsWith('/slots/slot-1/complete')) return jsonResponse({
      ticketId: 'ticket-1', completedSlot: slotState({ status: 'COMPLETED' }), nextSlot: null,
      unusedSecondsCarriedOver: 0, activeSlotId: null, activeSectionId: 'section-1',
      allSlotsInSectionFinished: true, serverUtcNow: '2026-12-02T06:05:00Z',
      sectionStates: [], slotStates: [],
    })
    if (path.endsWith('/slots/slot-1/consume-audio-play')) return jsonResponse({
      ticketId: 'ticket-1', slotId: 'slot-1', audioPlayCount: 1, maxAudioPlays: 2,
      remainingAudioPlays: 1, lastAudioPlayedAt: '2026-12-02T06:01:00Z',
    })
    if (path.endsWith('/questions/question-1/writing-draft')) return jsonResponse({
      submissionId: 'submission-1', ticketId: 'ticket-1', questionId: 'question-1',
      questionItemId: null, draftVersion: 3, wordCount: 2,
      savedAt: '2026-12-02T06:02:00Z', idempotentReplay: false,
    })
    return jsonResponse({
      ticketId: 'ticket-1', serverUtcNow: '2026-12-02T06:02:00Z', mediaPreCache: [],
    })
  }

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    await client.completeSlot('ticket-1', 'slot-1', { reason: 'MANUAL_NEXT', confirmUnanswered: true })
    await client.consumeSlotAudioPlay('ticket-1', 'slot-1', 'attempt-1')
    await client.saveWritingDraft('ticket-1', 'question-1', {
      questionItemId: null, writtenAnswerText: 'My answer', draftVersion: 3,
      timeSpentSeconds: 30, contentHash: 'abc123',
    })
    await client.refreshMediaUrls('ticket-1')

    assert.deepEqual(calls.map((call) => call.method), ['POST', 'POST', 'PUT', 'POST'])
    assert.deepEqual(calls[0].body, { reason: 'MANUAL_NEXT', confirmUnanswered: true })
    assert.deepEqual(calls[1].body, { clientAttemptId: 'attempt-1' })
    assert.equal(calls[2].body.writtenAnswerText, 'My answer')
    assert.deepEqual(calls[3].body, {})
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('DEF-003 retries an unacknowledged play with the same UUID and rotates it after success or rejection', async (t) => {
  const ids = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    ids.push(JSON.parse(init.body).clientAttemptId)
    if (ids.length === 1) throw new TypeError('Response lost after commit')
    if (ids.length === 3) return jsonResponse({ detail: 'Play limit exceeded' }, 409)
    return jsonResponse({
      ticketId: 't1', slotId: 's1', audioPlayCount: 2, maxAudioPlays: 2,
      remainingAudioPlays: 0, lastAudioPlayedAt: '2026-12-14T06:01:00Z',
    })
  })
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  const play = () => client.consumeSlotAudioPlay('t1', 's1')
  await assert.rejects(play(), TypeError)
  assert.equal((await play()).remainingAudioPlays, 0)
  await assert.rejects(play(), (error) => error.status === 409)
  await play()
  assert.equal(ids.length, 4)
  for (const id of ids) assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i)
  assert.equal(ids[1], ids[0])
  assert.equal(new Set(ids).size, 3)
})

test('DEF-003 keeps the same attempt through a lost response and a rate-limited retry', async (t) => {
  const ids = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    ids.push(JSON.parse(init.body).clientAttemptId)
    if (ids.length === 1) throw new TypeError('Response lost after commit')
    if (ids.length === 2) return jsonResponse({ detail: 'Too many requests' }, 429)
    return jsonResponse({
      ticketId: 't1', slotId: 's1', audioPlayCount: 1, maxAudioPlays: 2,
      remainingAudioPlays: 1, lastAudioPlayedAt: '2026-12-14T06:01:00Z',
    })
  })
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  const play = () => client.consumeSlotAudioPlay('t1', 's1')
  await assert.rejects(play(), TypeError)
  await assert.rejects(play(), (error) => error.status === 429)
  assert.equal((await play()).remainingAudioPlays, 1)
  assert.ok(ids[0])
  assert.deepEqual(ids, [ids[0], ids[0], ids[0]])
})

test('DEF-003 never shares an unresolved attempt across slots, tickets or login sessions', async (t) => {
  const ids = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    ids.push(JSON.parse(init.body).clientAttemptId)
    throw new TypeError('Response lost')
  })
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  await assert.rejects(client.consumeSlotAudioPlay('t1', 's1'), TypeError)
  await assert.rejects(client.consumeSlotAudioPlay('t1', 's2'), TypeError)
  await assert.rejects(client.consumeSlotAudioPlay('t2', 's2'), TypeError)
  client.clearSession()
  await assert.rejects(client.consumeSlotAudioPlay('t2', 's2'), TypeError)
  assert.equal(new Set(ids).size, 4)
})

test('DEF-003 rejects concurrent plays and an acknowledgement from a cleared session', async (t) => {
  let deliver
  const request = t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { deliver = resolve }))
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  const first = client.consumeSlotAudioPlay('t1', 's1')
  await assert.rejects(client.consumeSlotAudioPlay('t1', 's1'), /Đang xác nhận/)
  assert.equal(request.mock.callCount(), 1)
  client.clearSession()
  deliver(jsonResponse({
    ticketId: 't1', slotId: 's1', audioPlayCount: 1, maxAudioPlays: 2,
    remainingAudioPlays: 1, lastAudioPlayedAt: '2026-12-14T06:01:00Z',
  }))
  await assert.rejects(first, /Phiên thi đã thay đổi/)
})

test('MF-04 v4.1 keeps writing audio nullable and classifies new 409 business conflicts', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => jsonResponse({
    submissionId: 'submission-1', ticketId: 'ticket-1', questionId: 'question-1',
    questionItemId: null, followUpIndex: 0, audioObjectKey: null, audioHashSha256: null,
    status: 'RECORDED', writtenAnswerText: 'Essay', canRequestFollowUp: false,
  })

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const result = await client.submitQuestionAnswer('ticket-1', 'question-1', {
      followUpIndex: 0, parentSubmissionId: null, questionItemId: null,
      audioObjectKey: null, audioHashSha256: null, initialVoiceTranscript: null,
      transcriptWhisper: '', timestampsWhisper: null, writtenAnswerText: 'Essay',
      draftVersion: 1, timeSpentSeconds: 10, isManuallyEdited: false,
    })
    assert.equal(result.audioObjectKey, null)
    assert.equal(result.audioHashSha256, null)
  } finally {
    globalThis.fetch = originalFetch
  }

  const conflict = (code) => new ApiProblemError({ status: 409, errorCode: code }, 409)
  assert.equal(isSlotLockedError(conflict('SLOT_LOCKED')), true)
  assert.equal(isAudioPlayLimitExceededError(conflict('AUDIO_PLAY_LIMIT_EXCEEDED')), true)
  assert.equal(isStaleDraftVersionError(conflict('STALE_DRAFT_VERSION')), true)
  assert.equal(isUnansweredSectionError(conflict('UNANSWERED_QUESTIONS_IN_SECTION')), true)
  assert.equal(isUnansweredSlotError(conflict('UNANSWERED_QUESTIONS_IN_SLOT')), true)
})
test('aborted play confirmation preserves the attempt until a definitive answer', async (t) => {
  const ids = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    ids.push(JSON.parse(init.body).clientAttemptId)
    throw new DOMException('Interrupted', 'AbortError')
  })
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  for (let i = 0; i < 2; i++) await assert.rejects(client.consumeSlotAudioPlay('t1', 's1'))
  assert.equal(ids.length, 2)
  assert.equal(ids[0], ids[1])
})
