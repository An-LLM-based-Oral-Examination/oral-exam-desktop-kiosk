import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
let v = await createServer({
  appType: 'custom',
  configFile: false,
  logLevel: 'error',
  cacheDir: 'node_modules/.tmp/oes-ui-roleplay',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  oxc: { jsx: { runtime: 'automatic' } },
})
v.middlewares.use('/audit', (q, r) => {
  r.setHeader('Content-Type', 'text/html')
  r.end('<!DOCTYPE html><meta charset=utf-8><div id=root></div>')
})
await v.listen()
const b = await chromium.launch({ channel: 'chrome', headless: true }),
  p = await b.newPage()
const errors = []
p.on('pageerror', (e) => errors.push(e))
try {
  await p.clock.install()
  await p.goto(v.resolvedUrls.local[0] + 'audit')
  await p.evaluate(async () => {
    for (const f of [
      'styles/app',
      'features/reading-annotation/style',
      'styles/exam-workspace',
      'styles/section-tabs',
      'styles/section-clock',
    ])
      await import('/src/' + f + '.css')
  })
  const code = await v.transformRequest('/src/main.tsx')
  const react = code.code.match(/from "([^"]*\/react\.js[^"]*)"/)?.[1],
    client = code.code.match(/from "([^"]*react-dom_client[^"]*)"/)?.[1]
  if (!react || !client) throw Error(code.code.slice(0, 700))
  await p.evaluate(
    async ([react, client]) => {
      const { default: R } = await import(react),
        { default: C } = await import(client),
        { ExamScreen } = await import('/src/screens/ExamScreen.tsx'),
        { ExamLanguageContext } = await import('/src/i18n/exam.ts')
      const root = C.createRoot(document.querySelector('#root')),
        h = R.createElement
      const { useRoleplaySession } = await import('/src/hooks/useRoleplaySession.ts')
      function Student() {
        const kind = 'AI_ROLEPLAY'
        const [idx, setIdx] = R.useState(0),
          [online, connect] = R.useState(true),
          [section, change] = R.useState('1')

        let q = {
          questionId: 'a',
          orderIndex: 1,
          sectionId: '1',
          structureSlotId: 's1',
          title: 'PEN401',
          content: 'Ask a shop assistant to repair your laptop before Monday.',
          archetypeCode: kind,
          questionTypeCode: kind,
          hasFollowUp: kind === 'AI_ROLEPLAY',
          maxFollowUpQuestions: 2,
          maxReRecordings: 1,
          allowRecordingPlayback: true,
          items: [],
          media: [],
        }
        let ticket = {
          id: 'ticket',
          courseCode: 'ENT001',
          activeSectionId: '1',
          questions: [q, { ...q, questionId: 'b', structureSlotId: 's2', orderIndex: 2 }],
          sections: [
            { id: '1', sectionId: '1', orderIndex: 1, slotIds: ['s1', 's2'] },
            { id: '2', sectionId: '2', orderIndex: 2, slotIds: [] },
          ],
          sectionStates: [
            { sectionId: '1', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 1200 },
          ],
          status: 'IN_PROGRESS',
          slotStates: [],
        }
        const fn = async () => {}
        const conversation = useRoleplaySession({ ...ticket, activeSectionId: section }, idx, online)
        Object.assign(window, { connect, change, conversation })
        const props = {
          question: ticket.questions[idx],
          questionIndex: idx,
          conversation,
          isOnline: online,
          apiConnected: online,
          onSelectQuestion: (id) => setIdx(id === 'b' ? 1 : 0),
          onToggleRecording: () => conversation.mark(idx ? 'b' : 'a', 0, 'answering'),
          completedMainIds: conversation.phase === 'complete' ? ['a'] : [],
        }
        return h(
          ExamLanguageContext.Provider,
          { value: 'en' },
          h(
            'div',
            { className: 'kiosk-app', lang: 'en' },
            h(
              'main',
              { className: 'main-stage is-exam-stage' },
              h(
                'div',
                { className: 'stage-container is-wide' },
                h(ExamScreen, {
                  key: kind,
                  question: q,
                  ticket,
                  questionIndex: 0,
                  remainingSeconds: 900,
                  completedMainCount: 0,
                  transcript: '',
                  initialTranscript: '',
                  recordingElapsedSeconds: 0,
                  onSelectQuestion: fn,
                  onSelectQuestionItem: fn,
                  onSaveWriting: fn,
                  onSaveWritingLocal: fn,
                  onSubmit: fn,
                  onAdvanceSection: fn,
                  onComplete: fn,
                  onToggleRecording: fn,
                  ...props,
                }),
              ),
            ),
          ),
        )
      }
      root.render(h(Student))
    },
    [react, client],
  )
  p.setDefaultTimeout(3500)
  const button = (text) => p.locator('button').filter({ hasText: text }).first()
  const task = button(/^Task 2$/),
    finish = button(/Finish part/)
  const mark = (index, phase) => p.evaluate(([i, s]) => window.conversation.mark('a', i, s), [index, phase])
  const waitPhase = (s) => p.waitForFunction((s) => window.conversation.phase === s, s)
  await task.waitFor()
  assert.ok(await task.isEnabled())
  // HOLD cancels the previous turn even when the resumed slot and question are identical.
  await mark(0, 'thinking')
  await waitPhase('thinking')
  await p.evaluate(() => {
    window.beforeHold = window.conversation
    window.beforeHold.interrupt()
  })
  await waitPhase(undefined)
  assert.ok(await p.evaluate(() => window.beforeHold.signal.aborted && !window.conversation.signal.aborted))
  await p.evaluate(() => {
    window.beforeHold.mark('a', 1, 'answering')
    window.beforeHold.mark('a', 1, 'unavailable')
    window.conversation.mark('a', 0, 'answering')
  })
  await waitPhase('answering')
  await p.evaluate(() => window.conversation.interrupt())
  await waitPhase(undefined)
  await button(/^Record$/).click()
  await waitPhase('answering')
  assert.ok((await task.isDisabled()) && (await finish.isDisabled()))
  await mark(0, 'sending')
  await waitPhase('sending')
  await p.evaluate(() => connect(false))
  await p
    .getByText(/Offline. We/)
    .first()
    .waitFor()
  await p.clock.fastForward(29000)
  assert.ok(await task.isDisabled())
  await p.clock.fastForward(1200)
  await task.click()
  const back = button(/Return to conversation/)
  await back.waitFor()
  await p.evaluate(() => connect(true))
  await mark(1, 'answering')
  await back.click()
  await p.getByText('Turn 2 / 3').waitFor()
  assert.ok(await task.isDisabled())
  await mark(2, 'answering')
  await p.getByText('Turn 3 / 3').waitFor()
  await mark(1, 'complete')
  assert.ok(await task.isDisabled())
  await mark(2, 'complete')
  await p.getByText('Turns answered: 3').waitFor()
  assert.ok((await task.isEnabled()) && (await finish.isEnabled()))
  await p.evaluate(() => change('2'))
  await waitPhase(undefined)
  await mark(0, 'thinking')
  await waitPhase('thinking')
  assert.ok(await task.isDisabled())
  await mark(0, 'unavailable')
  await waitPhase('unavailable')
  await p.getByText(/notify your proctor/).waitFor()
  await mark(0, 'review')
  await waitPhase('review')
  await p.locator('.task-tab').filter({hasText: '⚠'}).waitFor()
  await p.getByText(/recording is saved for review/).waitFor()
  assert.equal(await p.locator('.practice-complete-icon').count(), 0)
  assert.ok(await finish.isEnabled())
  assert.deepEqual(errors, [])
  console.log(
    'PASS roleplay navigation, offline grace, pending return, delayed replies, turn count, scope and AI failure',
  )
} finally {
  await b.close()
  await v.close()
}
