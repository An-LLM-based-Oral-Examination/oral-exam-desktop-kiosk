import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const apiBaseUrl = process.env.KIOSK_E2E_API_BASE_URL ?? 'http://127.0.0.1:5000/api/v1'
const studentUsername = process.env.KIOSK_E2E_USERNAME
const studentPassword = process.env.KIOSK_E2E_PASSWORD
const officerUsername = process.env.KIOSK_E2E_OFFICER_USERNAME
const officerPassword = process.env.KIOSK_E2E_OFFICER_PASSWORD
const fakeAudioPath = process.env.KIOSK_E2E_FAKE_AUDIO
const expiryWaitSeconds = Number(process.env.KIOSK_E2E_EMERGENCY_EXPIRY_SECONDS ?? '31')

if (process.env.KIOSK_E2E_ALLOW_MUTATION !== '1') {
  throw new Error('Set KIOSK_E2E_ALLOW_MUTATION=1 only for the disposable local DK-11 fixture.')
}
if (![studentUsername, studentPassword, officerUsername, officerPassword, fakeAudioPath].every(Boolean)) {
  throw new Error('Student/officer credentials and KIOSK_E2E_FAKE_AUDIO are required.')
}

const artifactDir = path.join(root, 'tmp', `e2e-dk11-${new Date().toISOString().replaceAll(':', '-')}`)
await mkdir(artifactDir, { recursive: true })
const report = { steps: [], http: [], consoleErrors: [] }
const viteOutput = []
const mark = (name, status, detail = '') => {
  report.steps.push({ name, status, detail, at: new Date().toISOString() })
  process.stdout.write(`${status} ${name}${detail ? `: ${detail}` : ''}\n`)
}

async function api(pathname, { method = 'GET', token, headers = {}, body } = {}) {
  const response = await fetch(`${apiBaseUrl}${pathname}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let payload = null
  try { payload = text ? JSON.parse(text) : null } catch { payload = text }
  report.http.push({ method, path: pathname, status: response.status })
  return { response, payload }
}

function describeApiFailure(result) {
  const payload = result.payload
  const detail =
    payload && typeof payload === 'object'
      ? payload.detail ?? payload.title ?? payload.errorCode ?? JSON.stringify(payload)
      : String(payload ?? '')
  return `HTTP ${result.response.status}${detail ? `: ${detail}` : ''}`
}

const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', '5174'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
})
vite.stdout.on('data', (chunk) => viteOutput.push(chunk.toString()))
vite.stderr.on('data', (chunk) => viteOutput.push(chunk.toString()))

async function waitForVite() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    try { if ((await fetch('http://127.0.0.1:5174/')).ok) return } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Vite did not become ready on 127.0.0.1:5174. ${viteOutput.join('').trim()}`)
}

async function launchApp(kioskMode) {
  const env = {
    ...process.env,
    KIOSK_MODE: kioskMode ? '1' : '0',
    KIOSK_API_BASE_URL: apiBaseUrl,
  }
  if (!kioskMode) env.KIOSK_DISABLE_ALT_TAB = '1'
  else delete env.KIOSK_DISABLE_ALT_TAB
  delete env.ELECTRON_RUN_AS_NODE
  return electron.launch({
    executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [
      '.',
      `--user-data-dir=${path.join(artifactDir, `user-data-${kioskMode ? 'locked' : 'runtime'}`)}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${fakeAudioPath.replaceAll('\\', '/')}`,
    ],
    cwd: root,
    env,
    timeout: 30_000,
  })
}

let app
try {
  await waitForVite()

  const oldVersion = await api('/auth/kiosk/password-login', {
    method: 'POST',
    headers: { 'X-Device-Id': 'oes-e2e-old-version-device', 'X-Kiosk-Version': 'desktop-kiosk-0.0.1' },
    body: { username: studentUsername, password: studentPassword },
  })
  if (oldVersion.response.status !== 426 || oldVersion.payload?.errorCode !== 'KIOSK_UPGRADE_REQUIRED') {
    throw new Error(`Expected 426 KIOSK_UPGRADE_REQUIRED, received ${oldVersion.response.status}.`)
  }
  mark('Version gate từ chối Kiosk cũ', 'PASS')

  const lockedApp = await launchApp(true)
  const lockedPage = await lockedApp.firstWindow({ timeout: 20_000 })
  await lockedPage.getByRole('heading', { name: 'Đăng nhập phòng thi' }).waitFor({ timeout: 20_000 })
  const prematureExit = await lockedPage.evaluate(() => window.kioskApi.requestExit())
  if (prematureExit !== false) throw new Error('Electron Main allowed exit before Backend authorization in Kiosk mode.')
  const lockedClosed = lockedApp.waitForEvent('close', { timeout: 10_000 })
  await lockedPage.evaluate(async () => {
    await window.kioskApi.authorizeExitAfterSubmit()
    await window.kioskApi.requestExit()
  })
  await lockedClosed
  mark('Electron Main fail-closed trước khi được cấp quyền', 'PASS')

  app = await launchApp(false)
  const page = await app.firstWindow({ timeout: 20_000 })
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })

  let studentAccessToken = null
  let kioskSessionToken = null
  page.on('response', (response) => {
    if (response.ok() && response.url().includes('/auth/kiosk/password-login')) {
      void response.json().then((body) => { studentAccessToken = body?.accessToken ?? null }).catch(() => undefined)
    }
    if (response.ok() && response.url().includes('/check-in')) {
      void response.json().then((body) => { kioskSessionToken = body?.activeSessionToken ?? body?.data?.activeSessionToken ?? null }).catch(() => undefined)
    }
  })

  const runtime = await page.evaluate(() => window.kioskApi.getRuntimeInfo())
  const deviceId = runtime?.deviceId
  const kioskVersion = runtime?.kioskVersion
  if (!deviceId || !kioskVersion) throw new Error('Desktop runtime did not expose device/version identifiers.')

  await page.locator('#username').fill(studentUsername)
  await page.locator('#password').fill(studentPassword)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('heading', { name: 'Kiểm tra thiết bị trước giờ thi' }).waitFor({ timeout: 20_000 })
  await page.getByRole('button', { name: /Kiểm tra micro/ }).click()
  const checkIn = page.getByRole('button', { name: /Điểm danh và vào phòng chờ/ })
  await page.waitForFunction((element) => element instanceof HTMLButtonElement && !element.disabled, await checkIn.elementHandle(), { timeout: 15_000 })
  await checkIn.click()
  await page.getByRole('button', { name: /Bắt đầu làm bài/ }).waitFor({ timeout: 20_000 })
  await page.waitForFunction(() => Boolean(globalThis.__dk11Ready), null, { timeout: 100 }).catch(() => undefined)
  const tokenDeadline = Date.now() + 5_000
  while ((!studentAccessToken || !kioskSessionToken) && Date.now() < tokenDeadline) await page.waitForTimeout(100)
  if (!studentAccessToken || !kioskSessionToken) throw new Error('Could not capture student access/session tokens from real Desktop requests.')

  const officerLogin = await api('/auth/password-login', {
    method: 'POST', body: { username: officerUsername, password: officerPassword },
  })
  if (!officerLogin.response.ok || !officerLogin.payload?.accessToken) throw new Error('Examination officer login failed.')
  const officerToken = officerLogin.payload.accessToken
  const ticketId = '00000000-0000-0000-0000-000000000028'
  const issue = () => api(`/official-exams/tickets/${ticketId}/emergency-exit-challenges`, {
    method: 'POST', token: officerToken, body: { reason: 'Kiểm thử E2E lối thoát khẩn cấp DK-11.' },
  })
  const consume = (challenge, targetDevice = deviceId) => api(`/official-exams/tickets/${ticketId}/emergency-exit/consume`, {
    method: 'POST', token: studentAccessToken,
    headers: {
      'X-Device-Id': targetDevice,
      'X-Kiosk-Version': kioskVersion,
      'X-Kiosk-Session-Token': kioskSessionToken,
    },
    body: { challenge },
  })

  const first = await issue()
  if (!first.response.ok || !first.payload?.challenge) {
    throw new Error(`Officer could not issue the first challenge. ${describeApiFailure(first)}`)
  }
  const wrongCode = await consume('00000000000000000000000000000000')
  if (wrongCode.response.status !== 403) throw new Error(`Wrong challenge expected 403, received ${wrongCode.response.status}.`)
  const wrongDevice = await consume(first.payload.challenge, 'oes-e2e-wrong-device-0001')
  if (![403, 409].includes(wrongDevice.response.status)) throw new Error(`Wrong device expected 403/409, received ${wrongDevice.response.status}.`)
  mark('Challenge sai mã và sai thiết bị bị từ chối', 'PASS')

  const expiring = await issue()
  if (!expiring.response.ok || !expiring.payload?.challenge) {
    throw new Error(`Officer could not issue expiring challenge. ${describeApiFailure(expiring)}`)
  }
  // Expiry is a Backend contract. Keep this wait independent from the Electron
  // renderer lifecycle so a renderer reload cannot shorten or cancel the test.
  await new Promise((resolve) => setTimeout(resolve, expiryWaitSeconds * 1_000))
  const expired = await consume(expiring.payload.challenge)
  if (expired.response.status !== 403) throw new Error(`Expired challenge expected 403, received ${expired.response.status}.`)
  mark('Challenge hết hạn bị từ chối', 'PASS')

  const valid = await issue()
  if (!valid.response.ok || !valid.payload?.challenge) {
    throw new Error(`Officer could not issue valid challenge. ${describeApiFailure(valid)}`)
  }
  await page.getByRole('button', { name: 'Thoát khẩn cấp' }).click()
  await page.locator('#emergency-exit-challenge').fill(valid.payload.challenge)
  const closed = app.waitForEvent('close', { timeout: 20_000 })
  await page.getByRole('button', { name: /Xác thực và thoát/ }).click()
  await closed
  app = null
  mark('Desktop chỉ thoát sau khi Backend xác thực challenge', 'PASS')

  const reused = await consume(valid.payload.challenge)
  if (reused.response.status !== 403) throw new Error(`Reused challenge expected 403, received ${reused.response.status}.`)
  mark('Challenge đã dùng không thể phát lại', 'PASS')
} catch (error) {
  const detail = error instanceof Error ? error.message : String(error)
  mark('E2E DK-11', 'FAIL', detail)
  if (app) {
    const page = await app.firstWindow().catch(() => null)
    if (page) await page.screenshot({ path: path.join(artifactDir, 'failure.png'), fullPage: true }).catch(() => undefined)
  }
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => undefined)
  vite.kill('SIGTERM')
  report.viteOutput = viteOutput
  await writeFile(path.join(artifactDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
  process.stdout.write(`Artifacts: ${artifactDir}\n`)
}
