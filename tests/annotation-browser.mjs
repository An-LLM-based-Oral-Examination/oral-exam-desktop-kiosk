import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  plugins: [{ name: 'annotation-fixture', enforce: 'pre', load(id) {
    if (id.endsWith('/src/main.tsx')) return `
    import { createElement as h } from 'react'
    import { createRoot } from 'react-dom/client'
    import { AnnotatableText, SectionAnnotationProvider, HighlightToggle } from './features/reading-annotation'
    import { PenPrompt } from './components/PenPrompt'
    import './features/reading-annotation/style.css'
    const root = createRoot(document.querySelector('#root'))
    window.display = (section, documentId) => root.render(h(SectionAnnotationProvider, { key: section },
      h(HighlightToggle), h(AnnotatableText, { documentId, key: documentId },
        h(PenPrompt, { kind: 'READING_MULTI_ORAL', content: 'abc **DEF** ghij' }))))
    window.display(1, 'a')
    `
  } }],
  cacheDir: 'node_modules/.tmp/annotation-vite',
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => console.error(error.message))
  await page.goto(server.resolvedUrls.local[0], { timeout: 60000 })
  const passage = page.locator('.practice-question-prompt')
  const sw = page.getByRole('switch')
  const dialog = page.getByRole('dialog')
  async function select() {
    const { left, right, y } = await passage.evaluate(p => {
      const r = document.createRange()
      r.setStart(p.firstChild, 1)
      r.setEnd(p.lastChild, 3)
      const rect = r.getBoundingClientRect()
      return { left: rect.left, right: rect.right, y: rect.top + rect.height / 2 }
    })
    await page.mouse.move(left, y)
    await page.mouse.down()
    await page.mouse.move(right, y, { steps: 8 })
    await page.mouse.up()
  }
  const visible = name => page.evaluate(name => [...(CSS.highlights.get(name) ?? [])].map(r => r.toString()), name)
  await select()
  await dialog.getByRole('button', { name: 'Ghi chú' }).click()
  const editor = dialog.locator('textarea')
  const cdp = await page.context().newCDPSession(page)
  await page.keyboard.type('ABC DEF')
  await editor.evaluate(el => el.setSelectionRange(4, 4))
  const composing = text => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await composing('bu')
  await page.evaluate(() => { window.display(1, 'a') })
  await composing('buổi')
  await cdp.send('Input.insertText', { text: 'buổi sáng ' })
  assert.equal(await editor.inputValue(), 'ABC buổi sáng DEF')
  assert.equal(await editor.evaluate(el => el.selectionStart), 'ABC buổi sáng '.length)
  assert.deepEqual(await visible('exam-note'), [])
  await dialog.getByTitle('Hồng').click()
  await dialog.getByText('Xong').click()
  assert.deepEqual(await visible('exam-pink'), ['bc DEF gh'])
  assert.deepEqual(await visible('exam-note'), ['bc DEF gh'])
  const background = await passage.evaluate(p => getComputedStyle(p, '::highlight(exam-pink)').backgroundColor)
  assert.equal(background, 'rgb(255, 202, 223)')
  await sw.click()
  await select()
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(await visible('exam-pink'), ['bc DEF gh'])
  for (const [section, id, expected] of [[1,'b',[]],[1,'a',['bc DEF gh']]]) {
    await page.evaluate(([section, id]) => window.display(section, id), [section, id])
    await page.waitForFunction(n => (CSS.highlights.get('exam-note')?.size ?? 0) === n, expected.length)
    assert.deepEqual(await visible('exam-note'), expected)
  }
  await passage.locator('strong').click()
  assert.equal(await editor.inputValue(), 'ABC buổi sáng DEF')
  await editor.press('End')
  await page.keyboard.insertText(' Cần chú ý!')
  await sw.click()
  await passage.locator('strong').click()
  assert.equal(await editor.inputValue(), 'ABC buổi sáng DEF Cần chú ý!')
  await sw.click()
  await passage.locator('strong').click()
  await dialog.getByRole('button', { name: 'Xóa' }).click()
  assert.deepEqual(await visible('exam-note'), [])
  await sw.click()
  await select()
  await dialog.getByTitle('Vàng').click()
  assert.deepEqual(await visible('exam-yellow'), ['bc DEF gh'])
  await page.evaluate(() => window.display(2, 'a'))
  await page.waitForFunction(() => !CSS.highlights.has('exam-yellow'))
  console.log('PASS: highlight across formatted spans, note, recolor, switch, revisit, delete, section change')
} finally {
  await browser?.close()
  await server.close()
}
