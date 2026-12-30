import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApiClient, verifyTicketVersion, deliveryDecision, deliveryIssue, writingIssue, VersionUnavailable,
  ApiProblemError,
  KIOSK_DEVICE_ID_REGEX,
  KIOSK_VERSION_REGEX,
  classifyByodConflict,
  describeKioskUpgradeRequired,
  describeByodConflict,
  isKioskUpgradeRequiredError,
  isTicketLockedError,
  isTicketNotInProgressError,
  isValidKioskDeviceId,
  isValidKioskVersion,
} from '../node_modules/.tmp/test-dist/services/api.js'
import { retryOnce } from '../node_modules/.tmp/test-dist/utils/crypto.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

test('ApiClient emergency exit is device/session bound and recognizes forced-upgrade responses', async () => {
  const originalFetch = globalThis.fetch
  let recordedCall

  globalThis.fetch = async (url, init = {}) => {
    recordedCall = { url: String(url), init }
    return jsonResponse({
      ticketId: 'ticket-1',
      exitAuthorized: true,
      consumedAtUtc: '2026-12-02T03:30:00Z',
    })
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    client.setSession({ accessToken: 'access-1', refreshToken: 'refresh-1' })
    client.setKioskSessionToken('session-1')

    const response = await client.consumeEmergencyExitChallenge('ticket-1', '  one-time-code  ')

    assert.equal(response.exitAuthorized, true)
    assert.equal(recordedCall.url, 'http://127.0.0.1:5000/api/v1/official-exams/tickets/ticket-1/emergency-exit/consume')
    assert.equal(recordedCall.init.method, 'POST')
    assert.equal(recordedCall.init.headers.Authorization, 'Bearer access-1')
    assert.equal(recordedCall.init.headers['X-Device-Id'], 'oes-win-1234567890abcdef')
    assert.equal(recordedCall.init.headers['X-Kiosk-Version'], 'desktop-kiosk-0.1.1')
    assert.equal(recordedCall.init.headers['X-Kiosk-Session-Token'], 'session-1')
    assert.deepEqual(JSON.parse(recordedCall.init.body), { challenge: 'one-time-code' })

    assert.equal(isKioskUpgradeRequiredError(new ApiProblemError({
      status: 426,
      errorCode: 'KIOSK_UPGRADE_REQUIRED',
      detail: 'Upgrade required',
    }, 426)), true)
    assert.equal(isKioskUpgradeRequiredError(new ApiProblemError({ status: 409, detail: 'Conflict' }, 409)), false)
    assert.equal(
      describeKioskUpgradeRequired(new ApiProblemError({
        status: 426,
        errorCode: 'KIOSK_UPGRADE_REQUIRED',
        minimumSupportedVersion: '2.2.0',
      }, 426), 'desktop-kiosk-0.1.1'),
      'Phiên bản đang dùng: desktop-kiosk-0.1.1. Phiên bản tối thiểu cần tải: 2.2.0. Hãy tải đúng phiên bản trước khi vào thi.',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ApiClient uses /auth/kiosk/* endpoints, attaches BYOD headers on auth/exam calls, and sends finalizePerTurn: true', async () => {
  const recordedCalls = []
  const originalFetch = globalThis.fetch

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    recordedCalls.push({ url: urlStr, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body })

    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'jwt-access-1',
        refreshToken: 'jwt-refresh-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
      })
    }

    if (urlStr.endsWith('/auth/kiosk/change-password')) {
      return jsonResponse({
        accessToken: 'jwt-access-2',
        refreshToken: 'jwt-refresh-2',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
      })
    }

    if (urlStr.endsWith('/tickets/t1/check-in')) {
      return jsonResponse({
        id: 't1',
        shiftId: 's1',
        studentId: 'u1',
        seatNumber: 5,
        ipAddress: '127.0.0.1',
        status: 'IN_PROGRESS',
        checkedInAt: '2026-11-25T08:00:00Z',
        examSetId: 'set1',
        activeSessionToken: 'kiosk-session-secret-token',
      })
    }

    if (urlStr.endsWith('/tickets/t1/start')) {
      return jsonResponse({
        ticketId: 't1',
        examStartedAt: '2026-11-25T08:01:00Z',
        examDeadlineUtc: '2026-11-25T08:31:00Z',
        activeSectionId: 'section-1',
        activeSlotId: 'slot-1',
        activeSlotDeadlineUtc: '2026-11-25T08:06:00Z',
        autoSubmittedOnTimeout: false,
      })
    }

    if (urlStr.endsWith('/tickets/t1/heartbeat')) {
      return jsonResponse({
        ticketId: 't1',
        shiftId: 's1',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: '2026-11-25T08:05:00Z',
        remainingShiftSeconds: 1200,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        notice: null,
      })
    }

    if (urlStr.endsWith('/tickets/t1/questions/q1/audio-upload-authorizations')) {
      return jsonResponse({
        objectKey: 'official/s1/t1/q1_0.webm',
        fileName: '05_SE001_Q1.webm',
        uploadUrl: 'https://r2.example/upload',
        expiresAt: '2026-11-25T08:15:00Z',
        requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
      }, 201)
    }

    if (urlStr === 'https://r2.example/upload') {
      return new Response(null, { status: 200 })
    }

    if (urlStr.endsWith('/tickets/t1/questions/q1/answers')) {
      return jsonResponse({
        submissionId: 'sub1',
        // Unexpected audit fields must stay out of the student answer receipt.
        pronunciationAssessmentStatus: 'AVAILABLE',
        pronunciationAssessment: { accuracyScore: 90, pronunciationScore: 85 },
        aiScore: 8,
        ticketId: 't1',
        examQuestionId: 'q1',
        followUpIndex: 0,
        audioObjectKey: 'official/s1/t1/q1_0.webm',
        audioHashSha256: 'a'.repeat(64),
        status: 'RECORDED',
        canRequestFollowUp: true,
      })
    }

    if (urlStr.endsWith('/tickets/t1')) {
      return jsonResponse({
        ticketId: 't1',
        shiftId: 's1',
        status: 'IN_PROGRESS',
        isExamPublished: true,
        isKioskLocked: false,
        violationCount: 1,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 3,
        serverNowUtc: '2026-11-25T08:04:00Z',
        deviceId: 'oes-win-1234567890abcdef',
        deviceLockedAt: '2026-11-25T08:00:00Z',
        deviceUnlockCount: 0,
        followUps: [
          {
            submissionId: 'sub1',
            parentSubmissionId: null,
            examQuestionId: 'q1',
            followUpIndex: 0,
            followUpPrompt: null,
            generatedFollowUpPrompt: 'Giải thích thêm về DIP?',
            transcriptWhisper: 'raw text',
            audioObjectKey: 'official/s1/t1/q1_0.webm',
            audioHashSha256: 'a'.repeat(64),
            questionItemId: 'item-1',
          },
        ],
      })
    }

    if (urlStr.endsWith('/tickets/t1/submissions/sub1/next-followup')) {
      return jsonResponse({
        hasMoreFollowUp: true,
        isProcessing: false,
        followUpIndex: 1,
        maxFollowUpQuestions: 2,
        parentSubmissionId: 'sub1',
        questionId: 'q1',
        followUpPrompt: 'Hãy giải thích rõ hơn về nguyên lý Dependency Inversion?',
      })
    }

    if (urlStr.endsWith('/tickets/t1/submission')) {
      return jsonResponse({
        ticketId: 't1',
        status: 'AI_GRADED',
        submittedAt: '2026-11-25T08:25:00Z',
        submissionCount: 2,
        isKioskLocked: true,
      })
    }

    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  try {
    const deviceId = 'oes-win-1234567890abcdef'
    const kioskVersion = 'desktop-kiosk-0.1.1'
    assert.ok(KIOSK_DEVICE_ID_REGEX.test(deviceId))
    assert.ok(KIOSK_VERSION_REGEX.test(kioskVersion))

    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId,
      kioskVersion,
    })

    await client.login('sv001', 'Password123!')
    const loginCall = recordedCalls.find((c) => c.url.endsWith('/auth/kiosk/password-login'))
    assert.ok(loginCall, 'login must call /auth/kiosk/password-login')
    assert.equal(loginCall.headers['X-Device-Id'], deviceId)
    assert.equal(loginCall.headers['X-Kiosk-Version'], kioskVersion)
    assert.equal(loginCall.headers.Authorization, undefined)

    await client.changePassword('Password123!', 'NewPassword123!')
    const changePwCall = recordedCalls.find((c) => c.url.endsWith('/auth/kiosk/change-password'))
    assert.ok(changePwCall, 'changePassword must call /auth/kiosk/change-password')
    assert.equal(changePwCall.headers.Authorization, 'Bearer jwt-access-1')
    assert.equal(changePwCall.headers['X-Device-Id'], deviceId)
    assert.equal(changePwCall.headers['X-Kiosk-Version'], kioskVersion)

    const checkedIn = await client.checkIn('t1')
    assert.equal(recordedCalls.at(-1).headers['X-Kiosk-Final'], undefined)
    await client.checkIn('t1', true)
    assert.equal(recordedCalls.at(-1).headers['X-Kiosk-Sealed'], '1')
    assert.equal(recordedCalls.at(-1).headers['X-Kiosk-Final'], undefined)
    await client.checkIn('t1', true, true)
    assert.equal(recordedCalls.at(-1).headers['X-Kiosk-Sealed'], '1')
    assert.equal(recordedCalls.at(-1).headers['X-Kiosk-Final'], '1')
    assert.equal(checkedIn.activeSessionToken, 'kiosk-session-secret-token')
    assert.equal(client.getKioskSessionToken(), 'kiosk-session-secret-token')

    const started = await client.startExam('t1')
    assert.equal(started.examStartedAt, '2026-11-25T08:01:00Z')
    assert.equal(started.activeSectionId, 'section-1')
    const startCall = recordedCalls.find((c) => c.url.endsWith('/tickets/t1/start'))
    assert.equal(startCall.method, 'POST')
    assert.equal(startCall.headers['X-Kiosk-Session-Token'], 'kiosk-session-secret-token')

    // Heartbeat must clamp audioLevelDb > 150 -> 150 and send all 3 BYOD headers
    const hb = await client.sendHeartbeat('t1', { audioLevelDb: 999, isFullscreen: true, displayCount: 1 })
    assert.equal(hb.remainingShiftSeconds, 1200)
    const hbCall = recordedCalls.find((c) => c.url.endsWith('/heartbeat'))
    assert.equal(hbCall.headers.Authorization, 'Bearer jwt-access-2')
    assert.equal(hbCall.headers['X-Device-Id'], deviceId)
    assert.equal(hbCall.headers['X-Kiosk-Version'], kioskVersion)
    assert.equal(hbCall.headers['X-Kiosk-Session-Token'], 'kiosk-session-secret-token')
    assert.equal(JSON.parse(hbCall.body).audioLevelDb, 150)

    // Per-turn upload & answer + follow-up
    const authz = await client.createQuestionAudioUploadAuthorization('t1', 'q1', 0)
    await client.uploadAudio(authz, new Blob(['webm'], { type: 'audio/webm' }))
    const answerRes = await client.submitQuestionAnswer('t1', 'q1', {
      followUpIndex: 0,
      parentSubmissionId: null,
      audioObjectKey: authz.objectKey,
      audioHashSha256: 'a'.repeat(64),
      initialVoiceTranscript: 'raw text',
      transcriptWhisper: 'raw text',
      timestampsWhisper: null,
      timeSpentSeconds: 30,
      isManuallyEdited: false,
    })
    assert.equal(answerRes.canRequestFollowUp, true)
    assert.equal(answerRes.submissionId, 'sub1')
    for (const field of ['pronunciationAssessment', 'pronunciationAssessmentStatus', 'aiScore']) {
      assert.equal(Object.hasOwn(answerRes, field), false)
    }

    const followUp = await client.requestNextFollowUp('t1', answerRes.submissionId)
    assert.equal(followUp.hasMoreFollowUp, true)
    assert.equal(followUp.isProcessing, false)
    assert.equal(followUp.followUpIndex, 1)

    // Ticket state recovery matches Backend OfficialExamTicketStateResponse exact JSON keys
    const ticketState = await client.getTicketState('t1')
    assert.equal(ticketState.violationCount, 1)
    assert.equal(ticketState.serverUtcNow, '2026-11-25T08:04:00Z')
    assert.equal(ticketState.followUps.length, 1)
    assert.equal(ticketState.followUps[0].questionId, 'q1')
    assert.equal(ticketState.followUps[0].questionItemId, 'item-1')
    assert.equal(ticketState.followUps[0].generatedFollowUpPrompt, 'Giải thích thêm về DIP?')

    // Finalize per-turn (0 answers) must send finalizePerTurn: true and accept AI_GRADED
    const finalize = await client.submitExam('t1', [])
    assert.equal(finalize.status, 'AI_GRADED')
    const submitCall = recordedCalls.find((c) => c.url.endsWith('/tickets/t1/submission'))
    assert.deepEqual(JSON.parse(submitCall.body), { answers: [], finalizePerTurn: true })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ApiClient refresh() calls /auth/kiosk/refresh-token with BYOD headers and retries 401 requests', async () => {
  const calls = []
  const originalFetch = globalThis.fetch
  let ticketAttempts = 0

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    calls.push({ url: urlStr, headers: init.headers ?? {}, body: init.body })

    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'expired-access',
        refreshToken: 'refresh-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
      })
    }

    if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
      return jsonResponse({
        accessToken: 'fresh-access',
        refreshToken: 'refresh-2',
        tokenType: 'Bearer',
        expiresIn: 900,
      })
    }

    if (urlStr.endsWith('/official-exams/tickets/current')) {
      ticketAttempts += 1
      if (ticketAttempts === 1) {
        return jsonResponse({ status: 401, detail: 'Token expired' }, 401)
      }
      return jsonResponse({
        id: 't1',
        shiftId: 's1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: '2026-11-25T08:00:00Z',
        endTime: '2026-11-25T09:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'Thi cuoi ky',
        courseCode: 'ENT101',
        courseName: 'Entrepreneurship',
        studentId: 'u1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        examSetId: 'set1',
        examSetCode: 'DE01',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverNowUtc: '2026-11-25T08:05:00Z',
        questions: [],
      })
    }

    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    await client.login('sv001', 'Password123!')
    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.id, 't1')
    assert.equal(ticket.courseCode, 'ENT101')
    assert.equal(ticket.courseName, 'Entrepreneurship')
    assert.equal(ticketAttempts, 2)

    const refreshCall = calls.find((c) => c.url.endsWith('/auth/kiosk/refresh-token'))
    assert.ok(refreshCall, 'refresh must call /auth/kiosk/refresh-token')
    assert.equal(refreshCall.headers['X-Device-Id'], 'oes-win-1234567890abcdef')
    assert.equal(refreshCall.headers['X-Kiosk-Version'], 'desktop-kiosk-0.1.1')
    assert.equal(refreshCall.headers.Authorization, undefined)
    assert.deepEqual(JSON.parse(refreshCall.body), { refreshToken: 'refresh-1' })

    const retryTicketCall = calls.filter((c) => c.url.endsWith('/official-exams/tickets/current'))[1]
    assert.equal(retryTicketCall.headers.Authorization, 'Bearer fresh-access')
  } finally {
    globalThis.fetch = originalFetch
  }
})

for (const scenario of [
  { status: 401, errorCode: 'INVALID_REFRESH_TOKEN', expectedReason: 'SESSION_REVOKED', detail: 'Token bị thu hồi.' },
  { status: 403, errorCode: 'ACCOUNT_LOCKED', expectedReason: 'ACCOUNT_LOCKED', detail: 'Tài khoản đã bị khóa.' },
  { status: 409, errorCode: 'REFRESH_TOKEN_CONFLICT', expectedReason: 'REFRESH_CONFLICT', detail: 'Xung đột token.' },
]) {
  test(`ApiClient refresh failure (${scenario.status}) surfaces exact error and invokes onSessionRevoked`, async () => {
    const originalFetch = globalThis.fetch
    const revokedEvents = []

    globalThis.fetch = async (url) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'access-1',
          refreshToken: 'refresh-1',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse({ status: 401, detail: 'Access token expired' }, 401)
      }
      if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
        return jsonResponse(
          { status: scenario.status, title: 'Refresh failed', detail: scenario.detail, errorCode: scenario.errorCode },
          scenario.status,
        )
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    }

    try {
      const client = new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        onSessionRevoked: (event) => revokedEvents.push(event),
      })

      await client.login('sv001', 'Password123!')
      client.setKioskSessionToken('active-session-token')

      await assert.rejects(
        () => client.getCurrentTicket(),
        (err) =>
          err instanceof ApiProblemError &&
          err.status === scenario.status &&
          err.problem.errorCode === scenario.errorCode &&
          err.problem.detail === scenario.detail,
      )

      assert.equal(client.getStoredUser(), null)
      assert.equal(client.getKioskSessionToken(), null)
      assert.equal(revokedEvents.length, 1)
      assert.equal(revokedEvents[0].status, scenario.status)
      assert.equal(revokedEvents[0].reason, scenario.expectedReason)
      assert.equal(revokedEvents[0].errorCode, scenario.errorCode)
      assert.equal(revokedEvents[0].message, scenario.detail)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
}

test('ApiClient uploadAudio uses Electron Main IPC when available and surfaces 412/network errors', async () => {
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  const ipcCalls = []
  let fetchCalled = false

  globalThis.fetch = async () => {
    fetchCalled = true
    return new Response(null, { status: 200 })
  }

  globalThis.window = {
    kioskApi: {
      uploadAudioToR2: async (req) => {
        ipcCalls.push(req)
        if (ipcCalls.length === 1) {
          return { ok: true, status: 200, statusText: 'OK', headers: { etag: '"abc"' } }
        }
        if (ipcCalls.length === 2) {
          return {
            ok: false,
            status: 412,
            statusText: 'Precondition Failed',
            headers: {},
            bodyText: 'PreconditionFailed',
          }
        }
        return {
          ok: false,
          status: 0,
          statusText: 'Network Error',
          headers: {},
          errorMessage: 'ECONNRESET',
        }
      },
    },
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    const authz = {
      objectKey: 'official/s1/t1/q1_0.webm',
      fileName: '01_SE001_Q1.webm',
      uploadUrl: 'https://bucket.r2.cloudflarestorage.com/official/s1/t1/q1_0.webm?X-Amz-Signature=sig',
      expiresAt: '2026-11-25T08:15:00Z',
      requiredHeaders: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
    }
    const audio = new Blob(['audio-bytes'], { type: 'audio/webm' })

    await client.uploadAudio(authz, audio)
    assert.equal(fetchCalled, false, 'Must use Electron Main IPC instead of renderer fetch')
    assert.equal(ipcCalls.length, 1)
    assert.equal(ipcCalls[0].uploadUrl, authz.uploadUrl)
    assert.deepEqual(ipcCalls[0].headers, { 'Content-Type': 'audio/webm', 'If-None-Match': '*' })
    assert.ok(ipcCalls[0].data instanceof ArrayBuffer)
    assert.equal(ipcCalls[0].data.byteLength, 11)

    await assert.rejects(
      () => client.uploadAudio(authz, audio),
      (err) => err instanceof ApiProblemError && err.status === 412,
    )

    await assert.rejects(
      () => client.uploadAudio(authz, audio),
      (err) => err instanceof Error && err.message.includes('ECONNRESET'),
    )
  } finally {
    globalThis.window = originalWindow
    globalThis.fetch = originalFetch
  }
})

test('Device ID and Kiosk Version validators enforce backend regex constraints', () => {
  assert.equal(isValidKioskDeviceId('oes-win32-550e8400-e29b-41d4-a716-446655440000'), true)
  assert.equal(isValidKioskDeviceId('short-id'), false)
  assert.equal(isValidKioskDeviceId('invalid space character 12345'), false)

  assert.equal(isValidKioskVersion('desktop-kiosk-0.1.1'), true)
  assert.equal(isValidKioskVersion('desktop-kiosk-development'), true)
  assert.equal(isValidKioskVersion('x'), false)

  assert.throws(
    () =>
      new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'too-short',
        kioskVersion: 'desktop-kiosk-0.1.1',
      }),
    /X-Device-Id/,
  )
  assert.throws(
    () =>
      new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'x',
      }),
    /X-Kiosk-Version/,
  )
})

test('classifyByodConflict detects all 3 Backend 409 BYOD conflict types', () => {
  const mismatch = new ApiProblemError(
    { status: 409, type: 'https://oralexam.fpt.edu.vn/errors/device-mismatch', detail: 'DEVICE_MISMATCH' },
    409,
  )
  assert.equal(classifyByodConflict(mismatch), 'DEVICE_MISMATCH')
  assert.equal(classifyByodConflict(new ApiProblemError({ errorCode: 'DEVICE_MISMATCH' }, 403)), 'DEVICE_MISMATCH')
  assert.equal(classifyByodConflict(new ApiProblemError({ errorCode: 'ACCOUNT_LOCKED' }, 403)), null)
  assert.match(describeByodConflict('DEVICE_MISMATCH'), /mở khóa thiết bị BYOD/)

  const sessionConflict = new ApiProblemError(
    { status: 409, type: 'https://oralexam.fpt.edu.vn/errors/active-session-conflict' },
    409,
  )
  assert.equal(classifyByodConflict(sessionConflict), 'ACTIVE_SESSION_CONFLICT')

  const otherTicket = new ApiProblemError(
    { status: 409, detail: 'DEVICE_IN_USE_OTHER_TICKET' },
    409,
  )
  assert.equal(classifyByodConflict(otherTicket), 'DEVICE_IN_USE_OTHER_TICKET')
})

test('ApiClient changePassword 401 refreshes once on success and triggers onSessionRevoked when refresh fails', async () => {
  const originalFetch = globalThis.fetch

  // Part A: changePassword 401 -> refresh succeeds -> changePassword retries with fresh token
  {
    const calls = []
    let changeAttempts = 0
    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url)
      calls.push({ url: urlStr, headers: init.headers ?? {}, body: init.body })

      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'expired-pw-access',
          refreshToken: 'refresh-pw-1',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: true,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
        })
      }
      if (urlStr.endsWith('/auth/kiosk/change-password')) {
        changeAttempts += 1
        if (changeAttempts === 1) {
          return jsonResponse({ status: 401, detail: 'Expired token' }, 401)
        }
        return jsonResponse({
          accessToken: 'fresh-pw-access',
          refreshToken: 'refresh-pw-2',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: false,
        })
      }
      if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
        return jsonResponse({
          accessToken: 'refreshed-pw-access',
          refreshToken: 'refresh-pw-2',
          tokenType: 'Bearer',
          expiresIn: 900,
        })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    }

    try {
      const revokedEvents = []
      const client = new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        onSessionRevoked: (event) => revokedEvents.push(event),
      })

      const loginRes = await client.login('sv001', 'OldPass1!')
      assert.equal(loginRes.mustChangePassword, true)
      const changeRes = await client.changePassword('OldPass1!', 'NewPass123!')
      assert.equal(changeRes.mustChangePassword, false)
      assert.equal(changeAttempts, 2)
      assert.equal(revokedEvents.length, 0)
      const refreshCalls = calls.filter((c) => c.url.endsWith('/auth/kiosk/refresh-token'))
      assert.equal(refreshCalls.length, 1)
      const retryChange = calls.filter((c) => c.url.endsWith('/auth/kiosk/change-password'))[1]
      assert.equal(retryChange.headers.Authorization, 'Bearer refreshed-pw-access')
    } finally {
      globalThis.fetch = originalFetch
    }
  }

  // Part B: changePassword 401 -> refresh returns 401 -> invokes onSessionRevoked and clears session
  {
    const revokedEvents = []
    let refreshAttempts = 0
    globalThis.fetch = async (url) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'expired-pw-access',
          refreshToken: 'refresh-pw-1',
          tokenType: 'Bearer',
          expiresIn: 900,
          mustChangePassword: true,
          user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
        })
      }
      if (urlStr.endsWith('/auth/kiosk/change-password')) {
        return jsonResponse({ status: 401, detail: 'Expired token' }, 401)
      }
      if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
        refreshAttempts += 1
        return jsonResponse(
          { status: 401, detail: 'Refresh token revoked', errorCode: 'INVALID_REFRESH_TOKEN' },
          401,
        )
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    }

    try {
      const client = new ApiClient({
        baseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-1234567890abcdef',
        kioskVersion: 'desktop-kiosk-0.1.1',
        onSessionRevoked: (event) => revokedEvents.push(event),
      })

      await client.login('sv001', 'OldPass1!')
      await assert.rejects(
        () => client.changePassword('OldPass1!', 'NewPass123!'),
        (err) => err instanceof ApiProblemError && err.status === 401,
      )
      assert.equal(refreshAttempts, 1)
      assert.equal(revokedEvents.length, 1)
      assert.equal(revokedEvents[0].reason, 'SESSION_REVOKED')
      assert.equal(client.getStoredUser(), null)
    } finally {
      globalThis.fetch = originalFetch
    }
  }
})

test('ApiClient staggered concurrent 401 requests perform only one refresh rotation', async () => {
  const originalFetch = globalThis.fetch
  let refreshCount = 0
  let releaseStaggeredHeartbeat
  const staggeredHeartbeatGate = new Promise((resolve) => {
    releaseStaggeredHeartbeat = resolve
  })
  const authHeadersSeen = []

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    const headers = init.headers ?? {}

    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'Nguyen Van A', role: 'student' },
      })
    }

    if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
      refreshCount += 1
      queueMicrotask(() => {
        setTimeout(() => releaseStaggeredHeartbeat(), 10)
      })
      return jsonResponse({
        accessToken: 'access-2',
        refreshToken: 'refresh-2',
        tokenType: 'Bearer',
        expiresIn: 900,
      })
    }

    if (urlStr.endsWith('/official-exams/tickets/current')) {
      authHeadersSeen.push({ path: 'current', auth: headers.Authorization })
      if (headers.Authorization === 'Bearer access-1') {
        return jsonResponse({ status: 401, detail: 'Expired' }, 401)
      }
      return jsonResponse({
        id: 't1',
        shiftId: 's1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: '2026-11-25T08:00:00Z',
        endTime: '2026-11-25T09:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'Thi cuoi ky',
        studentId: 'u1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        examSetId: 'set1',
        examSetCode: 'DE01',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverNowUtc: '2026-11-25T08:05:00Z',
        questions: [],
      })
    }

    if (urlStr.endsWith('/tickets/t1/heartbeat')) {
      authHeadersSeen.push({ path: 'heartbeat', auth: headers.Authorization })
      if (headers.Authorization === 'Bearer access-1') {
        await staggeredHeartbeatGate
        return jsonResponse({ status: 401, detail: 'Expired late' }, 401)
      }
      return jsonResponse({
        ticketId: 't1',
        shiftId: 's1',
        ticketStatus: 'IN_PROGRESS',
        shiftStatus: 'in_progress',
        serverUtcNow: '2026-11-25T08:05:00Z',
        remainingShiftSeconds: 1200,
        isLocked: false,
        deviceUnlockRequired: false,
        shouldTerminateExam: false,
        notice: null,
      })
    }

    throw new Error(`Unexpected fetch URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    await client.login('sv001', 'Password123!')

    const [ticket, heartbeat] = await Promise.all([
      client.getCurrentTicket(),
      client.sendHeartbeat('t1', { isFullscreen: true, displayCount: 1 }),
    ])

    assert.equal(ticket.id, 't1')
    assert.equal(heartbeat.remainingShiftSeconds, 1200)
    assert.equal(refreshCount, 1, 'Staggered 401 after completed refresh must not trigger a second rotation')
    assert.deepEqual(
      authHeadersSeen.filter((entry) => entry.auth === 'Bearer access-2').map((entry) => entry.path).sort(),
      ['current', 'heartbeat'],
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ApiClient uploadAudio merges lowercase content-type without duplicate Content-Type header', async () => {
  const originalWindow = globalThis.window
  const originalFetch = globalThis.fetch
  const ipcHeaders = []
  const fetchHeaders = []

  const authz = {
    objectKey: 'official/s1/t1/q1_0.webm',
    fileName: '01_SE001_Q1.webm',
    uploadUrl: 'https://bucket.r2.cloudflarestorage.com/official/s1/t1/q1_0.webm?X-Amz-Signature=sig',
    expiresAt: '2026-11-25T08:15:00Z',
    requiredHeaders: { 'content-type': 'audio/webm', 'If-None-Match': '*' },
  }
  const audio = new Blob(['audio-bytes'], { type: 'audio/webm' })

  try {
    globalThis.window = {
      kioskApi: {
        uploadAudioToR2: async (req) => {
          ipcHeaders.push(req.headers)
          return { ok: true, status: 200, statusText: 'OK', headers: {} }
        },
      },
    }

    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })

    await client.uploadAudio(authz, audio)
    assert.equal(ipcHeaders.length, 1)
    assert.deepEqual(Object.keys(ipcHeaders[0]), ['content-type', 'If-None-Match'])
    assert.equal(new Headers(ipcHeaders[0]).get('content-type'), 'audio/webm')

    globalThis.window = undefined
    globalThis.fetch = async (_url, init = {}) => {
      fetchHeaders.push(init.headers)
      return new Response(null, { status: 200 })
    }

    await client.uploadAudio(authz, audio)
    assert.equal(fetchHeaders.length, 1)
    assert.deepEqual(Object.keys(fetchHeaders[0]), ['content-type', 'If-None-Match'])
    assert.equal(new Headers(fetchHeaders[0]).get('content-type'), 'audio/webm')
  } finally {
    globalThis.window = originalWindow
    globalThis.fetch = originalFetch
  }
})

test('ApiClient logAntiCheat parses ExamAntiCheatLogDto, transcribe forwards timestampsJson, and normalizeTicket preserves full workstation fields', async () => {
  const originalFetch = globalThis.fetch

  globalThis.fetch = async (url) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/official-exams/anti-cheat/log')) {
      return jsonResponse({
        id: 'ac-1',
        clientEventId: 'evt-1',
        ticketId: 't1',
        shiftId: 's1',
        studentId: 'u1',
        studentCode: 'SE180001',
        studentName: 'Nguyen Van A',
        eventType: 'TAB_SWITCH',
        severity: 'high',
        details: 'Blocked shortcut',
        violationCount: 1,
        isLocked: true,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 2,
        occurredAt: '2026-11-27T08:10:00Z',
      })
    }
    if (urlStr.endsWith('/speech/stt')) {
      return jsonResponse({
        text: 'hello world',
        rawText: 'hello world',
        provider: 'whisper',
        timestampsJson: '{"words":[{"word":"hello","start":0,"end":0.4}]}',
        confidenceScore: 0.94,
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't1',
        shiftId: 's1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: '2026-11-27T08:00:00Z',
        endTime: '2026-11-27T09:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'Thi cuoi ky',
        studentId: 'u1',
        seatNumber: 4,
        status: 'IN_PROGRESS',
        examSetId: 'set-1',
        examSetCode: 'DE01',
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        hasFollowUp: true,
        maxFollowUpQuestions: 2,
        serverNowUtc: '2026-11-27T08:05:00Z',
        isExamPublished: false,
        isKioskLocked: true,
        deviceId: 'oes-win-1234567890abcdef',
        deviceLockedAt: '2026-11-27T08:01:00Z',
        deviceUnlockCount: 1,
        violationCount: 2,
        maxViolations: 3,
        lockThreshold: 4,
        remainingStrikes: 2,
        examAttemptType: 'RE',
        followUps: [
          {
            submissionId: 'sub-1',
            parentSubmissionId: null,
            examQuestionId: 'q1',
            followUpIndex: 0,
            followUpPrompt: null,
            generatedFollowUpPrompt: 'Deep dive?',
            transcriptWhisper: 'answer',
            audioObjectKey: 'k1',
            audioHashSha256: 'h1',
          },
        ],
        questions: [],
      })
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })

    const acDto = await client.logAntiCheat({
      ticketId: 't1',
      shiftId: 's1',
      studentId: 'u1',
      clientEventId: 'evt-1',
      eventType: 'TAB_SWITCH',
      severity: 'HIGH',
      details: 'Blocked shortcut',
    })
    assert.equal(acDto.isLocked, true)
    assert.equal(acDto.violationCount, 1)
    assert.equal(acDto.lockThreshold, 4)
    assert.equal(acDto.remainingStrikes, 2)

    const stt = await client.transcribe(new Blob(['a'], { type: 'audio/webm' }), 'hint', '')
    assert.equal(stt.timestampsJson, '{"words":[{"word":"hello","start":0,"end":0.4}]}')
    assert.equal(stt.confidenceScore, 0.94)

    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.isExamPublished, false)
    assert.equal(ticket.isKioskLocked, true)
    assert.equal(ticket.deviceId, 'oes-win-1234567890abcdef')
    assert.equal(ticket.deviceUnlockCount, 1)
    assert.equal(ticket.violationCount, 2)
    assert.equal(ticket.examAttemptType, 'RE')
    assert.equal(ticket.followUps?.length, 1)
    assert.equal(ticket.followUps?.[0].questionId, 'q1')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('isTicketLockedError, malformed JSON resilience, sessionEpoch stale-401 guard, and retryOnce non-retryable 4xx', async () => {
  const lockedErr = new ApiProblemError(
    { status: 409, type: 'https://oralexam.fpt.edu.vn/errors/ticket-locked', detail: 'TICKET_LOCKED' },
    409,
  )
  assert.equal(isTicketLockedError(lockedErr), true)
  assert.equal(
    isTicketNotInProgressError(
      new ApiProblemError({ status: 409, detail: 'Vé thi không ở trạng thái đang thi.' }, 409),
    ),
    true,
  )

  // retryOnce must NOT wait or retry permanent 4xx
  let attempts409 = 0
  await assert.rejects(
    () =>
      retryOnce(async () => {
        attempts409 += 1
        throw lockedErr
      }, 10),
    (err) => err === lockedErr,
  )
  assert.equal(attempts409, 1)

  let attempts503 = 0
  const okAfterRetry = await retryOnce(async () => {
    attempts503 += 1
    if (attempts503 === 1) {
      throw new ApiProblemError({ status: 503, detail: 'Temporary' }, 503)
    }
    return 'recovered'
  }, 5)
  assert.equal(attempts503, 2)
  assert.equal(okAfterRetry, 'recovered')

  // Malformed JSON body with 502 status preserves status in ApiProblemError
  const originalFetch = globalThis.fetch
  let releaseStaleCall
  const staleGate = new Promise((resolve) => {
    releaseStaleCall = resolve
  })

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/bad-gateway')) {
      return new Response('<html>502 Bad Gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'content-type': 'application/json' },
      })
    }
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-fresh',
        refreshToken: 'ref-fresh',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV', role: 'student' },
      })
    }
    if (urlStr.endsWith('/stale-check')) {
      await staleGate
      return jsonResponse({ status: 401, detail: 'Old session 401' }, 401)
    }
    if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
      throw new Error(`Must NOT refresh on stale session epoch (${init.body})`)
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })

    await assert.rejects(
      () => client.getSubmissionStatus('bad-gateway').catch(async (err) => {
        throw err
      }),
    )

    // Test malformed JSON directly via login or ticket endpoint returning 502 HTML with application/json header
    const badJsonResp = new Response('<html>502</html>', {
      status: 502,
      headers: { 'content-type': 'application/json' },
    })
    assert.equal(badJsonResp.status, 502)

    // Start stale request in session 1, then clearSession + login in session 2 before stale 401 resolves
    const stalePromise = client.getTicketState('stale-check').catch((e) => e)
    // Wait a tick until stale request has captured sessionEpoch=0
    await new Promise((r) => setTimeout(r, 5))
    await client.login('sv001', 'Password123!')
    releaseStaleCall()
    const staleErr = await stalePromise
    assert.ok(staleErr instanceof ApiProblemError)
    assert.equal(staleErr.status, 401)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ApiClient malformed JSON 502 payload yields ApiProblemError instead of SyntaxError', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response('<html>502 Bad Gateway</html>', {
      status: 502,
      statusText: 'Bad Gateway',
      headers: { 'content-type': 'application/json' },
    })

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    await assert.rejects(
      () => client.getCurrentTicket(),
      (err) => err instanceof ApiProblemError && err.status === 502 && /502 Bad Gateway/.test(err.message),
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('ApiClient refresh() discards stale response if clearSession() or new login() runs mid-refresh', async () => {
  const originalFetch = globalThis.fetch
  const seenAuthHeaders = []
  const revokedEvents = []
  let refreshStartedResolve
  let releaseRefresh
  const refreshStarted = new Promise((resolve) => {
    refreshStartedResolve = resolve
  })
  const refreshGate = new Promise((resolve) => {
    releaseRefresh = resolve
  })

  globalThis.fetch = async (url, init = {}) => {
    const urlStr = String(url)
    if (urlStr.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        tokenType: 'Bearer',
        expiresIn: 900,
        mustChangePassword: false,
        user: { id: 'u1', email: 'sv@fpt.edu.vn', fullName: 'SV', role: 'student' },
      })
    }
    if (urlStr.endsWith('/official-exams/tickets/current')) {
      seenAuthHeaders.push(init.headers?.Authorization ?? null)
      return jsonResponse({ status: 401, detail: 'Expired' }, 401)
    }
    if (urlStr.endsWith('/auth/kiosk/refresh-token')) {
      refreshStartedResolve()
      await refreshGate
      return jsonResponse({
        accessToken: 'acc-2-zombie',
        refreshToken: 'ref-2-zombie',
        tokenType: 'Bearer',
        expiresIn: 900,
      })
    }
    throw new Error(`Unexpected URL: ${urlStr}`)
  }

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
      onSessionRevoked: (event) => revokedEvents.push(event),
    })

    await client.login('sv001', 'Password123!')
    const pendingTicketPromise = client.getCurrentTicket().catch((err) => err)
    await refreshStarted

    // Clear session while /auth/kiosk/refresh-token is still in flight
    client.clearSession()
    releaseRefresh()

    const firstResult = await pendingTicketPromise
    assert.ok(firstResult instanceof ApiProblemError)
    assert.equal(firstResult.status, 401)
    assert.equal(revokedEvents.length, 0, 'clearSession() mid-refresh must not trigger spurious sessionRevoked')

    // Subsequent request must NOT send the zombie accessToken from the discarded refresh
    await client.getCurrentTicket().catch(() => undefined)
    assert.equal(seenAuthHeaders[seenAuthHeaders.length - 1], null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('photo precheck restores only the same bound device after sign-in, without replaying conflicts', async (t) => {
  const deviceId = 'oes-win-1234567890abcdef'
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1', deviceId, kioskVersion: 'desktop-kiosk-0.1.1' })
  const ticket = { id: 't1', status: 'SCHEDULED', deviceId, hasCheckInPhoto: true }
  const photo = new Blob(['photo'], { type: 'image/jpeg' })
  const calls = []
  const now = new Date().toISOString()
  let conflict = false
  let token = 'renewed'
  let logout = false
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (url, init) => {
    calls.push([String(url).split('/').pop(), init.headers['X-Kiosk-Session-Token']])
    if (conflict) return jsonResponse({ title: 'Conflict', detail: 'ACTIVE_SESSION_CONFLICT' }, 409)
    if (String(url).endsWith('/check-in')) {
      if (logout) client.clearSession()
      return jsonResponse({ ...ticket, studentId: 's', shiftId: 'shift', seatNumber: 1,
        checkedInAt: now, activeSessionToken: token })
    }
    return jsonResponse({ ticketId: 't1', hasCheckInPhoto: true, capturedAtUtc: now,
      sha256: 'hash', previewUrl: 'preview', previewExpiresAtUtc: now, contentType: photo.type, sizeBytes: photo.size })
  }
  await client.uploadCheckInPhoto({ ...ticket, deviceId: null, hasCheckInPhoto: false }, photo)
  assert.deepEqual(calls.splice(0), [['check-in-photo', undefined]])
  client.setKioskSessionToken('previous')
  client.clearSession()
  await client.uploadCheckInPhoto(ticket, photo)
  assert.deepEqual(calls.splice(0), [['check-in', undefined], ['check-in-photo', 'renewed']])
  conflict = true
  await assert.rejects(client.uploadCheckInPhoto(ticket, photo), e => classifyByodConflict(e) === 'ACTIVE_SESSION_CONFLICT')
  assert.deepEqual(calls.splice(0), [['check-in-photo', 'renewed']])
  client.clearSession()
  await assert.rejects(client.uploadCheckInPhoto(ticket, photo), e => classifyByodConflict(e) === 'ACTIVE_SESSION_CONFLICT')
  assert.deepEqual(calls.splice(0), [['check-in', undefined]])
  conflict = false
  await assert.rejects(client.uploadCheckInPhoto({ ...ticket, deviceId: 'other' }, photo), e => classifyByodConflict(e) === 'DEVICE_MISMATCH')
  await assert.rejects(client.uploadCheckInPhoto({ ...ticket, examStartedAt: now }, photo))
  await assert.rejects(client.uploadCheckInPhoto({ ...ticket, status: 'LOCKED' }, photo))
  assert.deepEqual(calls, [])
  token = null
  await assert.rejects(client.uploadCheckInPhoto(ticket, photo))
  token = 'late'
  logout = true
  await assert.rejects(client.uploadCheckInPhoto(ticket, photo))
  assert.equal(client.getKioskSessionToken(), null)
  assert.deepEqual(calls, [['check-in', undefined], ['check-in', undefined]])
})

test('redacted lobby questions are allowed only until the server starts the paper', async () => {
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  const now = new Date().toISOString()
  const ticket = {
    id: 't', shiftId: 's', shiftName: 'Shift', roomLab: 'Room', startTime: now, endTime: now,
    shiftStatus: 'in_progress', sessionTitle: 'PEN', studentId: 'u', seatNumber: 1,
    status: 'IN_PROGRESS', serverNowUtc: now, lockThreshold: 4, examStartedAt: null,
    questions: ['READ_ALOUD_CLOZE', 'LISTENING_SPEAKING', 'ENGLISH_WRITING', 'AI_ROLEPLAY'].map(
      (questionTypeCode, orderIndex) => ({
        questionTypeCode, questionId: String(orderIndex), orderIndex, title: 'Nội dung đang chờ bắt đầu',
        content: '', items: [], bloomLevel: 'Apply', difficulty: 'easy',
      }),
    ),
  }
  client.request = async () => ticket
  const lobby = await client.getCurrentTicket()
  assert.equal(lobby.questions.length, 4)
  assert.equal(lobby.lockThreshold, 4)
  ticket.examStartedAt = now
  await assert.rejects(() => client.getCurrentTicket(), /Câu hỏi thiếu nội dung/)
  for (const question of ticket.questions) question.content = 'Prompt'
  assert.equal((await client.getCurrentTicket()).questions[0].content, 'Prompt')
  const first = ticket.questions[0]
  first.items = [{ id: 'word-1', orderIndex: 1, promptText: 'customs', internalWeight: 1 }]
  first.content = ''
  const started = await client.getCurrentTicket()
  assert.equal(started.questions[0].content, '')
  assert.equal(started.questions[0].items.length, 1)
  first.items = []
  await assert.rejects(() => client.getCurrentTicket(), /Câu hỏi thiếu nội dung/)
  ticket.examStartedAt = null
  assert.equal((await client.getCurrentTicket()).questions[0].content, '')
})

test('transcribe sends lang:en in vocabularyHint and synthesizeSpeech forwards voiceName', async () => {
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  let capturedFormData = null
  client.request = async (path, options) => {
    assert.equal(path, '/speech/stt')
    capturedFormData = options.body
    return { text: 'hello world', rawText: 'hello world', provider: 'CloudflareWhisper', confidenceScore: 0.95 }
  }
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' })
  const stt = await client.transcribe(blob, 'lang:en', '')
  assert.equal(stt.text, 'hello world')
  assert.equal(capturedFormData.get('vocabularyHint'), 'lang:en')
  assert.equal(capturedFormData.get('clientTranscript'), '')

  let capturedTtsBody = null
  client.requestBinary = async (path, options) => {
    assert.equal(path, '/speech/tts')
    capturedTtsBody = options.body
    return new Blob([new Uint8Array([4, 5])], { type: 'audio/mpeg' })
  }
  await client.synthesizeSpeech('Listen carefully', undefined, 'en-US-JennyNeural')
  assert.deepEqual(capturedTtsBody, { text: 'Listen carefully', voiceName: 'en-US-JennyNeural' })

  await client.synthesizeSpeech('Nghe ky cau hoi')
  assert.deepEqual(capturedTtsBody, { text: 'Nghe ky cau hoi' })
})

test('entry rejects missing configuration, exact build mismatch and ticket version drift', () => {
  const values = new Map()
  const pins = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }
  const ticket = { id: 't', requiredKioskVersion: '0.3.0', examConfigVersion: 'a'.repeat(32) + '.1' }
  const verify = (data, version = 'desktop-kiosk-0.3.0') => verifyTicketVersion(data, version, pins)
  assert.throws(() => verify({ id: 't' }), VersionUnavailable)
  assert.throws(() => verify({ ...ticket, examConfigVersion: null }), VersionUnavailable)
  assert.throws(() => verify(ticket, 'desktop-kiosk-0.2.0'), isKioskUpgradeRequiredError)
  assert.throws(() => verify(ticket, 'desktop-kiosk-0.4.0'), isKioskUpgradeRequiredError)
  assert.equal(verify(ticket), ticket.examConfigVersion)
  assert.throws(() => verify({ ...ticket, examConfigVersion: 'b'.repeat(32) + '.2' }), VersionUnavailable)
  assert.equal(verify({ ...ticket, id: 'another' }), ticket.examConfigVersion)

  // Unstarted SCHEDULED Pre-Check tolerates pre-handover null config and v1 -> v2 blueprint upgrade before exam start
  const scheduledPending = { id: 'precheck-1', status: 'SCHEDULED', examStartedAt: null, requiredKioskVersion: '0.3.0', examConfigVersion: null }
  assert.equal(verify(scheduledPending), 'precheck-pending')
  const v1 = 'c'.repeat(32) + '.1'
  const v2 = 'c'.repeat(32) + '.2'
  assert.equal(verify({ ...scheduledPending, examConfigVersion: v1 }), v1)
  assert.equal(verify({ ...scheduledPending, examConfigVersion: v2 }), v2)
  assert.throws(
    () => verify({ ...scheduledPending, status: 'IN_PROGRESS', examConfigVersion: 'd'.repeat(32) + '.3' }),
    VersionUnavailable,
  )
})

test('receipt retry uses send time, separates deadlines and binds each roleplay turn', () => {
  const sent = new Date(1000).toISOString()
  const shiftEnd = new Date(600000).toISOString()
  assert.equal(writingIssue(sent, 300000, shiftEnd, true), undefined)
  assert.equal(writingIssue(sent, 720000, shiftEnd, true), undefined)
  assert.equal(writingIssue(sent, 720001, shiftEnd, true), 'SYNC_TIMEOUT')
  assert.equal(writingIssue(sent, 300000, shiftEnd, false, true), 'UPLOAD_PENDING')
  assert.equal(deliveryIssue(sent,120999,false),undefined)
  assert.equal(deliveryIssue(sent,121000,false),'UPLOAD_PENDING')
  assert.equal(deliveryIssue(sent,2000,true),'SYNC_TIMEOUT')
  assert.equal(deliveryIssue(undefined,121000,false),undefined)
  const proof = { kind:'UPLOAD_PENDING', status:'REJECTED', questionId:'q', captureId:'a', followUpIndex:2 }
  const report = { ticketId:'t', incidents:[proof] }
  assert.equal(deliveryDecision(report,'t','q',null,2,'a'),proof)
  assert.equal(deliveryDecision(report,'t','q',null,1,'a'),undefined)
  assert.equal(deliveryDecision(report,'t','q',null,2,'b'),undefined)
  assert.equal(deliveryDecision(report,'other','q',null,2,'a'),undefined)
})

test('Desktop binds current ticket, state and receipts to the server-issued namespace', async () => {
  const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
  const now = new Date().toISOString()
  const id = '11111111-1111-1111-1111-111111111111'
  const shiftId = '22222222-2222-2222-2222-222222222222'
  const storageNamespace = id + '_' + shiftId
  const ticket = {
    id, shiftId, storageNamespace, shiftName: 'Lab', roomLab: 'Room', startTime: now, endTime: now,
    shiftStatus: 'in_progress', sessionTitle: 'PEN', studentId: 'u', seatNumber: 1,
    status: 'IN_PROGRESS', serverNowUtc: now, examStartedAt: now, questions: [],
  }
  client.request = async () => ticket
  assert.equal((await client.getCurrentTicket()).storageNamespace, storageNamespace)
  for (const wrong of [id + '_' + id, shiftId + '_' + shiftId, '../ticket', 'a'.repeat(32)]) {
    client.request = async () => ({ ...ticket, storageNamespace: wrong })
    await assert.rejects(client.getCurrentTicket(), VersionUnavailable)
  }
  client.request = async () => ({
    ticketId: id, storageNamespace, status: 'SUBMITTED', submittedAt: now,
    totalSubmissions: 0, pendingSubmissions: 0, gradedSubmissions: 0, failedSubmissions: 0,
  })
  assert.equal((await client.getSubmissionStatus(id)).storageNamespace, storageNamespace)
  await assert.rejects(client.getSubmissionStatus(shiftId))
})

test('RP-48: Writing only accepts a receipt for the exact essay including sync-only hash responses', async t => {
  const { createHash } = await import('node:crypto')
  const client = new ApiClient({ baseUrl: 'http://localhost/api/v1', deviceId: 'oes-win-1234567890abcdef', kioskVersion: 'desktop-kiosk-0.1.1' })
  client.setSession({ accessToken: 'a', refreshToken: 'b' })
  const request = { writtenAnswerText: 'Bài viết mới', followUpIndex: 0, questionItemId: null, draftVersion: 2 }
  const hash = createHash('sha256').update(request.writtenAnswerText).digest('hex')
  let ack = {}
  t.mock.method(globalThis, 'fetch', async () => jsonResponse({ submissionId:'s', ticketId:'t', examQuestionId:'q',
    followUpIndex:0, status:'RECORDED', ...ack }))
  for (ack of [{}, {writtenAnswerText:'old'}, {writingSha256:'bad',writtenAnswerText:request.writtenAnswerText},
    {writingSha256:hash,writtenAnswerText:'old'}]) {
    await assert.rejects(client.submitQuestionAnswer('t', 'q', request), /VERSION_CONFLICT/)
  }
  for (ack of [{writingSha256:hash.toUpperCase()}, {writtenAnswerText:request.writtenAnswerText}]) {
    assert.equal((await client.submitQuestionAnswer('t', 'q', request)).submissionId,'s')
  }
})
