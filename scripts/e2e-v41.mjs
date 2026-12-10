import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const username = process.env.KIOSK_E2E_USERNAME
const password = process.env.KIOSK_E2E_PASSWORD
const fakeAudioPath = process.env.KIOSK_E2E_FAKE_AUDIO
const apiBaseUrl = process.env.KIOSK_E2E_API_BASE_URL ?? 'http://127.0.0.1:5000/api/v1'
const writingAnswer = process.env.KIOSK_E2E_WRITING_ANSWER ?? [
  'Khi mất mạng, ứng dụng phải lưu bản nháp cục bộ đã mã hóa và gắn phiên bản tăng dần.',
  'Mỗi lần đồng bộ dùng khóa idempotency để máy chủ không tạo câu trả lời trùng.',
  'Khi kết nối trở lại, client đối chiếu trạng thái máy chủ trước khi tiếp tục và chỉ xóa bản nháp sau khi nhận xác nhận.',
].join(' ')
if (process.env.KIOSK_E2E_ALLOW_MUTATION !== '1') {
  throw new Error('Set KIOSK_E2E_ALLOW_MUTATION=1 only for a disposable local/staging V4.1 ticket.')
}
if (!username || !password || !fakeAudioPath) {
  throw new Error('KIOSK_E2E_USERNAME, KIOSK_E2E_PASSWORD and KIOSK_E2E_FAKE_AUDIO are required.')
}
let transcripts
try {
  transcripts = JSON.parse(process.env.KIOSK_E2E_TRANSCRIPTS_JSON ?? '')
} catch {
  throw new Error('KIOSK_E2E_TRANSCRIPTS_JSON must be a JSON array.')
}
if (!Array.isArray(transcripts) || transcripts.length < 2 || transcripts.some((value) => typeof value !== 'string' || value.trim().length < 40)) {
  throw new Error('KIOSK_E2E_TRANSCRIPTS_JSON must contain at least two substantive oral answers.')
}
if (writingAnswer.trim().length < 80) {
  throw new Error('KIOSK_E2E_WRITING_ANSWER must contain at least 80 characters.')
}

const artifactDir = path.join(root, 'tmp', `e2e-v41-${new Date().toISOString().replaceAll(':', '-')}`)
await mkdir(artifactDir, { recursive: true })
const report = { steps: [], requests: [], authorizations: [], httpErrors: [], consoleErrors: [], sttFixtureResponses: 0 }
const mark = (name, status, detail = '') => {
  report.steps.push({ name, status, detail, at: new Date().toISOString() })
  process.stdout.write(`${status} ${name}${detail ? `: ${detail}` : ''}\n`)
}

const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5174'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
})

async function waitForVite() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch('http://127.0.0.1:5174/')).ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Vite did not become ready on 127.0.0.1:5174.')
}

async function answerCurrentOralTurn(page) {
  await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).click()
  await page.waitForTimeout(3_000)
  await page.getByRole('button', { name: /Dừng ghi âm/ }).click()
  const transcript = page.locator('#transcript')
  if (await transcript.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await page.getByRole('button', { name: /Xác nhận và lưu câu trả lời/ }).click()
  }
}

async function waitForOralProgress(page) {
  const slotCompleted = page.getByRole('heading', { name: /Đã hoàn thành nhóm câu/ })
  const followUp = page.getByText(/Đã nhận câu hỏi phụ/)
  const nextItem = page.getByText(/Tiếp tục câu \d+/)
  await Promise.race([
    slotCompleted.waitFor({ timeout: 120_000 }),
    followUp.waitFor({ timeout: 120_000 }),
    nextItem.waitFor({ timeout: 120_000 }),
  ])
  return slotCompleted.isVisible().catch(() => false)
}

let app
try {
  await waitForVite()
  const env = { ...process.env, KIOSK_MODE: '0', KIOSK_DISABLE_ALT_TAB: '1', KIOSK_API_BASE_URL: apiBaseUrl }
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({
    executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [
      '.',
      `--user-data-dir=${path.join(artifactDir, 'user-data')}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeAudioPath.replaceAll('\\', '/')}`,
    ],
    cwd: root,
    env,
    timeout: 30_000,
  })
  const page = await app.firstWindow({ timeout: 20_000 })
  await page.route('**/speech/stt', async (route) => {
    const text = transcripts[report.sttFixtureResponses]
    if (!text) return route.abort('failed')
    report.sttFixtureResponses += 1
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ text, rawText: text, provider: 'e2e-v41-fixture', timestampsJson: '{"words":[]}', confidenceScore: 0.99 }),
    })
  })
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('response', (response) => {
    if (response.ok() && response.url().includes('/audio-upload-authorizations')) {
      void response.json().then((body) => {
        report.authorizations.push({ objectKey: body?.data?.objectKey ?? body?.objectKey ?? null })
      }).catch(() => undefined)
    }
    if (response.status() >= 400) {
      const entry = { method: response.request().method(), url: response.url().replace(/\?.*$/, ''), status: response.status(), body: '' }
      report.httpErrors.push(entry)
      void response.text().then((body) => { entry.body = body.slice(0, 2_000) }).catch(() => undefined)
    }
  })
  page.on('request', (request) => {
    const url = request.url()
    if (/\/slots\/.*\/complete|\/writing-draft|\/answers/.test(url)) {
      report.requests.push({ method: request.method(), url: url.replace(/\?.*$/, '') })
    }
  })

  await page.getByRole('heading', { name: 'Đăng nhập phòng thi' }).waitFor({ timeout: 20_000 })
  const health = await page.evaluate(() => window.kioskApi.checkApiHealth?.())
  if (!health?.online || health.status !== 200) throw new Error(`API health failed: ${JSON.stringify(health)}`)
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('heading', { name: 'Kiểm tra microphone' }).waitFor({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Kiểm tra', exact: true }).click()
  const checkIn = page.getByRole('button', { name: /Điểm danh và vào phòng chờ/ })
  await checkIn.waitFor({ state: 'visible', timeout: 5_000 })
  const checkInEnabled = await page
    .waitForFunction((element) => element instanceof HTMLButtonElement && !element.disabled, await checkIn.elementHandle(), {
      timeout: 15_000,
    })
    .then(() => true)
    .catch(() => false)
  if (!checkInEnabled) {
    const preCheckText = (await page.locator('.precheck-card').innerText()).replaceAll(/\s+/g, ' ').trim()
    throw new Error(`Pre-check did not enable check-in. UI: ${preCheckText}`)
  }
  await checkIn.click()
  const start = page.getByRole('button', { name: /Bắt đầu làm bài/ })
  await start.waitFor({ timeout: 20_000 })
  await start.click()
  mark('Đăng nhập, pre-check và check-in vé V4.1', 'PASS')

  const itemCards = page.locator('.v41-item-card')
  const itemCount = await itemCards.count()
  if (itemCount < 2) throw new Error('V4.1 fixture did not return at least two oral question items.')
  if (await page.getByLabel('Nội dung bài viết').isVisible().catch(() => false)) {
    throw new Error('Writing slot became visible before the oral slot was completed.')
  }
  mark('Vé có nhiều câu con và khóa đúng Oral slot', 'PASS')

  for (let itemIndex = 0; itemIndex < itemCount; itemIndex += 1) {
    await answerCurrentOralTurn(page)
    await page.waitForFunction(
      (expected) => document.querySelectorAll('.v41-item-card.is-submitted').length >= expected,
      itemIndex + 1,
      { timeout: 120_000 },
    )
    if (itemIndex < itemCount - 1 && (await page.locator('.v41-item-card.is-active').count()) !== 1) {
      throw new Error('Expected exactly one active oral item after saving the previous answer.')
    }
  }
  if (await page.getByLabel('Nội dung bài viết').isVisible().catch(() => false)) {
    throw new Error('Writing slot became visible before explicit slot completion.')
  }
  mark('Các câu con không ghi đè và không tự vượt Slot', 'PASS')

  const playMedia = page.getByRole('button', { name: /Nghe âm thanh/ })
  if (await playMedia.isVisible().catch(() => false)) {
    const consumeRequest = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/consume-audio-play'))
    await playMedia.click()
    await consumeRequest
    mark('Media cache và bộ đếm lượt nghe', 'PASS')
  } else {
    mark('Media cache và bộ đếm lượt nghe', 'SKIP', 'Ticket không có mediaPreCache/R2 object.')
  }

  await page.getByRole('button', { name: /Hoàn thành (?:Slot|nhóm câu)|Hoàn thành và sang phần tiếp/ }).click()
  await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).waitFor({ timeout: 30_000 })
  await answerCurrentOralTurn(page)
  let speakingSlotCompleted = await waitForOralProgress(page)
  while (!speakingSlotCompleted) {
    if (report.sttFixtureResponses >= transcripts.length) {
      throw new Error('Provider requested more follow-ups than KIOSK_E2E_TRANSCRIPTS_JSON supplies.')
    }
    await answerCurrentOralTurn(page)
    speakingSlotCompleted = await waitForOralProgress(page)
  }
  await page.getByRole('button', { name: /Hoàn thành (?:Slot|nhóm câu)|Hoàn thành và sang phần tiếp/ }).click()
  const writing = page.getByLabel('Nội dung bài viết')
  await writing.waitFor({ timeout: 30_000 })
  await writing.fill(writingAnswer)
  await page.keyboard.press('Control+S')
  await page.getByText(/Đã đồng bộ bản viết lên máy chủ/).waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: /Hoàn thành bài viết/ }).click()
  await page.getByRole('dialog', { name: /Hoàn thành và nộp bài viết/ }).waitFor()
  await page.getByRole('button', { name: /Xác nhận nộp bài viết/ }).click()
  await page.getByText(/Đã hoàn thành các câu hỏi trong Slot hiện tại|Đã hoàn thành toàn bộ câu hỏi/).waitFor({ timeout: 30_000 })
  await page.getByRole('button', { name: /Đã nộp bài viết/ }).waitFor()
  if (await page.getByRole('button', { name: /Đã nộp bài viết/ }).isEnabled()) {
    throw new Error('Nút bài viết vẫn còn bật sau khi máy chủ đã xác nhận câu trả lời.')
  }
  mark('Writing draft Ctrl+S, đồng bộ và hoàn thành', 'PASS')

  await page.getByRole('button', { name: /Hoàn thành (?:Slot|nhóm câu)|Hoàn thành phần cuối/ }).click()
  const submit = page.getByRole('button', { name: /Nộp bài và khóa kiosk/ })
  const submittedHeading = page.getByRole('heading', { name: /Bài làm đã được lưu an toàn/ })
  await Promise.race([
    submit.waitFor({ timeout: 30_000 }),
    submittedHeading.waitFor({ timeout: 30_000 }),
  ])
  if (await submit.isVisible().catch(() => false)) {
    await submit.click()
    await page.getByRole('button', { name: /Xác nhận nộp bài/ }).click()
  }
  await submittedHeading.waitFor({ timeout: 30_000 })

  const requiredRequests = ['/slots/', '/writing-draft', '/answers']
  for (const fragment of requiredRequests) {
    if (!report.requests.some((request) => request.url.includes(fragment))) throw new Error(`Missing expected request containing ${fragment}.`)
  }
  if (report.httpErrors.length) throw new Error(`HTTP errors occurred: ${JSON.stringify(report.httpErrors)}`)
  const corsErrors = report.consoleErrors.filter((message) => /cors|cross-origin/i.test(message))
  if (corsErrors.length) throw new Error(`CORS errors occurred: ${JSON.stringify(corsErrors)}`)
  mark('Hoàn thành Slot cuối, Section và nộp bài', 'PASS')
  await page.screenshot({ path: path.join(artifactDir, 'submitted.png'), fullPage: true })
} catch (error) {
  const page = app ? await app.firstWindow().catch(() => null) : null
  const visibleError = page ? await page.locator('[role="alert"], .alert-error').allInnerTexts().catch(() => []) : []
  const detail = [error instanceof Error ? error.message : String(error), visibleError.length ? `UI errors: ${visibleError.join(' | ')}` : '']
    .filter(Boolean)
    .join(' ')
  mark('E2E V4.1', 'FAIL', detail)
  if (page) await page.screenshot({ path: path.join(artifactDir, 'failure.png'), fullPage: true }).catch(() => undefined)
  process.exitCode = 1
} finally {
  await new Promise((resolve) => setTimeout(resolve, 250))
  if (app) await app.close().catch(() => undefined)
  vite.kill('SIGTERM')
  await writeFile(path.join(artifactDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  process.stdout.write(`Artifacts: ${artifactDir}\n`)
}
