import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { latestInterruption, replacementForInterruption, awaitResume } from '../node_modules/.tmp/test-dist/services/session-resume.js'
import { ApiClient } from '../node_modules/.tmp/test-dist/services/api.js'
import { getExamDeadlineMs, recordingDeadline, mergeSectionRuntime, frozenClock } from '../node_modules/.tmp/test-dist/utils/section-runtime.js'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const interrupted = { state: 'RECORDING', metadata: { captureId: 'a', ticketId: 'ticket' } }
const incident = { id: 'i', kind: 'SESSION_INTERRUPTED', captureId: 'a' }
const snapshot = (resumeState, status) => ({
  ticketId: 'ticket', resumeState, resumeIncidentId: 'i',
  incidents: [{ ...incident, status, canReplaceInterruptedRecording: status === 'RESUMED' }],
})
const pause = async () => {}
test('Only a resumed ticket can recover an interrupted attempt; never a finished or replaced take', () => {
  const report = snapshot('ACTIVE', 'RESUMED')
  assert.equal(replacementForInterruption(report, interrupted), 'i')
  for (const moved of [{ questionId: 'other' }, { questionItemId: 'other' }]) {
    assert.equal(replacementForInterruption(report, { ...interrupted, metadata: { ...interrupted.metadata, ...moved } }), undefined)
  }
  assert.equal(replacementForInterruption(report, { ...interrupted, disposition: 'HANDED_OFF' }), undefined)
  assert.equal(replacementForInterruption({ ...report, resumeState: 'BLOCKED' }, interrupted), undefined)
  assert.equal(replacementForInterruption(report, { ...interrupted, metadata: { ...interrupted.metadata, captureId: 'second-crash' } }), undefined)
  assert.equal(replacementForInterruption({ ...report, ticketId: 'other' }, interrupted), undefined)
  assert.equal(replacementForInterruption(snapshot('RESUME_READY', 'APPROVED'), interrupted), undefined)
  assert.equal(replacementForInterruption(report, { ...interrupted, state: 'STOPPED' }), undefined)
  assert.equal(latestInterruption([interrupted, { metadata: { replacesCaptureId: 'a' }, state: 'STOPPED' }]), undefined)
})
test('Only explicit V3 session grants can replace a lost recording', () => {
  const mkReport = (kind, status, canReplaceInterruptedRecording = true, captureId = 'a') => ({
    ticketId: 'ticket',
    resumeState: 'ACTIVE',
    resumeIncidentId: null,
    incidents: [{ id: 'rec-grant-1', kind, status, captureId, canReplaceInterruptedRecording }],
  })
  assert.equal(replacementForInterruption(mkReport('RECORDING_INTERRUPTED', 'RECORDING_GRANTED'), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('RECORDING_REFUND', 'RECORDING_GRANTED'), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('SESSION_INTERRUPTED', 'RESUMED', false), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('RECORDING_INTERRUPTED', 'RECORDING_GRANTED', false), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('RECORDING_REFUND', 'RECORDING_GRANTED', true, 'other-cap'), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('RECORDING_REFUND', 'RESOLVED', true), interrupted), undefined)
  assert.equal(replacementForInterruption(mkReport('SESSION_INTERRUPTED', 'RECORDING_GRANTED', true), interrupted), undefined)
})
test('HOLD requires forwarding, approval and successful activation; lost response retries the same decision', async () => {
  const states = [], ids = []
  const reports = [snapshot('HOLD', 'DETECTED'), snapshot('HOLD', 'FORWARDED'), snapshot('RESUME_READY', 'APPROVED')]
  const result = await awaitResume({
    reportRecovery: async (_ticket, _pending, input) => {
      assert.equal(input, reports.length === 3 ? incident : undefined)
      return reports.shift()
    },
    resumeTicket: async (_ticket, id) => {
      ids.push(id)
      if (ids.length === 1) throw new TypeError('network')
      return snapshot('ACTIVE', 'RESUMED')
    },
  }, 'ticket', 0, incident, () => true, state => states.push(state), pause)
  assert.equal(result.resumeState, 'ACTIVE')
  assert.deepEqual(ids, ['i', 'i'])
  assert.deepEqual(states, ['reporting', 'waiting', 'forwarded', 'restoring', 'offline'])
})
test('denial, stale ticket and invalid response never release exam content; ACTIVE without prior HOLD returns report', async () => {
  const states = []
  const run = reportRecovery => awaitResume({ reportRecovery }, 'ticket', 0, incident, () => true, state => states.push(state), pause)
  assert.equal(await run(async () => snapshot('BLOCKED', 'DENIED')), undefined)
  assert.equal(states.at(-1), 'blocked')
  await assert.rejects(run(async () => ({...snapshot('ACTIVE', 'RESUMED'), ticketId: 'other'})), /Invalid resume response/)
  await assert.rejects(run(async () => ({...snapshot(null, 'RESUMED')})), /Invalid resume response/)
  const activeReport = await run(async () => snapshot('ACTIVE', 'RESUMED'))
  assert.equal(activeReport?.resumeState, 'ACTIVE')
})

test('DK-03: canRecoverNow respects getExamDeadlineMs(ticket) when examDeadlineUtc precedes shift endTime', () => {
  const ticket = {
    endTime: '2026-12-20T09:00:00Z',
    examDeadlineUtc: '2026-12-20T08:30:00Z',
  }
  const deadlineMs = getExamDeadlineMs(ticket) ?? Date.parse(ticket.endTime)
  assert.equal(deadlineMs, Date.parse('2026-12-20T08:30:00Z'))
  const at0835 = Date.parse('2026-12-20T08:35:00Z')
  assert.equal(at0835 < deadlineMs, false)
  assert.equal(at0835 < Date.parse(ticket.endTime), true)

  const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')
  const canRecoverStart = appSource.indexOf('const canRecoverNow =')
  const canRecoverBlock = appSource.slice(canRecoverStart, appSource.indexOf('async function beginQuestionRecording', canRecoverStart))
  assert.match(canRecoverBlock, /recordingDeadline\(ticket, ticket.activeSectionId, ticket.activeSlotId\)/)
  assert.equal(recordingDeadline(ticket), deadlineMs)
  ticket.sectionStates = [{ sectionId: 'part', deadlineUtc: '2026-12-20T08:20:00Z' }]
  ticket.activeSlotId = 'task'
  ticket.activeSlotDeadlineUtc = '2026-12-20T08:10:00Z'
  assert.equal(recordingDeadline(ticket, 'part', 'task'), Date.parse(ticket.activeSlotDeadlineUtc))
  assert.equal(recordingDeadline(ticket, 'part', 'other'), Date.parse(ticket.sectionStates[0].deadlineUtc))
  ticket.slotStates = [{ slotId: 'task', deadlineUtc: '2026-12-20T08:05:00Z' }]
  assert.equal(recordingDeadline(ticket, 'part', 'task'), Date.parse(ticket.slotStates[0].deadlineUtc))
  assert.match(canRecoverBlock, /serverNow\(\) < deadlineMs/)
  assert.doesNotMatch(canRecoverBlock, /serverNow\(\) < Date\.parse\(ticket\.endTime\)/)
})

test('DK-04 & R1 #16a: RecoveryReport.resumeState includes SYNC_ONLY and awaitResume returns SYNC_ONLY report without throwing', async () => {
  const apiSource = readFileSync(path.join(rootDir, 'src/services/api.ts'), 'utf8')
  assert.match(
    apiSource,
    /export interface RecoveryReport extends RecoveryClock \{[^}]*\bresumeState\?: 'ACTIVE' \| 'HOLD' \| 'RESUME_READY' \| 'BLOCKED' \| 'SYNC_ONLY' \| 'SEALED_SYNC' \| null/,
  )
  const states = []
  const report = await awaitResume(
    { reportRecovery: async () => snapshot('SYNC_ONLY', 'RESUMED') },
    'ticket',
    0,
    incident,
    () => true,
    (state) => states.push(state),
    pause,
  )
  assert.equal(report?.resumeState, 'SYNC_ONLY')
  assert.deepEqual(states, ['reporting'])
})

test('P2-C10: getExamDeadlineMs never extends work past the shift', () => {
  const uncompensated = {
    endTime: '2026-12-20T09:00:00Z',
    examDeadlineUtc: '2026-12-20T09:10:00Z',
    compensatedSeconds: 0,
  }
  assert.equal(getExamDeadlineMs(uncompensated), Date.parse('2026-12-20T09:00:00Z'))

  const compensated = {
    endTime: '2026-12-20T09:00:00Z',
    examDeadlineUtc: '2026-12-20T09:10:00Z',
    compensatedSeconds: 600,
  }
  assert.equal(getExamDeadlineMs(compensated), Date.parse('2026-12-20T09:00:00Z'))
})

test('P2-A02: ApiClient.getCurrentTicket allows empty content under SYNC_ONLY & preserves compensatedSeconds; handleCheckIn branches on postCheckInTicket.resumeState', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: 'ticket-sync-only',
        shiftId: 'shift-1',
        shiftName: 'Ca 1',
        roomLab: 'P201',
        startTime: '2026-12-20T08:00:00Z',
        endTime: '2026-12-20T09:00:00Z',
        shiftStatus: 'IN_PROGRESS',
        sessionTitle: 'PEN401 FE',
        studentId: 'sv-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        serverNowUtc: '2026-12-20T08:50:00Z',
        examStartedAt: '2026-12-20T08:05:00Z',
        examDeadlineUtc: '2026-12-20T09:05:00Z',
        resumeState: 'SYNC_ONLY',
        compensatedSeconds: 300,
        questions: [
          {
            questionId: 'q1',
            orderIndex: 1,
            title: 'Nội dung đang chờ bắt đầu',
            content: '',
            bloomLevel: 'Understand',
            difficulty: 'medium',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )

  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.3.0',
    })
    client.setSession({ accessToken: 'access-1', refreshToken: 'refresh-1' })
    const parsed = await client.getCurrentTicket()
    assert.equal(parsed.resumeState, 'SYNC_ONLY')
    assert.equal(parsed.compensatedSeconds, 300)
    assert.equal(parsed.questions[0].content, '')
    assert.equal(getExamDeadlineMs(parsed), Date.parse('2026-12-20T09:00:00Z'))
  } finally {
    globalThis.fetch = originalFetch
  }

  const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')
  const checkInBlock = appSource.slice(
    appSource.indexOf('async function handleCheckIn'),
    appSource.indexOf('const refreshLobbyTicket'),
  )
  assert.doesNotMatch(checkInBlock, /checkedIn\.resumeState/)
  assert.match(checkInBlock, /const postCheckInTicket = await apiClient\.getCurrentTicket\(\)/)
  assert.match(checkInBlock, /postCheckInTicket\.resumeState === 'HOLD' \|\|\s*postCheckInTicket\.resumeState === 'RESUME_READY' \|\|\s*postCheckInTicket\.resumeState === 'BLOCKED'/)
  const syncOnlyIdx = checkInBlock.indexOf("if (updatedTicket.resumeState === 'SYNC_ONLY' || updatedTicket.resumeState === 'SEALED_SYNC')")
  assert.ok(syncOnlyIdx > 0)
  const syncOnlyBranch = checkInBlock.slice(syncOnlyIdx, checkInBlock.indexOf('let flushByodConflict', syncOnlyIdx))
  assert.match(syncOnlyBranch, /await submitExam\(true, updatedTicket\)/)
  assert.doesNotMatch(syncOnlyBranch, /autoEnter\.current|startExam|flushPendingTurnDrafts/)
})

test('submitExam accepts ticketOverride, resolves activeTicket without stale closure ticket, and clears waitingSince on pre-check errors', () => {
  const appSource = readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8')

  assert.match(
    appSource,
    /const submitExamRef = useRef<\(allowIncomplete\?: boolean, ticketOverride\?: StudentWorkstationTicket\) => Promise<void>>/,
  )

  const submitStart = appSource.indexOf('async function submitExam(')
  assert.ok(submitStart > 0)
  const submitEnd = appSource.indexOf('async function handleReturnToSignInFromLobby', submitStart)
  assert.ok(submitEnd > submitStart)
  const submitBlock = appSource.slice(submitStart, submitEnd)

  assert.match(
    submitBlock,
    /async function submitExam\(allowIncomplete = false, ticketOverride\?: StudentWorkstationTicket\): Promise<void>/,
  )
  assert.match(
    submitBlock,
    /const activeTicket = ticketOverride \?\? ticketRef\.current \?\? ticket/,
  )

  // Every reference inside submitExam after the activeTicket declaration must use activeTicket, never stale closure `ticket`.
  const afterActiveTicket = submitBlock.slice(
    submitBlock.indexOf('const activeTicket = ticketOverride ?? ticketRef.current ?? ticket') +
      'const activeTicket = ticketOverride ?? ticketRef.current ?? ticket'.length,
  )
  assert.doesNotMatch(afterActiveTicket, /(?:^|[^A-Za-z0-9_])ticket\./m)
  assert.doesNotMatch(afterActiveTicket, /!ticket\b/)
  assert.doesNotMatch(afterActiveTicket, /\(\s*ticket\s*[,)]/)
  assert.match(afterActiveTicket, /apiClient\.submitExam\(activeTicket\.id, \[\], true\)/)
  assert.match(afterActiveTicket, /transitionToSubmitted\(\s*activeTicket\.id/)

  const catchStart = submitBlock.indexOf('} catch (submitError) {')
  assert.ok(catchStart > 0)
  const catchHeader = submitBlock.slice(catchStart, catchStart + 260)
  assert.match(
    catchHeader,
    /if \(sessionRevokedRef\.current\) return\s+if \(screenRef\.current === 'pre-check'\) setWaitingSince\(null\)/,
  )
})

test('approval waits for a student click and uses the same incident', async () => {
  let polls = 0
  let resumes = 0
  const views = []
  await awaitResume({
    reportRecovery: async () => { polls++; return snapshot('RESUME_READY','APPROVED') },
    resumeTicket: async () => { resumes++; return snapshot('ACTIVE','RESUMED') },
  }, snapshot('ACTIVE','RESUMED').ticketId, 0, undefined, () => polls < 5,
  state => views.push(state), async () => {}, () => polls === 2)
  assert.equal(resumes,1)
  assert.deepEqual(views,['reporting','ready','restoring'])
})

test('CT6-B: only a server hold freezes Part and Slot, capped by the shift', () => {
  const ticket = { endTime: new Date(150000).toISOString(), shiftEndTimeUtc: new Date(100000).toISOString() }
  const hold = mergeSectionRuntime(ticket, { recoveryMode:'FREEZE', resumeState:'HOLD',
    frozenRemainingSeconds: 45, frozenRemainingSlotSeconds: 12 })
  assert.deepEqual(frozenClock(hold, 10000), {part:45, slot:12})
  assert.deepEqual(frozenClock(mergeSectionRuntime(hold, {resumeState:'RESUME_READY'}), 92000), {part:8, slot:8})
  assert.equal(frozenClock(mergeSectionRuntime(hold, {resumeState:'ACTIVE'}), 95000), null)
  assert.equal(frozenClock({...hold, recoveryMode:'NONE'}, 10000), null)
  assert.equal(getExamDeadlineMs(hold), 100000)
})
