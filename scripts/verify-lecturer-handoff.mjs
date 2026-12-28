import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'vite'

// Compile the sibling Web checkout in memory. No live API, account, storage or Azure access.
const root = path.resolve(process.env.OES_FRONTEND_DIR || path.join(import.meta.dirname, '../../oral-exam-system/frontend'))
const entry = path.join(root, 'src/__pen401_review.tsx').replaceAll('\\', '/')
const origin = 'https://review.test'
const executablePath = process.env.RECORDING_TEST_CHROMIUM_PATH ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
const output = await build({
  root, configFile: false, envFile: false, publicDir: false, logLevel: 'error',
  resolve: { alias: { '@': path.join(root, 'src') } },
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api/v1') },
  build: { write: false, minify: false, rolldownOptions: { input: entry, output: { codeSplitting: false } } },
  plugins: [{
    name: 'pen401-review-fixture',
    resolveId: id => id === entry ? entry : null,
    load: id => id === entry ? [
      "import React from 'react'",
      "import { createRoot } from 'react-dom/client'",
      "import { MemoryRouter } from 'react-router-dom'",
      "import { ToastHost } from '@/components/common/toast'",
      "import { AuthContext } from '@/context/auth-context'",
      "import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'",
      "const user = { id: 'examiner', role: 'Instructor' }",
      "createRoot(document.getElementById('root')).render(<MemoryRouter><AuthContext.Provider value={{ user }}>",
      "<AuditEvidencePage detailShiftId='shift' /><ToastHost /></AuthContext.Provider></MemoryRouter>)",
    ].join('\n') : null,
  }],
})
const bundle = output.output.find(asset => asset.isEntry).code

// Short PCM test signals have different durations so a stale player is detectable.
function wave(seconds) {
  const bytes = Buffer.alloc(44 + seconds * 32000)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24)
  bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  for (let i = 44; i < bytes.length; i += 2) bytes.writeInt16LE(Math.round(350 * Math.sin(i / 11)), i)
  return bytes
}
const now = new Date().toISOString()
const shift = {
  id: 'shift', shiftName: 'PEN401 QA', roomLab: 'QA', sessionId: 'exam',
  status: 'completed', examinerUserId: 'examiner', gradingFinalizedAt: null,
  startTime: '2025-01-01T01:00:00Z', endTime: '2025-01-01T02:00:00Z',
}
const files = new Map()
function word(prompt, position, status, score) {
  const blank = status === 'BLANK'
  const url = origin + '/audio/' + position + '.wav'
  const bytes = wave(position)
  if (!blank) files.set(url, bytes)
  return {
    submissionId: 'sub-' + position, examQuestionId: 'cloze', orderIndex: 1,
    questionItemId: 'item-' + position, questionItemPrompt: prompt, questionItemOrderIndex: position,
    questionItemWeight: 1, maxPoints: 4, effectiveMaxPoints: 1, archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
    aiScore: score, finalScore: blank ? 0 : null, requiresPronunciationReview: !blank,
    transcriptWhisper: status === 'AVAILABLE' ? prompt : null,
    answerStatus: blank ? 'UNRECORDED' : 'RECORDED',
    audioR2Url: blank ? null : url, audioHashSha256: blank ? null : createHash('sha256').update(bytes).digest('hex'),
    pronunciationAssessmentStatus: blank ? null : status,
    pronunciationAssessment: status === 'AVAILABLE' ? {
      provider: 'azure_speech', assessmentMode: 'SCRIPTED', locale: 'en-US', assessedAt: now,
      accuracyScore: 84, pronunciationScore: 79, fluencyScore: 80, pauseCount: 0,
      mispronouncedWordCount: 0, omissionCount: 0,
      words: [{ word: prompt, errorType: 'None', accuracyScore: 84, offsetMs: 0, durationMs: 400 }],
    } : null,
  }
}
const words = [word('customs', 1, 'SERVICE_ERROR', null), word('respect', 2, 'AVAILABLE', 10),
  word('quiet', 3, 'NO_SPEECH', 0), word('blank', 4, 'BLANK', 0)]
const ticket = { ticketId: 'ticket', seatNumber: 1, studentCode: 'QA', fullName: 'Demo', status: 'AI_GRADED',
  isLocked: false, ticketTotalAiScore: null, ticketTotalFinalScore: null, mainSubmissions: words }
const saves = []
const errors = []
let lockCount = 0
let finalizeCount = 0
let rejectFirstSave = true
let reads = 0
const browser = await chromium.launch({ executablePath, headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(5000)
page.on('pageerror', error => errors.push(error.message))
page.on('requestfailed', request => {
  if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(request.failure()?.errorText)
})
page.on('console', msg => {
  if (msg.type() === 'error' && !msg.text().includes('409 (Conflict)')) errors.push(msg.text())
})
const button = name => page.getByRole('button', { name, exact: typeof name === 'string' })
const visible = text => page.getByText(text, { exact: false }).first().waitFor()
const finish = button('Hoàn tất hậu kiểm')
const lock = button('Chốt điểm')
const section = page.getByRole('region', { name: 'Chấm từng từ' })
const target = label => section.locator('button[aria-pressed]').filter({ has: page.getByText(label, { exact: true }) })
const row = label => target(label).locator('..')
async function open() {
  await page.getByRole('tab', { name: /^Tất cả/ }).click()
  if (shift.gradingFinalizedAt) {
    const total = page.getByText('Điểm sau hậu kiểm', { exact: true }).locator('..').locator('strong')
    assert.equal(await total.innerText(), '1.50')
  }
  await button(/Xem bài/).click()
  await section.waitFor()
}
async function play(seconds) {
  await button('Phát bản ghi âm').click()
  await page.waitForFunction(expected => [...document.querySelectorAll('audio')].some(
    audio => !audio.paused && audio.currentTime > 0 && Math.abs(audio.duration - expected) < 0.05), seconds)
  await section.getByRole('button', { name: 'Tạm dừng', exact: true }).click()
}
try {
  await page.route('**/*', async route => {
    const req = route.request()
    const url = req.url()
    const json = data => route.fulfill({ json: data })
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div><script type="module" src="/qa.js"></script>' })
    if (url === origin + '/qa.js') return route.fulfill({ contentType: 'application/javascript', body: bundle })
    if (files.has(url)) return route.fulfill({ contentType: 'audio/wav', body: files.get(url) })
    const key = req.method() + ' ' + new URL(url).pathname.replace('/api/v1/official-exams/', '')
    if (key === 'GET shifts') return json([shift])
    if (key === 'GET shifts/shift/audit-evidence') {
      reads++
      return json([ticket])
    }
    if (key === 'PUT tickets/ticket/override-score' && !ticket.isLocked) {
      const body = req.postDataJSON()
      const target = words.find(item => item.submissionId === body.submissionId)
      if (target?.requiresPronunciationReview && body.ticketId === ticket.ticketId && body.overrideReason?.length >= 10) {
        if (rejectFirstSave) {
          rejectFirstSave = false
          return route.fulfill({ status: 409, json: { detail: 'Điểm đã thay đổi. Vui lòng tải lại.' } })
        }
        saves.push([target.submissionId, body.auditedScore])
        target.finalScore = body.auditedScore
        target.requiresPronunciationReview = false
        ticket.overrideReason = body.overrideReason
        ticket.ticketTotalFinalScore = words.reduce((sum, item) => sum + (item.finalScore ?? item.aiScore ?? 0) / 10, 0)
        return json({ ...body, auditId: 'audit', lecturerId: 'examiner', originalAiScore: 0, ticketStatus: 'AUDITED', isLocked: false, auditedAt: now })
      }
    }
    if (key === 'POST tickets/ticket/lock' && words.every(item => !item.requiresPronunciationReview)) {
      lockCount++
      ticket.isLocked = true
      ticket.status = 'LOCKED'
      ticket.isManuallyReviewed = true
      return json({ ticketId: ticket.ticketId, isLocked: true, lockedAt: now, status: ticket.status, message: 'OK' })
    }
    if (key === 'POST shifts/shift/finalize-grading' && ticket.isLocked) {
      finalizeCount++
      shift.gradingFinalizedAt = now
      return json({ shiftId: shift.id, finalizedAt: now, finalizedCount: 0, alreadyFinalizedCount: 1, totalTickets: 1, message: 'OK' })
    }
    errors.push('Unexpected request ' + key)
    return route.abort()
  })
  words[0].pronunciationAssessmentStatus = 'PENDING'
  await page.goto(origin)
  await open()
  await visible('Azure đang chấm phát âm')
  assert.ok(await lock.isDisabled())
  words[0].pronunciationAssessmentStatus = 'NOT_ENABLED'
  await page.reload()
  await open()
  assert.equal(await section.getByText(/Azure đang chấm|Chưa bật chấm phát âm/).count(), 0)
  assert.ok(await button('Chấm điểm customs').isEnabled())
  words[0].pronunciationAssessmentStatus = 'SERVICE_ERROR'
  await page.reload()
  await visible('3 từ chờ duyệt')
  assert.ok(await finish.isDisabled())
  await open()
  assert.ok(await lock.isDisabled())
  await visible('Chưa có kết quả chấm phát âm')
  assert.match(await row('customs').innerText(), /— \/ 1\.00/)
  assert.match(await row('quiet').innerText(), /0\.00 \/ 1\.00/)
  assert.ok(await button(/blank.*Bỏ trống/).isDisabled())
  await play(1)
  await target('respect').click()
  await visible('Phân tích phát âm')
  assert.match(await row('respect').innerText(), /Nhận dạng: respect/)
  await visible('Tổng phát âm: 79.0/100')
  assert.match(await row('respect').innerText(), /1\.00 \/ 1\.00/)
  await play(2)
  await target('quiet').click()
  await visible('Không nhận được giọng nói')
  console.log('PASS distinct word audio, missing score vs zero, blank and pronunciation states')
  await target('customs').click()
  await button(/^50%/).click()
  await Promise.all([page.waitForResponse(response => response.status() === 409 &&
    response.url().endsWith('/override-score')), button('Lưu nhanh').click()])
  await visible('Điểm đã thay đổi')
  await button('Chấm điểm customs').waitFor()
  assert.ok(await lock.isDisabled())
  assert.equal(saves.length, 0)
  for (const [name, choice] of [['customs', /^50%/], ['respect', /^100%/], ['quiet', /^0đ$/]]) {
    await target(name).click()
    await button(choice).click()
    const refreshed = page.waitForResponse(response => response.url().endsWith('/audit-evidence'))
    await button('Lưu nhanh').click()
    await refreshed
    await button('Sửa điểm ' + name).waitFor()
    if (name !== 'quiet') assert.ok(await lock.isDisabled())
  }
  assert.deepEqual(saves, [['sub-1', 5], ['sub-2', 10], ['sub-3', 0]])
  await page.reload()
  await open()
  assert.match(await row('customs').innerText(), /0\.50 \/ 1\.00/)
  assert.match(await row('respect').innerText(), /1\.00 \/ 1\.00/)
  assert.match(await row('quiet').innerText(), /0\.00 \/ 1\.00/)
  console.log('PASS rejected save, manual review, weighted score and reload')
  await lock.click()
  assert.equal(lockCount, 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/lock')), button('Xác nhận').click()])
  await page.reload({ waitUntil: 'load' })
  await visible('Đã hậu kiểm 1/1 bài')
  await finish.click()
  assert.equal(finalizeCount, 0)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Hoàn tất hậu kiểm' }).click()
  await visible('Đã hoàn tất hậu kiểm toàn ca')
  await page.reload()
  await open()
  assert.equal(await finish.count(), 0)
  assert.match(await row('respect').innerText(), /1\.00 \/ 1\.00/)
  assert.match(await row('quiet').innerText(), /0\.00 \/ 1\.00/)
  assert.equal(await button(/^(Chấm|Sửa) điểm customs$/).count(), 0)
  assert.match(await row('customs').innerText(), /0\.50 \/ 1\.00/)
  assert.equal(lockCount, 1)
  assert.equal(finalizeCount, 1)
  assert.deepEqual(errors, [])
  console.log('PASS lock, finalize once, read-only reload. Evidence reads:', reads)
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1400))
  throw error
} finally {
  await browser.close()
}
