import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

// Exercise the real ExamScreen timers and IndexedDB recovery with controlled save callbacks.
const server = await createServer({
  appType: 'custom', configFile: false, logLevel: 'error',
  cacheDir: 'node_modules/.tmp/oes-writing-feedback',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  oxc: { jsx: { runtime: 'automatic' } },
})
server.middlewares.use('/audit', async (_, res) => {
  res.setHeader('Content-Type', 'text/html')
  res.end(await server.transformIndexHtml('/audit.html', `<!DOCTYPE html><div id="root"></div>
    <script type="module">
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { ExamScreen } from '/src/screens/ExamScreen.tsx'
      import { ExamLanguageContext } from '/src/i18n/exam.ts'
      const question = { questionId: 'q', sectionId: 's', structureSlotId: 'slot', orderIndex: 1,
        title: 'Essay', content: 'Write here.', archetypeCode: 'TEXT_WRITING', items: [], media: [] }
      const ticket = { id: 'writing', courseCode: 'ENT001', activeSectionId: 's', questions: [question],
        sections: [{ id: 's', sectionId: 's', orderIndex: 1, slotIds: ['slot'] }],
        sectionStates: [{ sectionId: 's', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 900 }],
        status: 'IN_PROGRESS', slotStates: [] }
      const root = createRoot(document.querySelector('#root'))
      window.localWrites = []
      window.remoteWrites = []
      window.render = online => root.render(React.createElement(ExamLanguageContext.Provider, { value: 'en' },
        React.createElement(ExamScreen, {
          ticket, question, questionIndex: 0, completedMainIds: [], completedMainCount: 0, remainingSeconds: 800,
          isOnline: online, apiConnected: online, transcript: '', initialTranscript: '',
          async onSaveWritingLocal(text) {
            if (window.fail) throw Error('storage')
            window.localWrites.push(text)
          },
          async onSaveWriting(text) { window.remoteWrites.push(text); return true },
        })))
      window.render(true)
    </script>`))
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', err => errors.push(err))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + 'audit')
  const input = page.getByRole('textbox', { name: 'Essay text' })
  const save = page.getByRole('button', { name: 'Save draft' })
  const feedback = page.locator('.essay-feedback')
  await input.fill('First')
  await page.clock.runFor(16000)
  assert.deepEqual(await page.evaluate(() => [window.localWrites, window.remoteWrites]), [['First'], ['First']])
  assert.equal(await feedback.textContent(), '')
  await page.evaluate(() => window.render(false))
  await input.fill('Offline')
  await page.clock.runFor(600)
  assert.equal(await page.evaluate(() => window.localWrites.at(-1)), 'Offline')
  assert.equal(await feedback.textContent(), '')
  await save.click()
  await feedback.getByText('Draft saved.').waitFor()
  await page.clock.runFor(1500)
  await save.click()
  await page.clock.runFor(900)
  assert.equal(await feedback.textContent(), 'Draft saved.')
  await page.clock.runFor(1200)
  assert.equal(await feedback.textContent(), '')
  await page.evaluate(() => { window.fail = true })
  await save.click()
  await page.clock.runFor(2300)
  assert.match(await feedback.getByRole('alert').textContent(), /Could not save/)
  await input.fill('Final')
  await page.clock.runFor(3000)
  assert.match(await feedback.getByRole('alert').textContent(), /Local save failed/)
  await page.evaluate(() => { window.fail = false })
  await save.click()
  await feedback.getByText('Draft saved.').waitFor()
  await page.evaluate(() => window.render(true))
  await page.clock.runFor(16000)
  assert.equal(await page.evaluate(() => window.remoteWrites.at(-1)), 'Final')
  assert.equal(await feedback.textContent(), '')
  assert.deepEqual(errors, [])
  console.log('Writing feedback passed online, offline, retry, failed saves and reconnect.')
} finally {
  await browser?.close()
  await server.close()
}
