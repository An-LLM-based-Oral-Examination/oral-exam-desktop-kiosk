import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { verifyWordAudio, verifyRestartedChoices } from './verify-word-audio.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const executablePath = process.env.RECORDING_TEST_CHROMIUM_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
if (!executablePath || !existsSync(executablePath)) {
  throw new Error('Set RECORDING_TEST_CHROMIUM_PATH to an installed Chromium browser executable.')
}
const outputRoot = path.resolve(root, '..', 'tmp')
mkdirSync(outputRoot, { recursive: true })
const profilePath = mkdtempSync(path.join(outputRoot, 'recording-journal-browser-'))
const server = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } })
server.middlewares.use('/__recording-journal-test', (_req, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end('<!doctype html><title>Disposable recording journal test</title>')
})
let context
let passed = 0
const errors = []
const launch = async () => {
  context = await chromium.launchPersistentContext(profilePath, { executablePath, headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'] })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const address = server.httpServer.address()
  await page.goto(`http://127.0.0.1:${address.port}/__recording-journal-test`)
  return page
}
const check = (name) => { passed++; console.log(`PASS ${name}`) }
try {
  await server.listen()
  let page = await launch()
  await page.evaluate(async () => {
    // Exercise the additive v1 -> v2 index upgrade without deleting existing profile records.
    const legacy = await new Promise((resolve, reject) => {
      const request = indexedDB.open('oral-exam-recording-journal', 1)
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('records', { keyPath: 'id' })
        store.createIndex('byTicketId', 'ticketId')
        store.createIndex('byCaptureId', 'captureId')
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const legacyWrite = legacy.transaction('records', 'readwrite')
    legacyWrite.objectStore('records').put({ id: 'legacy-sentinel', preserved: true })
    await new Promise((resolve, reject) => {
      legacyWrite.oncomplete = resolve
      legacyWrite.onabort = () => reject(legacyWrite.error)
    })
    legacy.close()
    const journal = await import('/src/services/recording-journal.ts')
    const metadata = {
      captureId: 'interrupted', ticketId: 'test-ticket', deviceId: 'test-device',
      studentId: 'test-student', shiftId: 'test-shift', questionId: 'test-question',
      questionItemId: 'item-a', sectionId: 'section-a', slotId: 'slot-a', followUpIndex: 0,
      parentSubmissionId: null, followUpPrompt: null, startedAtUtc: '2026-12-11T12:00:00Z', mimeType: 'audio/webm',
    }
    const writer = await journal.createRecordingCapture(metadata)
    metadata.questionId = 'changed-question'
    await Promise.all([writer.append(new Blob(['first'])), writer.append(new Blob([' second']))])
    await writer.flush()
    await journal.createRecordingCapture({ ...writer.metadata, captureId: 'empty-interruption' })
    const audioContext = new AudioContext()
    const oscillator = audioContext.createOscillator()
    const destination = audioContext.createMediaStreamDestination()
    oscillator.connect(destination)
    oscillator.start()
    await audioContext.resume()
    const { startEvidenceAudioRecorder } = await import('/src/services/evidence-audio-recorder.ts')
    let audioWriter
    const session = await startEvidenceAudioRecorder({
      stream: destination.stream,
      metadata: { ...writer.metadata, captureId: 'real-audio', ticketId: 'audio-ticket', priorCount: 0 },
      repository: { createCapture: async (scope) => { audioWriter = await journal.createRecordingCapture(scope); return audioWriter } },
    })
    const deadline = performance.now() + 25_000
    while (performance.now() < deadline) {
      const [summary] = await journal.listRecordingEvidenceSummaries('audio-ticket', 'test-device')
      if (summary.chunkCount >= 10) break
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    await audioWriter.flush()
    // The audio clock is now running. Persist a separate, short word before the same crash.
    const word = await startEvidenceAudioRecorder({
      stream: destination.stream,
      metadata: { ...writer.metadata, captureId: 'short-word', ticketId: 'word-ticket', priorCount: 0 },
      repository: journal.recordingEvidenceRepository,
    })
    window.shortWord = word
    const wordDeadline = performance.now() + 5000
    while (performance.now() < wordDeadline) {
      const [summary] = await journal.listRecordingEvidenceSummaries('word-ticket', 'test-device')
      if (summary.chunkCount >= 3) break
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    window.keepRecordingAlive = { session, oscillator, audioContext, audioWriter }
    // Intentionally omit stop(), as happens if the recording process disappears.
  })
  const devtools = await context.newCDPSession(page)
  const crashed = page.waitForEvent('crash', { timeout: 5_000 })
  // CDP may reject when its target dies. The actual crash event is mandatory proof.
  void devtools.send('Page.crash').catch(() => undefined)
  await crashed
  await context.close()
  context = null
  page = await launch()
  const restored = await page.evaluate(async () => {
    const { loadRecordingCaptures } = await import('/src/services/recording-journal.ts')
    const captures = await loadRecordingCaptures('test-ticket', 'test-device')
    return Promise.all(captures.map(async (capture) => ({
      id: capture.metadata.captureId, question: capture.metadata.questionId, state: capture.state,
      chunks: capture.persistedChunkCount, text: await capture.audio.text(),
    })))
  })
  assert.deepEqual(restored.find((capture) => capture.id === 'interrupted'), {
    id: 'interrupted', question: 'test-question', state: 'RECORDING', chunks: 2, text: 'first second',
  })
  assert.equal(restored.find((capture) => capture.id === 'empty-interruption').chunks, 0)
  check('browser process restart preserves emitted chunks and interrupted scope, including an empty capture')
  const recoveredAudio = await page.evaluate(async () => {
    const { loadRecordingCaptures } = await import('/src/services/recording-journal.ts')
    const [capture] = await loadRecordingCaptures('audio-ticket', 'test-device')
    const audioContext = new AudioContext()
    try {
      const decoded = await audioContext.decodeAudioData(await capture.audio.arrayBuffer())
      return { seconds: decoded.duration, chunks: capture.persistedChunkCount, state: capture.state }
    } finally { await audioContext.close() }
  })
  assert.ok(recoveredAudio.seconds > 0.25, 'Persisted WebM prefix must contain decodable audio after renderer crash')
  assert.ok(recoveredAudio.chunks > 0)
  assert.equal(recoveredAudio.state, 'RECORDING')
  check('real MediaRecorder WebM chunks remain decodable after renderer crash and process restart')

  const shortWord = await page.evaluate(async () => {
    const { listRecordingEvidenceSummaries } = await import('/src/services/recording-journal.ts')
    const { decodeRecoveredAudio } = await import('/src/services/recording-recovery.ts')
    const [summary] = await listRecordingEvidenceSummaries('word-ticket', 'test-device')
    const word = await decodeRecoveredAudio(summary, true)
    return { ms: word?.durationMs, ordinary: Boolean(await decodeRecoveredAudio(summary)) }
  })
  assert.ok(shortWord.ms >= 300 && shortWord.ms < 1500 && !shortWord.ordinary)
  check('short word survives restart without relaxing the ordinary answer duration guard')

  const recovery = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const { recordingAnswerScopeKey } = await import('/src/services/evidence-audio-recorder.ts')
    const { checkRecordingRecovery, decodeRecoveredAudio } = await import('/src/services/recording-recovery.ts')
    const [audio] = await journal.loadRecordingCaptures('audio-ticket', 'test-device', 'real-audio')
    const inspect = (metadata, count, max) => checkRecordingRecovery(metadata.ticketId, metadata.deviceId,
      recordingAnswerScopeKey(metadata), count, max)
    const single = await inspect(audio.metadata, 0, 1)
    const recovered = await decodeRecoveredAudio(single.candidate)
    const source = { ...audio.metadata, ticketId: 'grant-ticket', captureId: 'grant-source' }
    await journal.createRecordingCapture(source)
    const replacement = { ...source, captureId: 'grant-use', replacesCaptureId: 'grant-source', replacementIncidentId: 'grant-source' }
    await journal.createRecordingCapture(replacement)
    let duplicateGrantRejected = false
    try { await journal.createRecordingCapture({ ...replacement, captureId: 'grant-use-twice' }) }
    catch { duplicateGrantRejected = true }
    const afterGrant = await inspect(source, 0, 1)
    const multi = { ...audio.metadata, ticketId: 'multi', captureId: 'multi-second', priorCount: 1 }
    const writer = await journal.createRecordingCapture(multi)
    await writer.append(audio.audio)
    const interrupted = await inspect(multi, 1, 2)
    const other = await inspect({ ...multi, questionItemId: 'other' }, 1, 2)
    await writer.stop()
    const stopped = await inspect(multi, 1, 2)
    await journal.markCaptureDisposition(multi.captureId, 'HANDED_OFF')
    const staged = await inspect(multi, 1, 2)
    return { playable: recovered?.durationMs >= 1500, singleRemaining: single.remaining,
      afterGrant: afterGrant.candidate.metadata.captureId, duplicateGrantRejected,
      interrupted: interrupted.candidate.state, multipleRemaining: interrupted.remaining,
      other: Boolean(other.candidate), stopped: stopped.candidate.state, staged: Boolean(staged.candidate) }
  })
  assert.deepEqual(recovery, { playable: true, singleRemaining: 0, afterGrant: 'grant-use', duplicateGrantRejected: true,
    interrupted: 'RECORDING', multipleRemaining: 0, other: false, stopped: 'STOPPED', staged: false })
  check('recovery A/B/C validates audio after crash, scopes takes and consumes grants only once')

  const results = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const captures = await journal.loadRecordingCaptures('test-ticket', 'test-device')
    const metadata = { ...captures[0].metadata, captureId: 'stopped', ticketId: 'stopped-ticket' }
    const writer = await journal.createRecordingCapture(metadata)
    await Promise.all([writer.append(new Blob(['a'])), writer.append(new Blob(['b'])), writer.append(new Blob(['c']))])
    await writer.stop()
    const [restored] = await journal.loadRecordingCaptures('stopped-ticket', 'test-device')
    const rejects = async (operation) => { try { await operation(); return false } catch { return true } }
    return {
      text: await restored.audio.text(), count: restored.persistedChunkCount, state: restored.state,
      appendRejected: await rejects(() => writer.append(new Blob(['must not append']))),
      overwriteRejected: await rejects(() => journal.createRecordingCapture(metadata)),
      wrongDeviceRejected: await rejects(() => journal.loadRecordingCaptures('stopped-ticket', 'other-device')),
    }
  })
  assert.deepEqual(results, { text: 'abc', count: 3, state: 'STOPPED', appendRejected: true,
    overwriteRejected: true, wrongDeviceRejected: true })
  check('FIFO chunks, stop boundary, immutable capture ID and device binding')

  const abortResult = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const [capture] = await journal.loadRecordingCaptures('test-ticket', 'test-device')
    const writer = await journal.createRecordingCapture({ ...capture.metadata, captureId: 'aborted', ticketId: 'abort-ticket' })
    const originalAdd = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (value, ...args) {
      const request = originalAdd.call(this, value, ...args)
      if (value.captureId === 'aborted' && value.sequence >= 0) {
        request.addEventListener('success', () => this.transaction.abort())
      }
      return request
    }
    let rejected = false
    let stopRejected = false
    try { await writer.append(new Blob(['not committed'])) } catch { rejected = true }
    try { await writer.stop() } catch { stopRejected = true }
    IDBObjectStore.prototype.add = originalAdd
    const [restored] = await journal.loadRecordingCaptures('abort-ticket', 'test-device')
    return { rejected, stopRejected, chunks: restored.persistedChunkCount, state: restored.state }
  })
  assert.deepEqual(abortResult, { rejected: true, stopRejected: true, chunks: 0, state: 'RECORDING' })
  check('request success followed by transaction abort never counts as a saved chunk or a completed capture')

  const isolation = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const drafts = await import('/src/services/offline-draft.ts')
    const { flushPendingTurnDraftsQueue } = await import('/src/services/turn-sync.ts')
    let answerCalls = 0
    const forbiddenApi = new Proxy({}, { get: () => async () => { answerCalls++; throw new Error('Evidence must not reach submission') } })
    await flushPendingTurnDraftsQueue({ ticket: { id: 'audio-ticket' }, apiClient: forbiddenApi, requestFollowUp: false })
    await drafts.clearTicketDrafts('audio-ticket')
    const summaries = await journal.listRecordingEvidenceSummaries('audio-ticket', 'test-device')
    return { answerCalls, answerDrafts: (await drafts.loadTicketTurnDrafts('audio-ticket')).length,
      evidence: summaries.map(({ state, chunkCount }) => ({ state, hasChunks: chunkCount > 0 })) }
  })
  assert.deepEqual(isolation, { answerCalls: 0, answerDrafts: 0, evidence: [{ state: 'RECORDING', hasChunks: true }] })
  check('answer replay and answer cleanup never submit or delete interrupted evidence')

  const retention = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const [seed] = await journal.loadRecordingCaptures('test-ticket', 'test-device')
    const now = Date.parse('2026-12-12T00:00:00Z')
    const retentionMs = 30 * 86_400_000
    const expired = await journal.createRecordingCapture({ ...seed.metadata, captureId: 'expired-evidence',
      ticketId: 'expired-ticket', startedAtUtc: new Date(now - retentionMs + 3_600_000).toISOString() })
    await expired.append(new Blob(['expired prefix']))
    const kept = await journal.createRecordingCapture({ ...seed.metadata, captureId: 'kept-evidence',
      ticketId: 'kept-ticket', startedAtUtc: new Date(now - retentionMs - 3_600_000).toISOString() })
    await kept.append(new Blob(['retained prefix']))
    const originalNow = Date.now
    Date.now = () => now + 365 * 86_400_000
    try {
      const serverExpiries = new Map([['expired-ticket', new Date(now).toISOString()], ['kept-ticket', new Date(now + 1).toISOString()]])
      const missingPolicyDeleted = await journal.pruneExpiredRecordingEvidence(now + 365 * 86_400_000, new Map())
      const deleted = await journal.pruneExpiredRecordingEvidence(now, serverExpiries)
      const retained = await journal.loadRecordingCaptures('kept-ticket', 'test-device')
      return { deleted, kept: retained.map((capture) => capture.metadata.captureId),
        missingPolicyDeleted, countAtBoundary: await journal.pruneExpiredRecordingEvidence(now + 1, serverExpiries) }
    } finally { Date.now = originalNow }
  })
  assert.deepEqual(retention, { deleted: 1, kept: ['kept-evidence'], missingPolicyDeleted: 0, countAtBoundary: 1 })
  check('retention requires explicit server expiry, never infers it from capture start and ignores the operating-system clock')

  const upgrade = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('oral-exam-recording-journal', 2)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const sentinel = await new Promise((resolve) => {
        const request = db.transaction('records').objectStore('records').get('legacy-sentinel')
        request.onsuccess = () => resolve(request.result)
      })
      return { version: db.version, preserved: sentinel.preserved }
    } finally { db.close() }
  })
  assert.deepEqual(upgrade, { version: 2, preserved: true })
  check('v1 to v2 migration preserves existing profile records')

  const integrityResult = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('oral-exam-recording-journal', 2)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const read = (id) => new Promise((resolve) => {
      const request = database.transaction('records').objectStore('records').get(id)
      request.onsuccess = () => resolve(request.result)
    })
    const write = (record) => new Promise((resolve, reject) => {
      const tx = database.transaction('records', 'readwrite')
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
      tx.objectStore('records').put(record)
    })
    const original = await read('stopped:0')
    const damaged = original.ciphertext.slice(0)
    new Uint8Array(damaged)[0] ^= 1
    await write({ ...original, ciphertext: damaged })
    let corruptedRejected = false
    try { await journal.loadRecordingCaptures('stopped-ticket', 'test-device') } catch { corruptedRejected = true }
    const retained = Boolean(await read('stopped:0'))
    await write(original)
    const [restored] = await journal.loadRecordingCaptures('stopped-ticket', 'test-device')
    // Authenticated sequence data also detects moving a chunk under a different sequence number.
    await write({ ...original, sequence: 9 })
    let reorderedRejected = false
    try { await journal.loadRecordingCaptures('stopped-ticket', 'test-device') } catch { reorderedRejected = true }
    database.close()
    return { corruptedRejected, reorderedRejected, retained, restored: await restored.audio.text() }
  })
  assert.deepEqual(integrityResult, { corruptedRejected: true, reorderedRejected: true, retained: true, restored: 'abc' })
  check('corrupted or reordered encrypted chunks fail without deleting evidence')
  const missingChunk = await page.evaluate(async () => {
    const journal = await import('/src/services/recording-journal.ts')
    const database = await new Promise((resolve) => {
      const request = indexedDB.open('oral-exam-recording-journal', 2)
      request.onsuccess = () => resolve(request.result)
    })
    const transaction = database.transaction('records', 'readwrite')
    transaction.objectStore('records').delete('real-audio:0')
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve
      transaction.onabort = () => reject(transaction.error)
    })
    let rejected = false
    try { await journal.loadRecordingCaptures('audio-ticket', 'test-device') } catch { rejected = true }
    database.close()
    return rejected
  })
  assert.equal(missingChunk, true)
  check('missing chunks in interrupted captures are detected by the atomically committed manifest')
  const receiptTime = Date.parse('2026-12-20T10:00:00Z')
  const reconciled = await page.evaluate(async now => {
    const receipts = await import('/src/services/submission-receipts.ts')
    window.kioskApi = { recoveryArchive: async () => true }
    for (const id of ['final', 'blocked', 'pending']) {
      await receipts.recordAnswerReceipt(id, id + ':q:root:0', 'b'.repeat(64), 'submission-' + id, new Blob(['audio']))
    }
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('oral-exam-desktop-kiosk')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const tx = req.result.transaction('encrypted-drafts', 'readwrite')
        tx.objectStore('encrypted-drafts').put({ id: 'blocked' })
        tx.oncomplete = () => { req.result.close(); resolve() }
        tx.onabort = () => reject(tx.error)
      }
    })
    const reconcile = id => receipts.reconcileSubmission(id, now, id === 'pending', 'v1', async () => ({
      ticketId: id, status: 'SUBMITTED', submittedAt: new Date(now).toISOString(), totalSubmissions: 1,
      examConfigVersion: 'v1', requiredAnswers: [{ questionId: 'q', questionItemId: null, followUpIndex: 0,
        state: 'RECEIVED', answerKind: 'AUDIO', submissionId: 'submission-' + id, sha256: 'b'.repeat(64) }],
    }), 'owner')
    return [await reconcile('final'), await reconcile('blocked'), await reconcile('pending')]
  }, receiptTime)
  assert.deepEqual(reconciled, [true, false, false])
  await context.close()
  page = await launch()
  const pruned = await page.evaluate(async now => {
    const { pruneSubmissionReceipts } = await import('/src/services/submission-receipts.ts')
    const deadline = now + 10 * 86_400_000
    window.kioskApi = { recoveryArchive: async () => true }
    const session = { studentId: 'owner', getStatus: async id => ({
      ticketId: id, status: 'SUBMITTED', submittedAt: new Date(now).toISOString(), totalSubmissions: 1,
      examConfigVersion: 'v1', requiredAnswers: [{ questionId: 'q', questionItemId: null, followUpIndex: 0,
        state: 'RECEIVED', answerKind: 'AUDIO', submissionId: 'submission-' + id, sha256: 'b'.repeat(64) }],
    }) }
    return [await pruneSubmissionReceipts(deadline - 1, session), await pruneSubmissionReceipts(deadline, session),
      await pruneSubmissionReceipts(deadline + 1, session)]
  }, receiptTime)
  assert.deepEqual(pruned, [0, 2, 0])
  check('only reconciled receipts expire at ten days across a Chromium restart')
  const choices = await verifyWordAudio(page)
  check('single take, offline preview, confirmed take 1/2, retry and cross-word receipt')
  const kill = await context.newCDPSession(page)
  const died = page.waitForEvent('crash', { timeout: 5000 })
  void kill.send('Page.crash').catch(() => undefined)
  await died
  await context.close()
  page = await launch()
  await verifyRestartedChoices(page, choices)
  check('after renderer crash and restart, sealed recovery keeps confirmed take 1 and promotes unconfirmed take 2')
  assert.deepEqual(errors, [])
  console.log(`${passed}/${passed} browser recording journal checks passed. Disposable profile: ${profilePath}`)
} finally {
  await context?.close()
  await server.close()
}
