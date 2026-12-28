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
          return { audioBase64: btoa(String.fromCharCode(...data)), contentType: 'audio/wav', playbackState: 'NOT_PLAYED' }
        },
        roleplayPlayback: async (ticket, id, state) => {
          calls.push(state)
          if (state === 'COMPLETED' && window.offline) throw Error('Offline')
          if (state === 'PLAYING' && window.delayAck) await new Promise(resolve => setTimeout(resolve, window.delayAck))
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
      window.mount = (id, age = 0) => {
        calls.length = 0
        const saved = id ? { parentSubmissionId: id, followUpIndex: 1, prompt: 'Your repair costs fifty dollars.' } : null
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
      await page.evaluate(() => window.mount('already-late', 16000))
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      assert.deepEqual(await page.evaluate(() => window.calls), [], 'use known text directly once the deadline has passed')
      await page.evaluate(() => { window.delayAck = 0; window.mount('already-late') })
      await button('Resume conversation').click()
      await page.waitForFunction(() => window.student.phase === 'listening')
      assert.deepEqual(await page.evaluate(() => window.calls), [], 'a remount must not play an abandoned late response')
    }
    console.log(mode, 'PASS')
  }
  assert.deepEqual(errors, [])
  if (process.argv.includes('--load')) {
    for (const [tickets, turns] of [[30, 10], [60, 20], [100, 30]]) {
      const client = await browser.newPage()
      await client.goto(server.resolvedUrls.local[0] + 'test')
      const metrics = await client.evaluate(simulateTickets, { tickets, turns })
      console.log(JSON.stringify(metrics))
      for (const key of ['uploads', 'submitted', 'archived']) assert.equal(metrics[key], tickets * turns)
      assert.equal(metrics.restored, tickets)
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
async function simulateTickets({ tickets, turns }) {
  const { executeTurnUploadAndSubmit } = await import('/src/services/turn-sync.ts')
  const { buildTurnDraftKey, loadTicketTurnDrafts, saveTurnDraft } = await import('/src/services/offline-draft.ts')
  const { VoiceGate, restoredReply, captionAt } = await import('/src/utils/roleplay-turn.ts')
  const modes = ['AUDIO_ONLY', 'AUDIO_AND_TEXT', 'TEXT_ONLY']
  const cohort = Array.from({ length: tickets }, (_, i) => ({
    id: crypto.randomUUID(), studentId: 's' + i, shiftId: 'room-' + Math.floor(i / 15),
    questions: [{ questionId: 'q', archetypeCode: 'AI_ROLEPLAY', roleplayResponseMode: modes[i % 3] }],
  }))
  const times = []
  const submitted = new Set()
  const archived = new Set()
  let uploads = 0, restored = 0, pending = 0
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
      const apiClient = {
        createQuestionAudioUploadAuthorization: async () => ({
          objectKey: key, uploadUrl: 'http://localhost', headers: {}, expiresAt: new Date(Date.now() + 60000).toISOString(),
        }),
        uploadAudio: async () => { uploads++ },
        submitQuestionAnswer: async (ticketId, questionId, answer) => {
          if (ticketId !== ticket.id || questionId !== 'q' || submitted.has(key) || answer.audioObjectKey !== key)
            throw Error('Unexpected or duplicate submission')
          submitted.add(key)
          return { submissionId: key, questionId, ticketId, followUpIndex: index, audioHashSha256: answer.audioHashSha256 }
        },
      }
      await executeTurnUploadAndSubmit({
        ticket, questionId: 'q', apiClient, followUpIndex: index, audio, timeSpentSeconds: 4,
        parentSubmissionId: index ? buildTurnDraftKey(ticket.id, 'q', index - 1) : null, followUpPrompt: null,
        rawVoiceTranscript: null, finalTranscript: '', isManuallyEdited: false, resume,
      })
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
    archived: archived.size, pending, restored, p50: percentile(.5), p95: percentile(.95),
    elapsedMs: Math.round(performance.now() - start), heapEnd: performance.memory?.usedJSHeapSize,
    storageBytes: (await navigator.storage.estimate()).usage,
  }
}
