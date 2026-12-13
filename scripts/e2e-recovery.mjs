import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { _electron as electron } from 'playwright-core'
import { createServer } from 'vite'
import { assertRecoveryFixture, fixtureSql as sql, recoveryApiBase as apiBase } from './local-recovery-fixture.mjs'

// Explicit isolated local fixture. Never accept the user's normal database/API here.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
assertRecoveryFixture()
const username = process.env.KIOSK_E2E_USERNAME
const password = process.env.KIOSK_E2E_PASSWORD
const proctorUsername = process.env.KIOSK_E2E_PROCTOR_USERNAME
const proctorPassword = process.env.KIOSK_E2E_PROCTOR_PASSWORD
if (![username, password, proctorUsername, proctorPassword].every(Boolean)) throw new Error('Provide local fixture credentials via environment.')
const artifactDir = path.resolve(root, '..', 'tmp', `kiosk-recovery-e2e-${Date.now()}`)
await mkdir(artifactDir, { recursive: true })
const report = { scope: 'development Electron + real isolated local API/PostgreSQL; synthetic media; STT fixture', database: 'oralexam_kiosk_b01_e2e_20261212', tickets: [], steps: [], http: [], errors: [] }
const mark = (name, detail = '') => { report.steps.push({ name, status: 'PASS', detail }); console.log(`PASS ${name}${detail ? `: ${detail}` : ''}`) }
const shiftId = '00000000-0000-0000-0000-000000000027'
const originalTicketId = '00000000-0000-0000-0000-000000000028'
async function api(endpoint, { token, method = 'GET', body, device } = {}) {
  const response = await fetch(`${apiBase}${endpoint}`, { method, headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(device ? { 'X-Device-Id': device, 'X-Kiosk-Version': 'desktop-kiosk-0.1.1' } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(`${method} ${endpoint}: HTTP ${response.status} ${data?.errorCode ?? data?.title ?? ''}`)
    error.status = response.status
    error.code = data?.errorCode ?? data?.code
    error.endpoint = endpoint
    throw error
  }
  return data?.data ?? data
}
const proctor = await api('/auth/password-login', { method: 'POST', body: { username: proctorUsername, password: proctorPassword } })
sql(`CREATE TABLE IF NOT EXISTS kiosk_e2e_ticket_template AS SELECT * FROM student_exam_tickets WHERE id='${originalTicketId}';
 UPDATE real_exam_session_shifts SET start_time=NOW()-INTERVAL '2 days',end_time=NOW()-INTERVAL '1 day'
 WHERE id<>'${shiftId}' AND id IN (SELECT shift_id FROM student_exam_tickets WHERE student_id=(SELECT student_id FROM kiosk_e2e_ticket_template));
 UPDATE real_exam_session_shifts SET start_time=NOW()-INTERVAL '1 hour',end_time=NOW()+INTERVAL '1 day',status='in_progress',is_exam_published=true,
 check_in_photo_policy='DISABLED',allow_multiple_displays=true,enforce_unique_device=false,enable_keyboard_lockdown=false WHERE id='${shiftId}';
 UPDATE exam_structure_slots SET has_follow_up=false WHERE structure_id=(SELECT structure_id FROM exam_sets WHERE set_code='PRN231-SET03');`)
const vite = await createServer({ root, logLevel: 'error', server: { host: '127.0.0.1', port: 5174, strictPort: true,
  proxy: { '/api': { target: 'http://127.0.0.1:5015', changeOrigin: true }, '/uploads': { target: 'http://127.0.0.1:5015', changeOrigin: true } },
} })
await vite.listen()
let app, page, currentTicketId, currentProfile
let mutations = [], sttCount = 0
function resetTicket() {
  currentTicketId = randomUUID()
  report.tickets.push(currentTicketId)
  sql(`UPDATE student_exam_tickets SET status='SCHEDULED',device_id=NULL,device_locked_at=NULL,device_session_token_hash=NULL,checked_in_at='-infinity',is_locked=false
   WHERE shift_id='${shiftId}' AND student_id=(SELECT id FROM users WHERE username='thanhnqse184236');
   DELETE FROM grading_jobs WHERE submission_id IN (SELECT s.id FROM exam_question_submissions s JOIN student_exam_tickets t ON t.id=s.ticket_id WHERE t.shift_id='${shiftId}' AND t.student_id=(SELECT student_id FROM kiosk_e2e_ticket_template));
   DELETE FROM student_exam_tickets WHERE student_id=(SELECT student_id FROM kiosk_e2e_ticket_template) AND shift_id='${shiftId}';
   INSERT INTO student_exam_tickets SELECT (jsonb_populate_record(NULL::student_exam_tickets,to_jsonb(t)||jsonb_build_object('id','${currentTicketId}','status','SCHEDULED','device_id',NULL,'device_locked_at',NULL,'device_session_token_hash',NULL,'checked_in_at','-infinity','exam_started_at',NULL,'exam_deadline_utc',NULL,'submitted_at',NULL,'is_locked',false,'check_in_photo_captured_at',NULL,'check_in_photo_object_key',NULL,'check_in_photo_sha256',NULL))).* FROM kiosk_e2e_ticket_template t;`)
}
async function launch(profile) {
  currentProfile = profile
  const env = { ...process.env, KIOSK_MODE: '0', KIOSK_DISABLE_ALT_TAB: '1', KIOSK_API_BASE_URL: 'http://127.0.0.1:5174/api/v1' }
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'), cwd: root, env,
    args: ['.', `--user-data-dir=${profile}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${path.resolve(root, '..', 'tmp', 'desktop-kiosk-e2e-tone.wav').replaceAll('\\', '/')}`], timeout: 30000 })
  page = await app.firstWindow()
  await page.getByRole('heading', { name: 'Đăng nhập phòng thi', exact: true }).waitFor({ timeout: 20000 })
  await page.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    window.__e2eStreams = []
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.video && window.__e2eDenyCamera) throw new DOMException('E2E camera permission denied', 'NotAllowedError')
      const stream = await original(constraints)
      window.__e2eStreams.push(stream)
      return stream
    }
  })
  page.on('pageerror', error => report.errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') report.errors.push(message.text()) })
  page.on('request', request => {
    const pathname = new URL(request.url()).pathname
    if (request.method() !== 'GET' && /\/answers$|audio-upload|\/speech\/stt|writing-draft|\/submission$/.test(pathname)) mutations.push(pathname)
  })
  page.on('response', response => { if (response.url().includes('/api/v1/')) report.http.push({ method: response.request().method(), path: new URL(response.url()).pathname, status: response.status() }) })
  await page.route('**/speech/stt', route => {
    sttCount++
    return route.fulfill({ json: { text: 'The system stores every answer safely and processes it independently. A durable queue and a transaction prevent data loss during a connection failure.', rawText: 'The system stores every answer safely and processes it independently. A durable queue and a transaction prevent data loss during a connection failure.', provider: 'local-e2e-fixture', confidenceScore: 0.99, timestampsJson: '{}' } })
  })
}
async function loginAndEnter({ start = true, expectEvidence = false, account = { username, password } } = {}) {
  await page.locator('#username').fill(account.username)
  await page.locator('#password').fill(account.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.getByRole('heading', { name: 'Kiểm tra microphone', exact: true }).waitFor({ timeout: 20000 })
  const camera = page.getByRole('heading', { name: 'Ảnh điểm danh' })
  assert.equal(await camera.count(), 0, 'DISABLED camera policy takes effect at first ticket load')
  await page.getByRole('button', { name: 'Kiểm tra', exact: true }).click()
  const checkIn = page.getByRole('button', { name: /Hoàn tất kiểm tra và vào phòng chờ/ })
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /Hoàn tất kiểm tra và vào phòng chờ/.test(b.textContent) && !b.disabled), { timeout: 15000 })
  await checkIn.click()
  await page.getByText('Phòng chờ thí sinh', { exact: true }).waitFor({ timeout: 20000 })
  const startButton = page.getByRole('button', { name: /Bắt đầu làm bài/ })
  if (!start) return
  // Attendance is an actual separate proctor API mutation, never bypassed by SQL.
  if (await page.getByRole('button', { name: /Đang chờ Giám thị điểm danh/ }).count()) {
    await api(`/proctor/tickets/${currentTicketId}/attendance`, { token: proctor.accessToken, method: 'PUT', body: { isPresent: true } })
    const refresh = page.getByRole('button', { name: /Làm mới trạng thái đề/ })
    if (await refresh.count()) await refresh.click()
  }
  await startButton.click()
  await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).waitFor({ timeout: 20000 })
  if (expectEvidence) await page.getByRole('status').filter({ hasText: /bản ghi bị gián đoạn/ }).waitFor({ timeout: 10000 })
}
async function captures() {
  return page.evaluate(async ticketId => {
    const module = await import('/src/services/recording-journal.ts')
    const device = (await window.kioskApi.getRuntimeInfo()).deviceId
    const records = await module.loadRecordingCaptures(ticketId, device)
    return Promise.all(records.map(async r => ({ metadata: r.metadata, state: r.state, size: r.audio.size,
      hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.audio.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join(''),
    })))
  }, currentTicketId)
}
async function writingDrafts() {
  return page.evaluate(async ticketId => (await import('/src/services/offline-draft.ts')).loadTicketWritingDrafts(ticketId), currentTicketId)
}
async function recordNormalAnswer() {
  const submittedBefore = await page.locator('.v41-item-card.is-submitted').count()
  await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).click()
  await page.waitForTimeout(2200)
  await page.getByRole('button', { name: /Dừng ghi âm/ }).click()
  await page.waitForFunction(before => document.querySelector('#transcript') ||
    document.querySelectorAll('.v41-item-card.is-submitted').length > before, submittedBefore, { timeout: 45000 })
  const confirm = page.getByRole('button', { name: /Xác nhận và lưu câu trả lời/ })
  if (await confirm.count()) await confirm.click()
  await page.waitForFunction(before => document.querySelectorAll('.v41-item-card.is-submitted').length > before,
    submittedBefore, { timeout: 45000 })
}
async function reachWriting() {
  for (let turns = 0; turns < 12; turns++) {
    if (await page.getByLabel('Nội dung bài viết').count()) return
    const unanswered = await page.locator('.v41-item-card:not(.is-submitted)').count()
    if (unanswered && await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).count()) {
      await recordNormalAnswer()
    } else {
      await page.getByRole('button', { name: /Sang Bài kế tiếp|Hoàn thành Phần|Hoàn thành và sang phần tiếp/ }).first().click()
      await page.waitForTimeout(500)
    }
  }
  throw new Error('Did not reach Writing after bounded oral progression.')
}
try {
  if (process.env.KIOSK_E2E_FLOW === 'policies') {
    for (const allow of [true, false]) {
      sql(`UPDATE real_exam_session_shifts SET allow_multiple_displays=${allow} WHERE id='${shiftId}';`)
      resetTicket()
      await launch(path.join(artifactDir, `display-policy-${allow}`))
      await loginAndEnter()
      const details = `D01 injected display event ${Date.now()}`
      const controlDetails = `${details} control`
      const requests = []
      const observe = request => {
        if (request.url().endsWith('/anti-cheat/log')) requests.push(request.postDataJSON())
      }
      page.on('request', observe)
      // A later unrelated event must reach the real API; this proves the consumer is active.
      const controlSaved = page.waitForResponse(response => response.url().endsWith('/anti-cheat/log') &&
        response.request().postDataJSON()?.details === controlDetails)
      // Same IPC emitted by watchDisplayChanges; this does not simulate a physical monitor.
      await app.evaluate(({ BrowserWindow }, { details, controlDetails }) => {
        const contents = BrowserWindow.getAllWindows()[0].webContents
        contents.send('kiosk:security-event', {
          eventType: 'MULTI_MONITOR', details, timestampUtc: new Date().toISOString(),
        })
        contents.send('kiosk:security-event', {
          eventType: 'DISALLOWED_PROCESS', details: controlDetails, timestampUtc: new Date().toISOString(),
        })
      }, { details, controlDetails })
      assert.equal((await controlSaved).status(), 200)
      if (!allow) {
        for (let attempt = 0; attempt < 20; attempt++) {
          if (sql(`SELECT COUNT(*) FROM exam_anti_cheat_logs WHERE ticket_id='${currentTicketId}' AND details='${details}';`) === '1') break
          await page.waitForTimeout(100)
        }
      }
      const count = Number(sql(`SELECT COUNT(*) FROM exam_anti_cheat_logs WHERE ticket_id='${currentTicketId}' AND details='${details}';`))
      assert.equal(requests.filter(request => request.details === details).length, allow ? 0 : 1)
      assert.equal(sql(`SELECT COUNT(*) FROM exam_anti_cheat_logs WHERE ticket_id='${currentTicketId}' AND details='${controlDetails}';`), '1')
      page.off('request', observe)
      const name = `Main-process MULTI_MONITOR event with allowMultipleDisplays=${allow}`
      const detail = `expected logs=${allow ? 0 : 1}; actual logs=${count}; synthetic IPC, real API/PostgreSQL`
      if (count === (allow ? 0 : 1)) mark(name, detail)
      else {
        report.steps.push({ name, status: 'FAIL', detail })
        console.log(`FAIL ${name}: ${detail}`)
        process.exitCode = 1
      }
      await page.screenshot({ path: path.join(artifactDir, `display-policy-${allow}.png`), fullPage: true })
      await app.close()
      app = null
    }
    sql(`UPDATE real_exam_session_shifts SET allow_multiple_displays=true WHERE id='${shiftId}';`)
  }
  if (!['camera', 'policies'].includes(process.env.KIOSK_E2E_FLOW)) {
  resetTicket()
  await launch(path.join(artifactDir, 'crash-profile'))
  await loginAndEnter({ start: false })
  const waiting = await page.locator('body').innerText()
  assert.match(waiting, /Đang chờ Giám thị điểm danh/)
  assert.equal(await page.getByRole('button', { name: /Đang chờ Giám thị điểm danh/ }).isEnabled(), false)
  mark('Đăng nhập → kiểm tra âm thanh → phòng chờ khóa trước điểm danh')
  await api(`/proctor/tickets/${currentTicketId}/attendance`, { token: proctor.accessToken, method: 'PUT', body: { isPresent: true } })
  await page.getByRole('button', { name: /Làm mới trạng thái đề/ }).click()
  await page.getByRole('button', { name: /Bắt đầu làm bài/ }).click()
  const record = page.getByRole('button', { name: /Bắt đầu ghi âm/ })
  await record.waitFor({ timeout: 20000 })
  mark('Giám thị điểm danh → bắt đầu bài thi qua Backend thật')
  await record.click()
  await page.waitForTimeout(1700)
  const before = await captures()
  assert.ok(before.some(c => c.state === 'RECORDING' && c.size > 0))
  const deadlines = sql(`SELECT exam_deadline_utc FROM student_exam_tickets WHERE id='${currentTicketId}';`)
  const countBefore = mutations.length
  const crash = page.waitForEvent('crash', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  await crash
  await app.close()
  app = null
  await launch(currentProfile)
  await loginAndEnter({ expectEvidence: true })
  assert.equal(sql(`SELECT exam_deadline_utc FROM student_exam_tickets WHERE id='${currentTicketId}';`), deadlines)
  const after = await captures()
  assert.equal(after.length, before.length)
  assert.ok(after[0].size >= before[0].size)
  assert.equal(sttCount, 0)
  assert.equal(mutations.length, countBefore, 'evidence must not trigger answer/STT/upload/draft replay')
  await page.screenshot({ path: path.join(artifactDir, 'crash-recovered.png'), fullPage: true })
  mark('Crash đang ghi → mở lại cùng profile → giữ evidence, không tự nộp, deadline không reset')
  await app.close()
  app = null
  resetTicket()
  await launch(path.join(artifactDir, 'writing-profile'))
  await loginAndEnter()
  const activeDeviceId = (await page.evaluate(() => window.kioskApi.getRuntimeInfo())).deviceId
  const secondAccount = { username: process.env.KIOSK_E2E_SECOND_USERNAME, password: process.env.KIOSK_E2E_SECOND_PASSWORD }
  assert.ok(secondAccount.username && secondAccount.password, 'Provide second fixture account.')
  assert.equal(secondAccount.username, 'thanhnqse184236', 'This runner uses the fixed isolated second-student fixture.')
  const secondTicketId = sql(`SELECT id FROM student_exam_tickets WHERE shift_id='${shiftId}' AND student_id=(SELECT id FROM users WHERE username='thanhnqse184236');`)
  try {
    const second = await api('/auth/kiosk/password-login', { method: 'POST', device: activeDeviceId, body: secondAccount })
    await api(`/official-exams/tickets/${secondTicketId}/check-in`, { token: second.accessToken, method: 'POST', device: activeDeviceId, body: { deviceId: activeDeviceId, kioskVersion: 'desktop-kiosk-0.1.1' } })
    assert.fail('Second account must not check in while the first ticket is active on the same device.')
  } catch (error) {
    assert.equal(error.status, 409)
    assert.equal(error.code, 'DEVICE_IN_USE_OTHER_TICKET')
    assert.equal(error.endpoint, `/official-exams/tickets/${secondTicketId}/check-in`)
  }
  mark('Demo vẫn chặn hai tài khoản active đồng thời trên cùng thiết bị')
  await reachWriting()
  const audioEvidence = await captures()
  assert.ok(audioEvidence.length > 0)
  assert.ok(audioEvidence.every(c => c.state === 'STOPPED' && c.size > 0))
  const serverAudio = JSON.parse(sql(`SELECT json_agg(json_build_object('questionId',exam_question_id,'questionItemId',question_item_id,'hash',audio_hash_sha256)) FROM exam_question_submissions WHERE ticket_id='${currentTicketId}' AND audio_object_key IS NOT NULL;`))
  const scopeAndHash = audioEvidence.map(c => ({ questionId: c.metadata.questionId, questionItemId: c.metadata.questionItemId, hash: c.hash }))
  const order = values => values.sort((a, b) => String(a.questionItemId).localeCompare(String(b.questionItemId)))
  assert.deepEqual(order(serverAudio), order(scopeAndHash))
  mark('Thu/dừng/xác nhận câu nói → audio trên Server, evidence local STOPPED đúng scope')
  const writing = page.getByLabel('Nội dung bài viết')
  const localText = 'This draft must survive a renderer crash before it reaches the server. Transactions, durable storage and idempotent requests keep each answer attached to the correct student, question and exam session.'
  await page.route('**/writing-draft', route => route.abort('internetdisconnected'))
  await writing.fill(localText)
  await page.waitForTimeout(3800)
  const localDrafts = await writingDrafts()
  assert.ok(localDrafts.some(d => d.writtenAnswerText === localText))
  assert.equal(sql(`SELECT COUNT(*) FROM exam_question_submissions WHERE ticket_id='${currentTicketId}' AND written_answer_text IS NOT NULL;`), '0')
  const writingDeadline = sql(`SELECT exam_deadline_utc FROM student_exam_tickets WHERE id='${currentTicketId}';`)
  await page.screenshot({ path: path.join(artifactDir, 'writing-local-before-crash.png'), fullPage: true })
  const writingCrash = page.waitForEvent('crash', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer())
  await writingCrash
  await app.close()
  app = null
  await launch(currentProfile)
  // Resume may start directly in Writing rather than an oral slot.
  await loginAndEnter({ start: false })
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.get
    window.__e2eFailWritingRead = true
    IDBObjectStore.prototype.get = function (...args) {
      if (this.name === 'encrypted-writing-drafts' && window.__e2eFailWritingRead) throw new DOMException('Injected disposable local read failure', 'UnknownError')
      return original.apply(this, args)
    }
  })
  await page.getByRole('button', { name: /Bắt đầu làm bài/ }).click()
  await page.getByLabel('Nội dung bài viết').waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: 'Thử khôi phục lại', exact: true }).waitFor({ timeout: 10000 })
  assert.equal(await page.getByLabel('Nội dung bài viết').isDisabled(), true)
  await page.evaluate(() => { window.__e2eFailWritingRead = false })
  await page.getByRole('button', { name: 'Thử khôi phục lại', exact: true }).click()
  await page.waitForFunction(expected => document.querySelector('textarea[aria-label="Nội dung bài viết"]')?.value === expected,
    localText, { timeout: 15000 })
  assert.equal(sql(`SELECT exam_deadline_utc FROM student_exam_tickets WHERE id='${currentTicketId}';`), writingDeadline)
  await page.screenshot({ path: path.join(artifactDir, 'writing-recovered.png'), fullPage: true })
  mark('Writing local chưa sync → crash/relaunch → khôi phục đúng nội dung, deadline cũ')
  mark('Lỗi đọc Writing local → khóa input và báo rõ → thử lại khôi phục nguyên nội dung')
  await page.getByRole('button', { name: /Hoàn thành Phần|Hoàn thành phần cuối/ }).first().click()
  await page.getByRole('button', { name: 'Xác nhận hoàn thành Phần', exact: true }).click()
  await page.waitForFunction(() => /Bài làm đã được lưu an toàn/.test(document.body.innerText) ||
    [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Xác nhận nộp bài'), null, { timeout: 45000 })
  const finalConfirmation = page.getByRole('button', { name: 'Xác nhận nộp bài', exact: true })
  if (await finalConfirmation.count()) await finalConfirmation.click()
  await page.getByRole('heading', { name: /Bài làm đã được lưu an toàn/ }).waitFor({ timeout: 45000 })
  const submitted = sql(`SELECT status FROM student_exam_tickets WHERE id='${currentTicketId}';`)
  assert.ok(['SUBMITTED', 'AI_GRADED', 'AUDITED'].includes(submitted))
  assert.equal(sql(`SELECT COUNT(*) FROM exam_question_submissions WHERE ticket_id='${currentTicketId}' AND written_answer_text='${localText.replaceAll("'", "''")}';`), '1')
  const retained = await captures()
  assert.equal(retained.length, audioEvidence.length)
  mark('Nộp phần cuối không bấm hoàn thành Writing riêng → lưu Writing và giữ recording evidence sau receipt')
  const firstTicketId = currentTicketId
  await app.close()
  app = null
  sql(`UPDATE real_exam_session_shifts SET enforce_unique_device=true WHERE id='${shiftId}';`)
  try {
    const second = await api('/auth/kiosk/password-login', { method: 'POST', device: activeDeviceId, body: secondAccount })
    await api(`/official-exams/tickets/${secondTicketId}/check-in`, { token: second.accessToken, method: 'POST', device: activeDeviceId, body: { deviceId: activeDeviceId, kioskVersion: 'desktop-kiosk-0.1.1' } })
    assert.fail('Strict device policy must reject reuse even after A submitted.')
  } catch (error) {
    assert.equal(error.status, 409)
    assert.equal(error.code, 'DEVICE_IN_USE_OTHER_TICKET')
    assert.equal(error.endpoint, `/official-exams/tickets/${secondTicketId}/check-in`)
  }
  mark('Bật kiểm tra trùng thiết bị → B bị chặn dùng máy A ngay cả khi A đã nộp')
  sql(`UPDATE real_exam_session_shifts SET enforce_unique_device=false WHERE id='${shiftId}';`)
  await launch(currentProfile)
  currentTicketId = secondTicketId
  await loginAndEnter({ start: false, account: secondAccount })
  assert.equal((await page.evaluate(() => window.kioskApi.getRuntimeInfo())).deviceId, activeDeviceId)
  assert.equal(await page.locator('.recording-evidence-notice').count(), 0)
  assert.equal((await captures()).length, 0)
  currentTicketId = firstTicketId
  assert.equal((await captures()).length, audioEvidence.length)
  mark('A đã nộp/đóng → B cùng profile/device vào phòng chờ; UI không lộ evidence A, dữ liệu A còn')
  await app.close()
  app = null
  resetTicket()
  await launch(path.join(artifactDir, 'disconnect-profile'))
  await loginAndEnter()
  const mutationsBeforeDisconnect = mutations.length
  const sttBeforeDisconnect = sttCount
  await page.getByRole('button', { name: /Bắt đầu ghi âm/ }).click()
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    const track = window.__e2eStreams.flatMap(stream => stream.getAudioTracks()).find(track => track.readyState === 'live')
    if (!track) throw new Error('No active test audio track')
    track.stop()
    track.dispatchEvent(new Event('ended'))
  })
  await page.getByRole('alert').filter({ hasText: /Microphone bị ngắt kết nối/ }).waitFor({ timeout: 10000 })
  await page.waitForTimeout(1000)
  const disconnected = await captures()
  assert.ok(disconnected.some(c => c.state === 'RECORDING' && c.size > 0))
  assert.equal(sttCount, sttBeforeDisconnect)
  assert.equal(mutations.length, mutationsBeforeDisconnect)
  mark('Dừng track + phát ended giả lập → lỗi mic rõ ràng, giữ evidence và không nộp/STT')
  }
  if (app) { await app.close(); app = null }
  for (const cameraPolicy of ['REQUIRED_PHOTO_ONLY', 'REQUIRED_WITH_PROCTOR_FALLBACK']) {
    resetTicket()
    sql(`UPDATE real_exam_session_shifts SET check_in_photo_policy='${cameraPolicy}' WHERE id='${shiftId}';`)
    await launch(path.join(artifactDir, `camera-${cameraPolicy}`))
    await page.locator('#username').fill(username)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    await page.getByRole('heading', { name: 'Ảnh điểm danh', exact: true }).waitFor({ timeout: 20000 })
    await page.getByRole('button', { name: 'Kiểm tra', exact: true }).click()
    await page.getByRole('button', { name: 'Kiểm tra lại', exact: true }).waitFor({ timeout: 10000 })
    const enter = page.getByRole('button', { name: /Hoàn tất kiểm tra và vào phòng chờ/ })
    assert.equal(await enter.isDisabled(), true)
    if (cameraPolicy === 'REQUIRED_PHOTO_ONLY') {
      await page.getByRole('button', { name: 'Mở camera', exact: true }).click()
      await page.getByRole('button', { name: 'Chụp ảnh', exact: true }).click()
      await page.getByRole('button', { name: 'Dùng ảnh này', exact: true }).click()
      await page.getByRole('button', { name: 'Xác nhận', exact: true }).click()
      await page.getByText('Đã xác nhận ảnh điểm danh', { exact: true }).waitFor({ timeout: 30000 })
      assert.equal(sql(`SELECT COUNT(*) FROM student_exam_tickets WHERE id='${currentTicketId}' AND check_in_photo_object_key IS NOT NULL;`), '1')
      mark('Camera bắt buộc → chụp/xác nhận ảnh → object key Server có, không cho bỏ qua')
    } else {
      await page.evaluate(() => { window.__e2eDenyCamera = true })
      await page.getByRole('button', { name: 'Mở camera', exact: true }).click()
      await page.getByRole('button', { name: 'Yêu cầu Giám thị đối chiếu', exact: true }).click()
      await page.getByText(/Đang chờ Giám thị xác nhận đối chiếu trực tiếp/).waitFor()
      assert.equal(await enter.isDisabled(), true)
      await api(`/proctor/tickets/${currentTicketId}/direct-check-in-verification/confirm`, { token: proctor.accessToken, method: 'POST', body: { note: 'Disposable E2E direct identification confirmed by assigned proctor.' } })
      await page.getByText('Giám thị đã xác nhận đối chiếu trực tiếp.', { exact: true }).waitFor({ timeout: 10000 })
      assert.equal(sql(`SELECT COUNT(*) FROM student_exam_tickets WHERE id='${currentTicketId}' AND direct_check_in_verification_confirmed_by IS NOT NULL AND direct_check_in_verification_confirmed_at IS NOT NULL;`), '1')
      mark('Camera bị từ chối giả lập → chờ Giám thị xác nhận API → mới cho check-in')
    }
    await enter.click()
    await page.getByText('Phòng chờ thí sinh', { exact: true }).waitFor({ timeout: 10000 })
    await app.close()
    app = null
  }
  assert.deepEqual(report.errors, [], 'No unexpected renderer exceptions or console errors are allowed.')
} catch (error) {
  report.steps.push({ name: 'Runtime acceptance', status: 'FAIL', detail: error.message })
  console.error(error.message)
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(artifactDir, 'failure.png'), fullPage: true }).catch(() => {})
    const ui = await page.locator('body').innerText().catch(() => '')
    await writeFile(path.join(artifactDir, 'failure-ui.txt'), ui)
  }
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
  await vite.close()
  await writeFile(path.join(artifactDir, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`Artifacts: ${artifactDir}`)
}
