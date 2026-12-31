// Real Web Audio and IndexedDB. The input and the server responses are test fixtures.
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

const server = await createServer({
  appType: 'custom', configFile: false, logLevel: 'error', cacheDir: 'node_modules/.tmp/oes-ui-dialogue',
  server: { host: '127.0.0.1', port: 0, hmr: false }, oxc: { jsx: { runtime: 'automatic' } },
})
server.middlewares.use('/test', (_, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end('<!doctype html><meta charset=utf-8><div class=practice-exam-shell><div id=root></div></div>')
})
await server.listen()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(9000)
  const source = (await server.transformRequest('/src/main.tsx')).code
  const react = source.match(/from "([^"]*\/react\.js[^"]*)"/)[1]
  const client = source.match(/from "([^"]*react-dom_client[^"]*)"/)[1]
  for (const mode of ['TEXT_ONLY', 'AUDIO_ONLY', 'AUDIO_AND_TEXT']) {
    await page.goto(server.resolvedUrls.local[0] + 'test')
    await page.evaluate(async ([react, client, mode]) => {
      const { default: R } = await import(react)
      const { default: C } = await import(client)
      const { ExamLanguageContext } = await import('/src/i18n/exam.ts')
      const { useRoleplaySession } = await import('/src/hooks/useRoleplaySession.ts')
      const { TimedRoleplay } = await import('/src/components/TimedRoleplay.tsx')
      const { ApiProblemError } = await import('/src/services/api.ts')
      await import('/src/styles/app.css')
      await import('/src/styles/exam-workspace.css')
      const ctx = new AudioContext()
      const input = ctx.createMediaStreamDestination()
      window.speak = async (seconds = 0.45) => {
        await ctx.resume()
        const tone = ctx.createOscillator()
        tone.connect(input)
        tone.start()
        tone.stop(ctx.currentTime + seconds)
      }
      // Short PCM fixture for the reply.
      const data = new Uint8Array(44 + 16000)
      const view = new DataView(data.buffer)
      data.set(new TextEncoder().encode('RIFF'))
      data.set(new TextEncoder().encode('WAVEfmt '), 8)
      data.set(new TextEncoder().encode('data'), 36)
      for (const [offset, value] of [[4, data.length - 8], [16, 16], [24, 8000], [28, 16000], [40, 16000]]) view.setUint32(offset, value, true)
      for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true)
      const calls = window.calls = []
      const api = {
        roleplayAudio: async () => {
          calls.push('audio')
          if (window.ttsUnavailable) throw new ApiProblemError({ errorCode: 'ROLEPLAY_AUDIO_UNAVAILABLE' }, 409)
          return { audioBase64: btoa(String.fromCharCode(...data)), contentType: 'audio/wav', playbackState: 'NOT_PLAYED' }
        },
        roleplayPlayback: async (ticket, id, state) => {
          calls.push(state)
          if (state === 'COMPLETED' && window.offline) throw Error('Offline')
          if (state === 'PLAYING' && window.delayAck) {
            const now = Date.now
            Date.now = () => now() + 22_000
            setTimeout(() => { Date.now = now }, 100)
          }
        },
      }
      const q = { archetypeCode: 'AI_ROLEPLAY', questionId: 'q', roleplayResponseMode: mode }
      function Student({ saved, age }) {
        const [reply, setReply] = R.useState(saved)
        const [online, setOnline] = R.useState(true)
        window.setOnline = value => { window.offline = !value; setOnline(value) }
        const session = useRoleplaySession({ id: mode, questions: [q] }, 0, online, reply?.followUpIndex)
        R.useEffect(() => {
          if (saved) session.mark('q', 1, 'ready', undefined, Date.now() - age)
        }, [])
        window.student = session
        return R.createElement(TimedRoleplay, {
          ticketId: mode, questionId: 'q', mode, role: 'Assistant', online, stream: input.stream,
          dialogueApi: api, session, reply,
          onRetryConversation: () => {
            const { index, submissionId, retryAttempts } = session.failedReply
            calls.push(['retry', submissionId, retryAttempts + 1])
            session.mark('q', index, 'thinking')
            setTimeout(() => session.mark('q', index, 'review', undefined, undefined,
              { submissionId, retryAttempts: retryAttempts + 1 }), 100)
          },
          onVoiceStart: async stream => {
            if (stream.getAudioTracks()[0]?.readyState !== 'live') throw Error('missing delayed feed')
            calls.push('record')
            session.mark('q', reply?.followUpIndex ?? 0, 'answering')
            return true
          },
          onVoiceEnd: () => {
            calls.push('save')
            const index = reply?.followUpIndex ?? 0
            session.mark('q', index, 'sending')
            setTimeout(() => {
              session.mark('q', index + 1, 'ready')
              setReply({ parentSubmissionId: mode + index, followUpIndex: index + 1, prompt: 'Your repair costs fifty dollars.' })
            }, 100)
          },
          onFinishConversation: () => session.mark('q', reply?.followUpIndex ?? 0, 'complete'),
        })
      }
      const root = C.createRoot(document.querySelector('#root'))
      let key = 0
      window.mount = (id, age = 0, roleplayPlaybackState) => {
        calls.length = 0
        const saved = id ? { parentSubmissionId: id, followUpIndex: 1, prompt: 'Your repair costs fifty dollars.', roleplayPlaybackState } : null
        root.render(R.createElement(ExamLanguageContext.Provider, { value: 'en' },
          R.createElement(Student, { saved, key: ++key, age })))
      }
      window.mount()
    }, [react, client, mode])
    const button = name => page.getByRole('button', { name, exact: true })
    await button('Start conversation').waitFor()
    for (const [width, height] of [[1024, 600], [1920, 1080]]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(() => { document.querySelector('#root').style.width = '60vw' })
      assert(await page.locator('.timed-dialogue').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await page.evaluate(() => window.setOnline(false))
    await page.getByText('Waiting for connection').waitFor()
    assert(await button('Start conversation').isDisabled())
    await page.evaluate(() => window.setOnline(true))
    await button('Start conversation').click()
    await button('Pause').click()
    assert.equal(await page.evaluate(() => window.student.locked), false)
    await button('Finish conversation').click()
    await page.getByText(/You haven't recorded any answers yet/).waitFor()
    await button('Cancel').click()
    await button('Resume conversation').click()
    await page.evaluate(() => window.speak())
    await page.waitForFunction(() => window.student.locked)
    await page.waitForFunction(() => window.student.phase === 'listening')
    const hasVoice = mode !== 'TEXT_ONLY'
    if (hasVoice) await page.waitForFunction(() => window.calls.includes('COMPLETED'))
    assert.deepEqual(await page.evaluate(() => window.calls), ['record', 'save', ...(hasVoice ? ['audio','PLAYING','COMPLETED'] : [])])
    assert.equal(await page.getByText('Your repair costs fifty dollars.').count(), mode === 'AUDIO_ONLY' ? 0 : 1)
    if (mode === 'AUDIO_AND_TEXT') {
      for (let i = 0; i < 3; i++) {
        await button('Replay').click()
        await page.waitForFunction(() => window.student.phase === 'playing')
        await page.evaluate(() => window.speak())
        await page.waitForFunction(() => window.student.phase === 'listening')
      }
      assert.equal(await page.evaluate(() => window.calls.filter(x => x === 'audio').length), 1)
      assert.equal(await page.evaluate(() => window.calls.filter(x => x === 'record').length), 1)
    } else assert.equal(await button('Replay').count(), 0)
    await button('Finish conversation').click()
    await page.getByText(/Your recorded answers will be kept/).waitFor()
    await page.getByRole('dialog').getByRole('button', { name:'Finish conversation' }).click()
    await page.getByText('Conversation completed').waitFor()
    assert.equal(await page.evaluate(() => window.student.locked), false)
    if (hasVoice) {
      await page.evaluate(() => window.mount('recover-playing'))
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'playing')
      await page.evaluate(() => window.setOnline(false))
      await page.waitForFunction(() => window.student.phase === 'listening')
      await page.evaluate(() => window.speak())
      await page.waitForTimeout(650)
      assert.deepEqual(await page.evaluate(() => window.calls), ['audio', 'PLAYING', 'COMPLETED'])
      await page.evaluate(() => window.setOnline(true))
      await button('Pause').waitFor()
      await page.waitForFunction(() => window.calls.filter(c => c === 'COMPLETED').length === 2)
      await page.evaluate(() => window.mount('recover-playing'))
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      assert.deepEqual(await page.evaluate(() => window.calls), [], 'do not play a completed response after a restart')
      await page.evaluate(async mode => {
        const { playbackDecision } = await import('/src/services/roleplay-journal.ts')
        await playbackDecision(mode, 'lost-completion', 'completed')
        window.mount('lost-completion', 0, 'NOT_PLAYED')
      }, mode)
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening' && window.calls.includes('COMPLETED'))
      assert.deepEqual(await page.evaluate(() => window.calls), ['PLAYING', 'COMPLETED'], 'recover the acknowledgement only')
    }
    if (mode === 'AUDIO_AND_TEXT') {
      // The student resumes and speaks immediately after the AI has finished.
      // Listening is not a guarantee that the microphone has been silent for 3 seconds.
      await page.evaluate(() => window.speak(1))
      await page.waitForFunction(() => window.calls.includes('record'))
      assert.equal(await button('Finish conversation').count(), 0)
      assert.equal(await button('Replay').count(), 0)
      await page.waitForFunction(() => window.calls.includes('save'))
      await page.waitForFunction(() => window.student.phase === 'listening')
      await button('Finish conversation').click()
      await button('Cancel').click()
      await page.evaluate(() => { window.delayAck = 1800; window.mount('slow-ack', 13700) })
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.calls.includes('PLAYING'))
      await page.waitForTimeout(2000)
      assert.equal(await page.evaluate(() => window.student.phase), 'listening', 'late PLAYING must not start audio after the TTS deadline')
      assert.equal(await page.getByText('Your repair costs fifty dollars.').count(), 1)
      assert.equal(await button('Replay').count(), 0)
      await page.evaluate(() => { window.delayAck = 0; window.mount('already-late', 16000) })
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      await page.waitForFunction(() => window.calls.includes('COMPLETED'))
      assert.deepEqual(await page.evaluate(() => window.calls), ['audio', 'PLAYING', 'COMPLETED'], 'a late LLM reply still gets its own audio budget')
      await page.evaluate(() => { window.ttsUnavailable = true; window.mount('fallback') })
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      assert.deepEqual(await page.evaluate(() => window.calls), ['audio'])
      assert.equal(await page.getByText('Your repair costs fifty dollars.').count(), 1)
      await page.evaluate(() => { window.ttsUnavailable = false; window.mount('fallback') })
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      assert.deepEqual(await page.evaluate(() => window.calls), [], 'a remount must not play an abandoned late response')
    }
    await page.evaluate(() => window.mount())
    await button('Start conversation').waitFor()
    const dots = page.locator('.dialogue-thinking[aria-hidden="true"] i')
    await page.evaluate(() => window.student.mark('q', 0, 'thinking'))
    await page.getByText('Thinking', { exact: true }).waitFor()
    assert.deepEqual(await dots.evaluateAll(nodes => nodes.map(el => getComputedStyle(el).animationDelay)), ['0s', '0.15s', '0.3s'])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.deepEqual(await dots.evaluateAll(nodes => nodes.map(el => getComputedStyle(el).animationName)), ['none', 'none', 'none'])
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => window.setOnline(false))
    await page.getByText('Waiting for connection').waitFor()
    assert.equal(await dots.count(), 0)
    await page.evaluate(() => { window.setOnline(true); window.student.mark('q', 1, 'listening') })
    await dots.first().waitFor({ state: 'detached' })
    await page.evaluate(() => window.student.mark('q', 1, 'thinking', undefined, Date.now() - 16000))
    await page.getByText(/taking longer/).waitFor()
    assert.equal(await dots.count(), 0)
    await page.evaluate(() => window.setOnline(false))
    assert.deepEqual(await page.evaluate(() => [window.student.locked, window.student.pending]), [true, true])
    await page.evaluate(() => window.mount())
    await button('Start conversation').waitFor()
    await page.evaluate(() => window.student.mark('q', 0, 'thinking', undefined, Date.now() - 31000))
    await page.getByText(/keep waiting/).waitFor()
    assert.equal(await dots.count(), 0)
    await button('Finish conversation').click()
    await page.keyboard.press('Enter')
    assert(await page.getByRole('dialog').isVisible())
    await button('Cancel').click()
    await page.evaluate(() => window.student.mark('q', 0, 'review'))
    await page.getByText(/Finish the conversation to switch/).waitFor()
    assert.equal(await button('Try again').count(), 0)
    await page.evaluate(() => window.student.mark('q', 0, 'review', undefined, undefined, { submissionId: 'saved-1', retryAttempts: 0 }))
    await button('Try again').waitFor()
    await page.evaluate(() => window.setOnline(false))
    assert(await button('Try again').isDisabled())
    await page.evaluate(() => window.setOnline(true))
    await button('Try again').click()
    await page.waitForFunction(() => window.student.failedReply?.retryAttempts === 1)
    await button('Try again').click()
    await page.waitForFunction(() => window.student.failedReply?.retryAttempts === 2)
    assert.equal(await button('Try again').count(), 0)
    assert.deepEqual(await page.evaluate(() => window.calls), [['retry', 'saved-1', 1], ['retry', 'saved-1', 2]])
    await page.getByText(/Your answer is saved/).waitFor()
    assert.equal(await dots.count(), 0)
    assert.deepEqual(await page.evaluate(() => [window.student.locked, window.student.pending]), [true, true])
    await button('Finish conversation').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Finish conversation' }).click()
    await page.evaluate(() => window.student.mark('q', 1, 'ready'))
    await page.waitForFunction(() => !window.student.locked && window.student.phase === 'complete')
    console.log(mode, 'PASS')
  }
  // RP-28 / RP-49. Simulate an acknowledged third turn whose HTTP response was lost.
  // Reload the renderer to discard every in-memory flag before replaying the encrypted draft.
  await page.goto(server.resolvedUrls.local[0] + 'test')
  const receipt = await page.evaluate(async () => {
    const { buildTurnDraftKey, saveTurnDraft } = await import('/src/services/offline-draft.ts')
    const { roleplayDecision } = await import('/src/services/roleplay-journal.ts')
    const { sha256HexAndBase64 } = await import('/src/utils/crypto.ts')
    const audio = new Blob(['third'], { type: 'audio/webm' })
    const { hex } = await sha256HexAndBase64(audio)
    const draftKey = buildTurnDraftKey('ticket', 'q', 2, null)
    await saveTurnDraft({ metadata: { draftKey, ticketId: 'ticket', questionId: 'q', followUpIndex: 2,
      parentSubmissionId: 'second', sha256: hex, stage: 'AUDIO_UPLOADED', queued: true,
      objectKey: 'third.webm', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, audio })
    await roleplayDecision('ticket', 'q', 'sealed')
    return { questionId: 'q', followUpIndex: 2, submissionId: 'third', parentSubmissionId: 'second',
      audioHashSha256: hex, roleplayResponseMode: 'TEXT_ONLY' }
  })
  await page.reload()
  const recovery = await page.evaluate(async row => {
    const { flushPendingTurnDraftsQueue } = await import('/src/services/turn-sync.ts')
    const { loadTicketTurnDrafts } = await import('/src/services/offline-draft.ts')
    const events = []
    window.kioskApi = { recoveryArchive: async ({ proof }) => { events.push(proof.submissionId); return true } }
    const ticket = { id: 'ticket', questions: [{ questionId: 'q', archetypeCode: 'AI_ROLEPLAY', roleplayResponseMode: 'TEXT_ONLY' }] }
    const apiClient = { getTicketState: async () => { events.push('lookup'); return { ticketId: ticket.id, followUps: [row] } } }
    for (let i = 0; i < 2; i++) await flushPendingTurnDraftsQueue({ ticket, apiClient, requestFollowUp: true,
      onAccepted: (_, response) => events.push(response.canRequestFollowUp) })
    const { flushRoleplayDecisions } = await import('/src/services/roleplay-journal.ts')
    ticket.questions[0].roleplayFinished = true
    apiClient.finishRoleplay = async () => { events.push('finish') }
    await flushRoleplayDecisions(apiClient, ticket)
    await flushRoleplayDecisions(apiClient, ticket)
    return { events, pending: (await loadTicketTurnDrafts(ticket.id)).length }
  }, receipt)
  assert.deepEqual(recovery, { events: ['lookup', 'third', false, 'finish'], pending: 0 })
  console.log('RP-28/49 third turn after reload PASS')
  assert.deepEqual(errors, [])
  const roomsTest = process.argv.includes('--rooms')
  if (process.argv.includes('--load') || roomsTest) {
    const cohorts = roomsTest ? [[24, 10], [72, 10], [120, 10]] : [[30, 10], [60, 20], [100, 30]]
    for (const [tickets, turns] of cohorts) {
      const client = await browser.newPage()
      await client.goto(server.resolvedUrls.local[0] + 'test')
      const metrics = await client.evaluate(simulateTickets, { tickets, turns, roomsTest })
      console.log(JSON.stringify(metrics))
      for (const key of ['uploads', 'submitted', 'archived']) assert.equal(metrics[key], tickets * turns)
      assert.equal(metrics.restored, tickets)
      assert.equal(metrics.retried, roomsTest ? tickets : 0)
      if (roomsTest) assert.equal(metrics.rooms, tickets / 24)
      assert.equal(metrics.pending, 0)
      await client.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}

// One isolated browser context per cohort. Real local persistence and turn sync,
// synthetic blobs and in-process responses. This does not measure API throughput.
async function simulateTickets({ tickets, turns, roomsTest }) {
  const { executeTurnUploadAndSubmit } = await import('/src/services/turn-sync.ts')
  const { buildTurnDraftKey, loadTicketTurnDrafts, saveTurnDraft } = await import('/src/services/offline-draft.ts')
  const { VoiceGate, restoredReply, captionAt } = await import('/src/utils/roleplay-turn.ts')
  const modes = ['AUDIO_ONLY', 'AUDIO_AND_TEXT', 'TEXT_ONLY']
  const cohort = Array.from({ length: tickets }, (_, i) => ({
    id: crypto.randomUUID(), studentId: 's' + i, shiftId: 'room-' + Math.floor(i / (roomsTest ? 24 : 15)),
    questions: [{ questionId: 'q', archetypeCode: 'AI_ROLEPLAY', roleplayResponseMode: modes[i % 3] }],
  }))
  const times = []
  const submitted = new Set()
  const archived = new Set()
  let uploads = 0, restored = 0, pending = 0, retried = 0
  window.kioskApi = {
    recoveryArchive: async ({ ticket, proof }) => {
      if (!proof.key.startsWith(ticket + ':') || proof.submissionId !== proof.key ||
          !submitted.has(proof.key) || archived.has(proof.key))
        throw Error('Unexpected or duplicate receipt')
      archived.add(proof.key)
      return true
    },
  }
  const start = performance.now()
  for (let index = 0; index < turns; index++) {
    const offline = index === Math.floor(turns / 2)
    const batch = cohort.map(ticket => ({
      ticket, key: buildTurnDraftKey(ticket.id, 'q', index),
      audio: new Blob([new Uint8Array(4096), ticket.id, String(index)], { type: 'audio/webm' }),
    }))
    if (offline) {
      await Promise.all(batch.map(({ ticket, key, audio }) => saveTurnDraft({
        metadata: {
          ticketId: ticket.id, studentId: ticket.studentId, shiftId: ticket.shiftId, questionId: 'q',
          draftKey: key, followUpIndex: index, queued: true, stage: 'RECORDED',
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        }, audio,
      })))
    }
    await Promise.all(batch.map(async ({ ticket, key, audio }) => {
      const since = performance.now()
      const gate = new VoiceGate()
      gate.sample(.1, 0)
      if (!gate.sample(.1, 80).start || !gate.sample(0, 3080).stop) throw Error('Speech boundary')
      let resume
      if (offline) {
        const local = await loadTicketTurnDrafts(ticket.id)
        if (local.length !== 1 || local[0].metadata.draftKey !== key ||
            await local[0].audio.text() !== await audio.text()) throw Error('Wrong local recording')
        audio = local[0].audio
        resume = local[0].metadata
        restored++
      }
      let disconnected = roomsTest && offline
      const outage = new TypeError('Failed to fetch')
      const apiClient = {
        createQuestionAudioUploadAuthorization: async () => ({
          objectKey: key, uploadUrl: 'http://localhost', headers: {}, expiresAt: new Date(Date.now() + 60000).toISOString(),
        }),
        uploadAudio: async (auth, blob) => {
          if (disconnected) throw outage
          if (auth.objectKey !== key || await blob.text() !== await audio.text()) throw Error('Wrong upload')
          uploads++
        },
        submitQuestionAnswer: async (ticketId, questionId, answer) => {
          if (ticketId !== ticket.id || questionId !== 'q' || submitted.has(key) || answer.audioObjectKey !== key)
            throw Error('Unexpected or duplicate submission')
          submitted.add(key)
          return { submissionId: key, questionId, ticketId, followUpIndex: index, audioHashSha256: answer.audioHashSha256 }
        },
      }
      const send = () => executeTurnUploadAndSubmit({
        ticket, questionId: 'q', apiClient, followUpIndex: index, audio, timeSpentSeconds: 4,
        parentSubmissionId: index ? buildTurnDraftKey(ticket.id, 'q', index - 1) : null, followUpPrompt: null,
        rawVoiceTranscript: null, finalTranscript: '', isManuallyEdited: false, resume,
      })
      if (disconnected) {
        try {
          await send()
          throw Error('Unexpected success offline')
        } catch (error) {
          if (error !== outage) throw error
        }
        const drafts = await loadTicketTurnDrafts(ticket.id)
        if (drafts.length !== 1 || drafts[0].metadata.draftKey !== key ||
            await drafts[0].audio.text() !== await audio.text() || submitted.has(key) || archived.has(key))
          throw Error('Draft lost or prematurely acknowledged')
        resume = drafts[0].metadata
        audio = drafts[0].audio
        disconnected = false
        retried++
      }
      await send()
      const question = ticket.questions[0]
      const prompt = 'When is your exam?'
      const reply = restoredReply(question, {
        submissionId: key, followUpIndex: index, followUpGenerationStatus: 'GENERATED', generatedFollowUpPrompt: prompt,
      })
      if (reply?.followUpIndex !== index + 1 ||
          (question.roleplayResponseMode === 'AUDIO_ONLY' ? reply.prompt !== '' : captionAt(reply.prompt, 1) !== prompt))
        throw Error('Unexpected reply')
      times.push(performance.now() - since)
    }))
  }
  for (const ticket of cohort) pending += (await loadTicketTurnDrafts(ticket.id)).length
  times.sort((a, b) => a - b)
  const percentile = p => Math.round(times[Math.ceil(times.length * p) - 1])
  return {
    tickets, turns, rooms: new Set(cohort.map(t => t.shiftId)).size, uploads, submitted: submitted.size,
    archived: archived.size, pending, restored, retried, p50: percentile(.5), p95: percentile(.95),
    elapsedMs: Math.round(performance.now() - start), heapEnd: performance.memory?.usedJSHeapSize,
    storageBytes: (await navigator.storage.estimate()).usage,
  }
}
