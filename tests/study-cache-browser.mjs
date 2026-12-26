import { chromium } from 'playwright-core'
import ts from 'typescript'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Browser-only IndexedDB test. All requests are intercepted, no API or Vite server needed.
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  const sources = new Map([
    ['/src/services/offline-draft', '../src/services/offline-draft.ts'],
    ['/src/features/reading-annotation/study-cache', '../src/features/reading-annotation/study-cache.ts'],
  ])
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    const file = sources.get(path)
    if (!file) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    const body = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
    }).outputText
    return route.fulfill({ contentType: 'text/javascript', body })
  })
  await page.goto('https://study.invalid/')
  const data = { notes: { task1: 'private-note', task2: 'second' },
    documents: [['q1', [{ start: 1, end: 2, note: 'private-mark', color: 'yellow' }]]] }
  await page.evaluate(async data => {
    const { saveStudy } = await import('/src/features/reading-annotation/study-cache')
    await Promise.all([saveStudy('A', 'P', { notes: {}, documents: [] }), saveStudy('A', 'P', data)])
  }, data)
  await page.reload()
  const results = await page.evaluate(async () => {
    const { loadStudy } = await import('/src/features/reading-annotation/study-cache')
    const { cleanReconciledBackups } = await import('/src/services/offline-draft')
    const restored = await loadStudy('A','P')
    const foreign = [await loadStudy('B','P'), await loadStudy('A','Q')]
    const rows = await new Promise(resolve => {
      const db = indexedDB.open('oral-exam-desktop-kiosk')
      db.onsuccess = () => {
        const req = db.result.transaction('encrypted-media-cache').objectStore('encrypted-media-cache').getAll()
        req.onsuccess = () => { db.result.close(); resolve(req.result) }
      }
    })
    const encrypted = rows.length === 1 && rows[0].ciphertext instanceof ArrayBuffer &&
      !JSON.stringify(rows).includes('private-')
    await cleanReconciledBackups('A', new Set())
    return { restored, foreign, encrypted, after: await loadStudy('A','P') }
  })
  assert.deepEqual(results, { restored: data, foreign: [null, null], encrypted: true, after: null })
  console.log('Study notes persistence, isolation and cleanup passed')
} finally { await browser.close() }
