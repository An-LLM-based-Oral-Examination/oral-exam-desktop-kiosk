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
const maxFollowUps = Number.parseInt(process.env.KIOSK_E2E_MAX_FOLLOWUPS ?? '3', 10)
const minFollowUps = Number.parseInt(process.env.KIOSK_E2E_MIN_FOLLOWUPS ?? '1', 10)
let fixtureTranscripts

try {
  fixtureTranscripts = JSON.parse(process.env.KIOSK_E2E_TRANSCRIPTS_JSON ?? '')
} catch {
  throw new Error('KIOSK_E2E_TRANSCRIPTS_JSON must be a JSON array with one relevant answer per turn.')
}

if (process.env.KIOSK_E2E_ALLOW_MUTATION !== '1') {
  throw new Error('Set KIOSK_E2E_ALLOW_MUTATION=1 only for a disposable local/staging ticket.')
}
if (!username || !password || !fakeAudioPath) {
  throw new Error('KIOSK_E2E_USERNAME, KIOSK_E2E_PASSWORD and KIOSK_E2E_FAKE_AUDIO are required.')
}
if (!Array.isArray(fixtureTranscripts) || fixtureTranscripts.length < minFollowUps + 1 ||
    fixtureTranscripts.some((value) => typeof value !== 'string' || value.trim().length < 40)) {
  throw new Error('KIOSK_E2E_TRANSCRIPTS_JSON must contain a substantive main answer and enough follow-up answers.')
}

const artifactDir = path.join(root, 'tmp', `e2e-followup-${new Date().toISOString().replaceAll(':', '-')}`)
await mkdir(artifactDir, { recursive: true })
const report = {
  steps: [],
  answerTurns: [],
  httpErrors: [],
  consoleErrors: [],
  antiCheatBeforeCheckIn: 0,
  health: null,
  sttFixtureResponses: 0,
}
const mark = (name, status, detail = '') => {
  report.steps.push({ name, status, detail, at: new Date().toISOString() })
  process.stdout.write(`${status} ${name}${detail ? `: ${detail}` : ''}\n`)
}

const viteCli = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const vite = spawn(process.execPath, [viteCli, '--host', '127.0.0.1', '--port', '5174'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
})

async function waitForVite() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch('http://127.0.0.1:5174/')
      if (response.ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('Vite did not become ready on 127.0.0.1:5174.')
}

let app
let checkedIn = false
try {
  await waitForVite()
  const env = {
    ...process.env,
    KIOSK_MODE: '0',
    KIOSK_DISABLE_ALT_TAB: '1',
    KIOSK_API_BASE_URL: apiBaseUrl,
  }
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
    const turn = report.sttFixtureResponses
    const text = fixtureTranscripts[turn]
    if (!text) {
      await route.abort('failed')
      return
    }
    report.sttFixtureResponses += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text,
        rawText: text,
        provider: 'e2e-follow-up-fixture',
        timestampsJson: JSON.stringify({ words: [] }),
        confidenceScore: 0.99,
      }),
    })
  })
  page.on('console', (message) => {
    if (message.type() === 'error') report.consoleErrors.push(message.text())
  })
  page.on('response', async (response) => {
    if (response.status() < 400) return
    const entry = {
      method: response.request().method(),
      url: response.url().replace(/\?.*$/, ''),
      status: response.status(),
      errorCode: null,
      detail: null,
      body: '',
    }
    report.httpErrors.push(entry)
    try {
      const body = (await response.text()).slice(0, 2_000)
      entry.body = body
      const problem = JSON.parse(body)
      entry.errorCode = typeof problem?.errorCode === 'string' ? problem.errorCode : null
      entry.detail = typeof problem?.detail === 'string' ? problem.detail : null
    } catch {
      // The status, method and sanitized URL still identify failures with unreadable bodies.
    }
  })
  page.on('request', (request) => {
    if (!checkedIn && request.url().includes('/official-exams/anti-cheat/log')) {
      report.antiCheatBeforeCheckIn += 1
    }
    if (request.method() !== 'PUT' || !request.url().includes('/answers')) return
    try {
      const body = request.postDataJSON()
      report.answerTurns.push({
        followUpIndex: body.followUpIndex,
        hasParentSubmissionId: Boolean(body.parentSubmissionId),
        objectKey: body.audioObjectKey,
        hashLength: typeof body.audioHashSha256 === 'string' ? body.audioHashSha256.length : 0,
      })
    } catch {}
  })

  await page.getByRole('heading', { name: 'Đăng nhập phòng thi' }).waitFor({ timeout: 20_000 })
  report.health = await page.evaluate(() => window.kioskApi.checkApiHealth?.())
  if (!report.health?.online || report.health.status !== 200) {
    throw new Error(`Health IPC did not report the local API online: ${JSON.stringify(report.health)}`)
  }
  mark('Health qua Main IPC, không gọi chéo origin từ Renderer', 'PASS')
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('heading', { name: 'Kiểm tra thiết bị trước giờ thi' }).waitFor({ timeout: 20_000 })
  mark('Đăng nhập và vào pre-check', 'PASS')

  await page.getByRole('button', { name: /Kiểm tra micro/ }).click()
  await page.getByRole('button', { name: /Điểm danh và vào phòng chờ/ }).waitFor({ state: 'visible', timeout: 20_000 })
  await page.waitForTimeout(11_000)
  const checkIn = page.getByRole('button', { name: /Điểm danh và vào phòng chờ/ })
  if (!(await checkIn.isEnabled())) throw new Error('Pre-check did not enable check-in after microphone test.')
  if (report.antiCheatBeforeCheckIn !== 0) {
    throw new Error(`Pre-check sent ${report.antiCheatBeforeCheckIn} session-bound anti-cheat request(s) before check-in.`)
  }
  await checkIn.click()
  checkedIn = true
  const start = page.getByRole('button', { name: /Bắt đầu làm bài/ })
  await start.waitFor({ timeout: 20_000 })
  if (!(await start.isEnabled())) throw new Error('Ticket is not ready to start.')
  await start.click()
  mark('Check-in và mở bài thi', 'PASS')

  for (let turn = 0; turn <= maxFollowUps; turn += 1) {
    const submit = page.getByRole('button', { name: /Nộp bài và khóa kiosk/ })
    if (await submit.isVisible().catch(() => false)) break

    const record = page.getByRole('button', { name: /Bắt đầu ghi âm/ })
    await record.waitFor({ state: 'visible', timeout: turn === 0 ? 20_000 : 120_000 })
    await record.click()
    await page.waitForTimeout(4_000)
    await page.getByRole('button', { name: /Dừng ghi âm/ }).click()

    const transcript = page.locator('#transcript')
    await transcript.waitFor({ state: 'visible', timeout: 90_000 })
    const transcribedText = (await transcript.inputValue()).trim()
    if (transcribedText !== fixtureTranscripts[turn]) {
      throw new Error(`STT fixture mismatch on turn ${turn}.`)
    }
    await page.getByRole('button', { name: /Xác nhận và lưu câu trả lời/ }).click()

    await Promise.race([
      page.getByRole('button', { name: /Nộp bài và khóa kiosk/ }).waitFor({ state: 'visible', timeout: 120_000 }),
      page.getByText(/Đã nhận câu hỏi phụ/).waitFor({ state: 'visible', timeout: 120_000 }),
    ])
    mark(`Lưu lượt trả lời ${turn}`, 'PASS')
  }

  const submit = page.getByRole('button', { name: /Nộp bài và khóa kiosk/ })
  await submit.waitFor({ state: 'visible', timeout: 20_000 })
  await submit.click()
  await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click()
  await page.getByRole('heading', { name: /Bài làm đã được lưu an toàn/ }).waitFor({ timeout: 30_000 })

  const indexes = report.answerTurns.map((turn) => turn.followUpIndex)
  const validSequence = indexes.every((value, index) => value === index)
  const validIntegrity = report.answerTurns.every((turn) => turn.hashLength === 64 && turn.objectKey)
  if (!validSequence || !validIntegrity) {
    throw new Error(`Invalid follow-up sequence or integrity metadata: ${JSON.stringify(report.answerTurns)}`)
  }
  if (report.httpErrors.length > 0) {
    throw new Error(`HTTP errors occurred: ${JSON.stringify(report.httpErrors)}`)
  }
  const followUpCount = Math.max(0, indexes.length - 1)
  if (followUpCount < minFollowUps) {
    throw new Error(`Provider generated ${followUpCount} follow-up(s); expected at least ${minFollowUps}.`)
  }
  const corsErrors = report.consoleErrors.filter((message) => /cors|cross-origin/i.test(message))
  if (corsErrors.length > 0) {
    throw new Error(`CORS errors occurred: ${JSON.stringify(corsErrors)}`)
  }
  mark('Câu chính, toàn bộ câu phụ và nộp bài', 'PASS', `followUpCount=${followUpCount}`)
  await page.screenshot({ path: path.join(artifactDir, 'submitted.png'), fullPage: true })
} catch (error) {
  mark('E2E follow-up', 'FAIL', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => undefined)
  vite.kill('SIGTERM')
  await writeFile(path.join(artifactDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  process.stdout.write(`Artifacts: ${artifactDir}\n`)
}
