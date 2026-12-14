import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { assertRecoveryFixture, fixtureSql as sql } from './local-recovery-fixture.mjs'

assertRecoveryFixture()
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webRoot = path.resolve(root, '..', 'oral-exam-system', 'frontend')
const username = process.env.KIOSK_E2E_OFFICER_USERNAME
const password = process.env.KIOSK_E2E_OFFICER_PASSWORD
assert.ok(username && password, 'Provide isolated fixture officer credentials through environment.')
const output = path.resolve(root, '..', 'tmp', `kiosk-policy-wizard-e2e-${Date.now()}`)
await mkdir(output, { recursive: true })
const report = { scope: 'current Web React UI → real isolated API/PostgreSQL; no HTTP mocking; concurrent publish state injected in disposable DB', steps: [], shifts: [], requests: [], errors: [], consoleErrors: [] }
const mark = name => { report.steps.push({ name, status: 'PASS' }); console.log(`PASS ${name}`) }
const sessionId = '00000000-0000-0000-0000-00000000002b'
const fixture = JSON.parse(sql(`SELECT row_to_json(s) FROM (SELECT proctor_user_id,examiner_user_id FROM kiosk_d01_shift_template WHERE id='00000000-0000-0000-0000-000000000027') s;`))
const latest = Number(sql('SELECT EXTRACT(EPOCH FROM MAX(end_time)) FROM real_exam_session_shifts;')) * 1000
const startBase = Math.max(Date.now(), latest) + 2 * 86400000
const localInputTime = ms => { const date = new Date(ms); return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
process.env.VITE_API_BASE_URL = '/api/v1'
process.env.VITE_API_PROXY_TARGET = 'http://127.0.0.1:5015'
// This flow exercises password login; OAuth origin registration is a separate acceptance gate.
process.env.VITE_GOOGLE_CLIENT_ID = ''
const webBase = 'http://127.0.0.1:5186'
const server = await createServer({ root: webRoot, configFile: path.join(webRoot, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 5186, strictPort: true } })
await server.listen()
let browser, page
const checkboxes = scope => ({
  displays: scope.getByRole('checkbox', { name: /Cho phép nhiều màn hình/ }),
  device: scope.getByRole('checkbox', { name: /Kiểm tra trùng thiết bị trong ca/ }),
  keyboard: scope.getByRole('checkbox', { name: /Khóa phím Windows và tổ hợp chuyển ứng dụng/ }),
  focus: scope.getByRole('checkbox', { name: /Giám sát mất focus/ }),
})
async function readDbPolicy(id) {
  return JSON.parse(sql(`SELECT json_build_object('checkInPhotoPolicy',check_in_photo_policy,'allowMultipleDisplays',allow_multiple_displays,'enforceUniqueDevice',enforce_unique_device,'enableKeyboardLockdown',enable_keyboard_lockdown,'enableFocusMonitoring',enable_focus_monitoring) FROM real_exam_session_shifts WHERE id='${id}';`))
}
async function createShift(kind, index) {
  await page.getByRole('button', { name: /Tạo Ca \/ Phòng/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Tạo ca với nhiều phòng thi' })
  await dialog.waitFor()
  const check = checkboxes(dialog)
  assert.equal(await dialog.getByLabel('Xác minh ảnh điểm danh', { exact: false }).inputValue(), 'REQUIRED_WITH_PROCTOR_FALLBACK')
  assert.equal(await check.displays.isChecked(), false)
  assert.equal(await check.device.isChecked(), true)
  assert.equal(await check.keyboard.isChecked(), true)
  assert.equal(await check.focus.isChecked(), true)
  if (index === 0) mark('Wizard hiển thị đủ năm chính sách và mặc định an toàn')
  const name = `E2E Wizard ${kind} ${Date.now()}`
  await dialog.getByLabel('Tên ca thi', { exact: true }).fill(name)
  await dialog.getByLabel('Giờ bắt đầu nhóm ca').fill(localInputTime(startBase + index * 86400000))
  await dialog.getByLabel('Giờ kết thúc nhóm ca').fill(localInputTime(startBase + index * 86400000 + 3600000))
  await dialog.getByLabel('Số lượng phòng').fill('1')
  await dialog.getByLabel('Giám thị phòng 1', { exact: true }).selectOption(fixture.proctor_user_id)
  await dialog.getByLabel('Giám khảo phòng 1', { exact: true }).selectOption(fixture.examiner_user_id)
  const expected = kind === 'Demo' ? { checkInPhotoPolicy: 'DISABLED', allowMultipleDisplays: true, enforceUniqueDevice: false, enableKeyboardLockdown: false, enableFocusMonitoring: false }
    : { checkInPhotoPolicy: 'REQUIRED_WITH_PROCTOR_FALLBACK', allowMultipleDisplays: false, enforceUniqueDevice: true, enableKeyboardLockdown: true, enableFocusMonitoring: true }
  if (kind === 'Demo') {
    await dialog.getByLabel('Xác minh ảnh điểm danh', { exact: false }).selectOption('DISABLED')
    await check.displays.check()
    await check.device.uncheck()
    await check.keyboard.uncheck()
    await check.focus.uncheck()
  }
  await page.screenshot({ path: path.join(output, `${kind}-wizard-before-submit.png`), fullPage: true })
  const responsePromise = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/sessions/${sessionId}/shifts/batch`))
  await dialog.getByRole('button', { name: 'Mở 1 phòng thi', exact: true }).click()
  const response = await responsePromise
  assert.equal(response.status(), 201, `Batch create ${kind} must return Created`)
  const body = await response.json()
  const shifts = (body.data ?? body).shifts
  assert.equal(shifts.length, 1)
  const id = shifts[0].id
  report.shifts.push(id)
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await readDbPolicy(id), expected)
  const sent = response.request().postDataJSON()
  for (const [key, value] of Object.entries(expected)) assert.equal(sent[key], value)
  mark(`Tạo ca ${kind} qua wizard → payload và năm cột DB đúng`)
  return { id, expected, name }
}
try {
  const executablePath = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
  assert.ok(executablePath, 'An installed Chromium browser is required.')
  browser = await chromium.launch({ executablePath, headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
  page.on('pageerror', error => report.errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') report.consoleErrors.push({ text: message.text(), url: message.location().url.split('?')[0] })
  })
  page.on('response', response => { if (response.url().includes('/api/')) report.requests.push({ method: response.request().method(), path: new URL(response.url()).pathname, status: response.status() }) })
  await page.goto(`${webBase}/login`)
  await page.locator('#login-username').fill(username)
  await page.locator('#login-password').fill(password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.waitForURL('**/examination-officer/**', { timeout: 20000 })
  mark('Khảo thí đăng nhập qua UI và API thật')
  await page.goto(`${webBase}/examination-officer/exams/${sessionId}?step=2`)
  await page.getByRole('button', { name: /Tạo Ca \/ Phòng/ }).waitFor({ timeout: 20000 })
  const a = await createShift('Default', 0)
  const b = await createShift('Demo', 1)
  await page.reload()
  const card = page.locator('article').filter({ hasText: b.name })
  await card.getByRole('button', { name: 'Cập nhật ca', exact: true }).click()
  const edit = page.getByRole('dialog').filter({ has: page.locator('#detail-edit-check-in-photo-policy') })
  const check = checkboxes(edit)
  assert.equal(await edit.getByLabel('Chính sách ảnh điểm danh').inputValue(), 'DISABLED')
  assert.equal(await check.displays.isChecked(), true)
  assert.equal(await check.device.isChecked(), false)
  assert.equal(await check.keyboard.isChecked(), false)
  assert.equal(await check.focus.isChecked(), false)
  mark('Reload → mở sửa ca Demo → năm policy được khôi phục đúng từ API')
  await check.keyboard.check()
  const save = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(`/shifts/${b.id}`))
  await edit.getByRole('button', { name: /Lưu thay đổi|Cập nhật ca|Lưu cập nhật/ }).click()
  assert.equal((await save).status(), 204)
  await edit.waitFor({ state: 'hidden' })
  assert.deepEqual(await readDbPolicy(b.id), { ...b.expected, enableKeyboardLockdown: true })
  assert.deepEqual(await readDbPolicy(a.id), a.expected)
  mark('Sửa khóa phím ca Demo qua UI → DB cập nhật, ca Default không đổi')
  const locked = page.locator('article').filter({ hasText: 'D01 LOCAL DEMO' })
  assert.equal(await locked.getByRole('button', { name: 'Cập nhật ca', exact: true }).isDisabled(), true)
  mark('Ca đã mở đề hiển thị Cập nhật ca bị khóa')
  await card.getByRole('button', { name: 'Cập nhật ca', exact: true }).click()
  const concurrentEdit = page.getByRole('dialog', { name: 'Cập nhật ca thi' })
  await checkboxes(concurrentEdit).keyboard.uncheck()
  // Another actor publishing during an open edit dialog is injected only into this cloned fixture.
  sql(`UPDATE real_exam_session_shifts SET is_exam_published=true,published_at=NOW() WHERE id='${b.id}';`)
  const rejectedSave = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(`/shifts/${b.id}`))
  await concurrentEdit.getByRole('button', { name: 'Lưu cập nhật ca thi', exact: true }).click()
  const rejection = await rejectedSave
  assert.equal(rejection.status(), 409)
  assert.equal((await rejection.json()).code, 'SHIFT_EXAM_PUBLISHED')
  const conflictAlert = concurrentEdit.getByRole('alert')
  await conflictAlert.waitFor()
  assert.match(await conflictAlert.innerText(), /công bố đề|mở đề|phát đề/i)
  assert.equal(await conflictAlert.evaluate(element => element === document.activeElement), true, 'Save error must receive keyboard focus')
  assert.equal(await checkboxes(concurrentEdit).keyboard.isChecked(), false, 'Rejected save preserves the unsaved form choice')
  assert.deepEqual(await readDbPolicy(b.id), { ...b.expected, enableKeyboardLockdown: true })
  const errorInView = await conflictAlert.evaluate(element => new Promise(resolve => {
    const observer = new IntersectionObserver(entries => {
      observer.disconnect()
      resolve(entries[0].isIntersecting && entries[0].intersectionRatio >= 0.5)
    }, { threshold: [0, 0.5, 1] })
    observer.observe(element)
  }))
  await page.screenshot({ path: path.join(output, 'concurrent-publish-rejected.png'), fullPage: true })
  await concurrentEdit.screenshot({ path: path.join(output, 'conflict-modal.png') })
  if (errorInView) mark('Ca bị mở đề trong lúc đang sửa → API 409, lỗi trong vùng nhìn thấy, DB không bị ghi đè')
  else {
    const detail = 'API rejects correctly and preserves policy, but the inline error is clipped above the scrolled form; no immediate visible error feedback after Save.'
    report.steps.push({ name: 'D01-E2E-UI01: lỗi 409 phải hiện trong vùng nhìn thấy sau Lưu', status: 'FAIL', detail })
    console.error(`FAIL D01-E2E-UI01: ${detail}`)
    process.exitCode = 1
    await conflictAlert.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, 'conflict-error-after-manual-scroll.png'), fullPage: true })
  }
  await concurrentEdit.getByRole('button', { name: /Hủy|Đóng/, exact: true }).first().click()
  await page.goto(`${webBase}/examination-officer/monitor/${b.id}`)
  const displayPolicy = page.locator('section').filter({ has: page.getByText('Cho phép nhiều màn hình', { exact: true }) })
  await displayPolicy.getByText('Đang cho phép', { exact: true }).waitFor({ timeout: 20000 })
  await displayPolicy.getByText('Đang bật', { exact: true }).waitFor()
  await displayPolicy.getByText('Giám sát mất focus', { exact: true }).waitFor()
  assert.equal(await displayPolicy.getByRole('checkbox').count(), 0)
  assert.equal(await displayPolicy.getByRole('switch').count(), 0)
  mark('Màn giám sát hiển thị đúng nhiều màn hình/khóa phím, không có toggle sửa policy')
  assert.deepEqual(report.errors, [], 'Unexpected browser exceptions must fail acceptance')
  assert.deepEqual(report.requests.filter(request => request.status >= 400 &&
    !(request.method === 'PUT' && request.path.endsWith(`/shifts/${b.id}`) && request.status === 409)), [], 'Only the deliberate policy conflict may fail HTTP')
  assert.deepEqual(report.consoleErrors.filter(error =>
    !(error.url.endsWith(`/shifts/${b.id}`) && /status of 409/.test(error.text))), [], 'Unexpected console errors must fail acceptance')
  await page.screenshot({ path: path.join(output, 'final-policy-cards.png'), fullPage: true })
} catch (error) {
  report.steps.push({ name: 'Browser acceptance', status: 'FAIL', detail: error.message })
  console.error(error.message)
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {})
    await writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => ''))
  }
  process.exitCode = 1
} finally {
  await browser?.close()
  await server.close()
  for (const id of report.shifts) sql(`DELETE FROM real_exam_session_shifts WHERE id='${id}';`)
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`Artifacts: ${output}`)
}
