import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertRecoveryFixture, fixtureSql as sql, recoveryApiBase as base } from './local-recovery-fixture.mjs'

// API acceptance only; not a claim of wizard UI or packaged keyboard-hook acceptance.
assertRecoveryFixture()
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp', `kiosk-policy-e2e-${Date.now()}`)
await mkdir(output, { recursive: true })
const report = { scope: 'real isolated local API/PostgreSQL, no browser/wizard/hook claim', database: 'oralexam_kiosk_b01_e2e_20261212', shifts: [], checks: [] }
async function request(endpoint, method = 'GET', body, token) {
  const response = await fetch(`${base}${endpoint}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const payload = await response.json().catch(() => null)
  return { status: response.status, data: payload?.data ?? payload }
}
const check = name => { report.checks.push({ name, status: 'PASS' }); console.log(`PASS ${name}`) }
try {
  const username = process.env.KIOSK_E2E_OFFICER_USERNAME
  const password = process.env.KIOSK_E2E_OFFICER_PASSWORD
  assert.ok(username && password, 'Provide officer fixture credentials through environment.')
  const login = await request('/auth/password-login', 'POST', { username, password })
  assert.equal(login.status, 200)
  const token = login.data.accessToken
  const fixture = JSON.parse(sql(`SELECT row_to_json(s) FROM (SELECT session_id,proctor_user_id,examiner_user_id FROM real_exam_session_shifts WHERE id='00000000-0000-0000-0000-000000000027') s;`))
  const latestShiftEndMs = Number(sql('SELECT EXTRACT(EPOCH FROM MAX(end_time)) FROM real_exam_session_shifts;')) * 1000
  const baseTime = Math.max(Date.now(), latestShiftEndMs) + 86400000
  const time = day => new Date(baseTime + day * 86400000).toISOString()
  const defaults = { sessionId: fixture.session_id, shiftName: `E2E policy A ${Date.now()}`, roomLab: 'E2E-A', startTime: time(8), endTime: time(8.05), proctorUserId: fixture.proctor_user_id, examinerUserId: fixture.examiner_user_id, maxSeats: 24 }
  const a = await request('/official-exams/shifts', 'POST', defaults, token)
  assert.equal(a.status, 200, JSON.stringify(a.data))
  const bBody = { ...defaults, shiftName: `E2E policy B ${Date.now()}`, roomLab: 'E2E-B', startTime: time(9), endTime: time(9.05), checkInPhotoPolicy: 'DISABLED', allowMultipleDisplays: true, enforceUniqueDevice: false, enableKeyboardLockdown: false }
  const b = await request('/official-exams/shifts', 'POST', bBody, token)
  assert.equal(b.status, 200, JSON.stringify(b.data))
  report.shifts.push(a.data.id, b.data.id)
  const getPolicy = async id => {
    const result = await request(`/official-exams/shifts/${id}/kiosk-environment-policy`, 'GET', undefined, token)
    assert.equal(result.status, 200)
    return result.data
  }
  const keys = ['checkInPhotoPolicy', 'allowMultipleDisplays', 'enforceUniqueDevice', 'enableKeyboardLockdown']
  const select = policy => Object.fromEntries(keys.map(key => [key, policy[key]]))
  const expectedA = { checkInPhotoPolicy: 'REQUIRED_WITH_PROCTOR_FALLBACK', allowMultipleDisplays: false, enforceUniqueDevice: true, enableKeyboardLockdown: true }
  assert.deepEqual(select(await getPolicy(a.data.id)), expectedA)
  assert.deepEqual(select(await getPolicy(b.data.id)), select(bBody))
  check('Tạo hai ca: mặc định an toàn và demo; đọc đủ bốn policy độc lập')
  const changedB = { ...bBody, enableKeyboardLockdown: true }
  const updated = await request(`/official-exams/shifts/${b.data.id}`, 'PUT', changedB, token)
  assert.equal(updated.status, 204, JSON.stringify(updated.data))
  assert.deepEqual(select(await getPolicy(b.data.id)), select(changedB))
  assert.deepEqual(select(await getPolicy(a.data.id)), expectedA)
  check('Sửa ca B trước sử dụng thành công; ca A không đổi')
  assert.equal(sql(`SELECT COUNT(*) FROM audit_logs WHERE entity_id='${b.data.id}' AND action='UPDATE_OFFICIAL_EXAM_SHIFT_POLICY' AND user_id='${login.data.user.id}' AND old_values IS NOT NULL AND new_values IS NOT NULL;`), '1')
  const audit = JSON.parse(sql(`SELECT json_build_object('old',old_values,'new',new_values) FROM audit_logs WHERE entity_id='${b.data.id}' AND action='UPDATE_OFFICIAL_EXAM_SHIFT_POLICY';`))
  const decode = value => typeof value === 'string' ? JSON.parse(value) : value
  assert.equal(decode(audit.old).EnableKeyboardLockdown, false)
  assert.equal(decode(audit.new).EnableKeyboardLockdown, true)
  assert.equal(sql(`SELECT COUNT(*) FROM audit_logs WHERE entity_id IN ('${a.data.id}','${b.data.id}') AND action='CREATE_OFFICIAL_EXAM_SHIFT';`), '2')
  check('Tạo/sửa policy lưu audit đúng cán bộ, entity và giá trị trước/sau')
  const activePolicyBefore = await getPolicy('00000000-0000-0000-0000-000000000027')
  const guard = await request('/official-exams/shifts/00000000-0000-0000-0000-000000000027', 'PUT', { ...defaults, shiftName: 'Must not apply' }, token)
  assert.equal(guard.status, 409, JSON.stringify(guard.data))
  assert.equal(guard.data.code, 'SHIFT_EXAM_PUBLISHED')
  assert.deepEqual(await getPolicy('00000000-0000-0000-0000-000000000027'), activePolicyBefore)
  check('Ca đã mở đề từ chối sửa 409 SHIFT_EXAM_PUBLISHED')
  const student = await request('/auth/password-login', 'POST', { username: process.env.KIOSK_E2E_USERNAME, password: process.env.KIOSK_E2E_PASSWORD })
  assert.equal(student.status, 200)
  const forbidden = await request(`/official-exams/shifts/${b.data.id}`, 'PUT', changedB, student.data.accessToken)
  assert.equal(forbidden.status, 403)
  check('Sinh viên không được sửa chính sách ca thi (403)')
} catch (error) {
  report.checks.push({ name: 'API acceptance', status: 'FAIL', detail: error.message })
  console.error(error.message)
  process.exitCode = 1
} finally {
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(`Artifacts: ${output}`)
}
