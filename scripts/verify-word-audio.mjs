import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'

// Synthetic input only. Exercise the actual queue and HTTP client without a microphone or cloud calls.
export async function verifyWordAudio(page) {
  const result = await page.evaluate(async () => {
    const { ApiClient } = await import('/src/services/api.ts')
    const { buildTurnDraftKey, chooseLocalTake, loadTicketTurnDrafts, saveTurnDraft } = await import('/src/services/offline-draft.ts')
    const { flushPendingTurnDraftsQueue } = await import('/src/services/turn-sync.ts')
    const { REQUIRED_RECORDING_MIME_TYPE: mimeType } = await import('/src/utils/audio-format.ts')
    const ticket = { id: 'words', studentId: 'fixture', shiftId: 'test', questions: [
      { questionId: 'cloze', archetypeCode: 'ORAL_CLOZE_READ_ALOUD' },
    ] }
    const client = new ApiClient({ baseUrl: location.origin + '/api/v1' })
    const context = new AudioContext()
    const source = context.createOscillator()
    const stream = context.createMediaStreamDestination()
    source.connect(stream)
    source.start()
    await context.resume()
    const uploads = [], requests = [], proofs = [], hashes = []
    const originalFetch = window.fetch
    const originalBridge = window.kioskApi
    try {
      const takes = []
      for (const frequency of [330, 660]) {
        source.frequency.value = frequency
        const recorder = new MediaRecorder(stream.stream, { mimeType })
        const chunks = []
        const stopped = new Promise((resolve, reject) => {
          recorder.ondataavailable = event => chunks.push(event.data)
          recorder.onstop = resolve
          recorder.onerror = reject
        })
        recorder.start(100)
        const deadline = performance.now() + 8000
        while (chunks.filter(chunk => chunk.size).length < 4 && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        recorder.stop()
        await stopped
        const audio = new Blob(chunks, { type: mimeType })
        if (!audio.size) throw new Error('Chromium did not emit WebM audio')
        const decoded = await context.decodeAudioData(await audio.arrayBuffer())
        if (!decoded.length) throw new Error('Empty test recording')
        takes.push(audio)
        const digest = await crypto.subtle.digest('SHA-256', await audio.arrayBuffer())
        hashes.push(Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join(''))
      }
      window.kioskApi = { recoveryArchive: async message => {
        proofs.push(message.proof)
        return true
      } }
      let offline = false
      let blocked = 0
      window.fetch = async (url, init) => {
        if (offline) {
          blocked++
          throw new TypeError('Failed to fetch')
        }
        const path = new URL(url).pathname
        if (path.startsWith('/fixture/')) {
          uploads.push({ path, type: init.headers['Content-Type'], bytes: [...new Uint8Array(await init.body.arrayBuffer())] })
          return new Response(null, { status: 204 })
        }
        const body = JSON.parse(init.body)
        const item = body.questionItemId
        const base = '/api/v1/official-exams/tickets/words/questions/cloze/'
        if (path === base + 'audio-upload-authorizations') {
          return Response.json({ objectKey: item, fileName: item + '.webm', uploadUrl: location.origin + '/fixture/' + item,
            expiresAt: new Date(Date.now() + 60000).toISOString() })
        }
        if (path !== base + 'answers' || init.method !== 'PUT') throw new Error('Unexpected request')
        requests.push([item, body.confirmedTakeNumber, body.localRecordingCount, body.audioHashSha256, body.audioObjectKey])
        return Response.json({ ticketId: ticket.id, examQuestionId: 'cloze', followUpIndex: 0,
          questionItemId: requests.length === 1 ? 'second' : item, submissionId: 'sub-' + item,
          audioHashSha256: body.audioHashSha256, status: 'RECORDED', recordingCount: item === 'single' ? 1 : 2 })
      }
      const flush = () => flushPendingTurnDraftsQueue({ apiClient: client, ticket, requestFollowUp: false })
      for (const [item, selected] of [['first', 1], ['second', 2], ['single', 1]]) {
        const draftKey = buildTurnDraftKey(ticket.id, 'cloze', 0, item)
        const metadata = {
          draftKey, ticketId: ticket.id, studentId: ticket.studentId, shiftId: ticket.shiftId,
          questionId: 'cloze', questionItemId: item, followUpIndex: 0, createdAt: new Date().toISOString(),
          stage: 'RECORDED',
          transcriptWhisper: '', timeSpentSeconds: 1, isManuallyEdited: false,
        }
        if (item === 'single') {
          await saveTurnDraft({ audio: takes[0], metadata: { ...metadata, sha256: hashes[0], queued: true } })
        } else {
          for (const [i, audio] of takes.entries()) {
            await saveTurnDraft({ audio, metadata: { ...metadata, reviewCount: i + 1, sha256: hashes[i] } })
          }
          offline = true
          await chooseLocalTake(ticket, draftKey, selected, false, Date.now())
          const before = blocked
          await flush()
          if (blocked !== before) throw new Error('Preview was sent without confirmation')
          await chooseLocalTake(ticket, draftKey, selected, true, Date.now())
          const failed = await flush().then(() => false, () => true)
          const [local] = await loadTicketTurnDrafts(ticket.id)
          if (!failed || blocked === before || local?.metadata.selectedTakeNumber !== selected ||
              !local.metadata.queued || local.metadata.sha256 !== hashes[selected - 1]) {
            throw new Error('Offline retry lost the locked choice')
          }
          offline = false
        }
        if (item === 'first') {
          const failure = await flush().then(() => null, error => error.message)
          const [pending] = await loadTicketTurnDrafts(ticket.id)
          if (failure !== 'Unexpected audio receipt' || proofs.length || pending?.metadata.draftKey !== draftKey) {
            throw new Error('Cross-word receipt did not preserve the pending answer')
          }
        }
        await flush()
      }
      // Persist two equal sets of choices before killing the renderer. Only one is confirmed.
      const owner = { id: 'restart-words', studentId: 'fixture', shiftId: 'test', deviceId: 'old-device' }
      window.kioskApi.sealAnswer = async (_id, _question, _item, hash) => ({ key: 'before-crash', signature: hash, elapsedMs: 100 })
      for (const item of ['preview', 'confirmed']) {
        const draftKey = buildTurnDraftKey(owner.id, 'cloze', 0, item)
        for (const [i, audio] of takes.entries()) {
          await saveTurnDraft({ audio, metadata: {
            draftKey, ticketId: owner.id, studentId: owner.studentId, shiftId: owner.shiftId, deviceId: owner.deviceId,
            questionId: 'cloze', questionItemId: item, followUpIndex: 0, createdAt: new Date().toISOString(),
            stage: 'RECORDED', reviewCount: i + 1, sha256: hashes[i],
          } }, true, () => (i + 1) * 100)
        }
        await chooseLocalTake(owner, draftKey, 1, false, 250)
        if (item === 'confirmed') await chooseLocalTake(owner, draftKey, 1, true, 260)
      }
      return { requests, uploads, proofs, hashes, owner, remaining: (await loadTicketTurnDrafts(ticket.id)).length }
    } finally {
      window.fetch = originalFetch
      window.kioskApi = originalBridge
      source.stop()
      await context.close()
    }
  })
  const { hashes, requests, uploads, proofs, remaining } = result
  assert.notEqual(hashes[0], hashes[1])
  assert.equal(remaining, 0)
  assert.equal(uploads.length, 3)
  assert.equal(proofs.length, 3)
  assert.deepEqual(requests, [
    ['first', 1, 2, hashes[0], 'first'], ['first', 1, 2, hashes[0], 'first'], ['second', 2, 2, hashes[1], 'second'],
    ['single', undefined, undefined, hashes[0], 'single'],
  ])
  for (const [i, item] of ['first', 'second', 'single'].entries()) {
    const expected = hashes[item === 'second' ? 1 : 0]
    assert.deepEqual(proofs[i], { key: 'words:cloze:' + item + ':0', hash: expected, submissionId: 'sub-' + item })
    assert.equal(uploads[i].path, '/fixture/' + item)
    assert.equal(uploads[i].type, 'audio/webm')
    const input = Buffer.from(uploads[i].bytes)
    assert.equal(createHash('sha256').update(input).digest('hex'), expected)
    if (process.env.RECORDING_TEST_FFMPEG_PATH) {
      const pcm = execFileSync(process.env.RECORDING_TEST_FFMPEG_PATH,
        ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '16000',
          '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1'], { input, timeout: 10000, windowsHide: true })
      assert.ok(pcm.length > 0 && pcm.length % 2 === 0 && pcm.some(byte => byte !== 0))
    }
  }
  if (process.env.RECORDING_TEST_FFMPEG_PATH) console.log('PASS all WebM uploads decoded as mono PCM16 at 16 kHz')
  return { owner: result.owner, hashes }
}

export async function verifyRestartedChoices(page, { owner, hashes }) {
  const result = await page.evaluate(async ticket => {
    const { loadTicketTurnDrafts, queueExpiredTakes, hasSealedExpiredTake } = await import('/src/services/offline-draft.ts')
    const { sha256HexAndBase64 } = await import('/src/utils/crypto.ts')
    const deadline = () => 300
    const other = await hasSealedExpiredTake(ticket, 'another-device', deadline)
    const authorized = await hasSealedExpiredTake(ticket, ticket.deviceId, deadline)
    const promoted = await queueExpiredTakes(ticket.id, deadline, { ticket, deviceId: ticket.deviceId })
    const drafts = await loadTicketTurnDrafts(ticket.id)
    const entries = await Promise.all(drafts.map(async ({ metadata: m, audio }) => [
      m.questionItemId, [m.selectedTakeNumber, m.queued, m.seal?.key, (await sha256HexAndBase64(audio)).hex],
    ]))
    return { other, authorized, promoted, entries: Object.fromEntries(entries) }
  }, owner)
  assert.deepEqual(result, { other: false, authorized: true, promoted: 1, entries: {
    preview: [2, true, 'before-crash', hashes[1]],
    confirmed: [1, true, 'before-crash', hashes[0]],
  } })
}
