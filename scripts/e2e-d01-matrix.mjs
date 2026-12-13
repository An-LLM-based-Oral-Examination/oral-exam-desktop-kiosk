import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { assertRecoveryFixture, fixtureSql as sql, recoveryApiBase as base } from './local-recovery-fixture.mjs'

// Mutations are restricted to the disposable local clone by the shared identity guard.
assertRecoveryFixture()
const output = new URL(`../../tmp/d01-matrix-${Date.now()}/`, import.meta.url)
await mkdir(output, { recursive: true })
const report = { scope: 'real isolated API/PostgreSQL; guard states injected only in cloned DB', checks: [], shifts: [] }
async function api(endpoint, method = 'GET', body, token) {
  const r = await fetch(`${base}${endpoint}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await r.json().catch(() => null)
  return { status: r.status, data: data?.data ?? data }
}
async function check(name, action) {
  try { await action(); report.checks.push({ name, status: 'PASS' }); console.log(`PASS ${name}`) }
  catch (e) { report.checks.push({ name, status: 'FAIL', detail: e.message }); console.log(`FAIL ${name}: ${e.message}`); process.exitCode = 1 }
}
const login = async (username, password, expectedRole) => {
  assert.ok(username && password, `Missing credentials for ${expectedRole ?? 'fixture'}`)
  const r = await api('/auth/password-login', 'POST', { username, password })
  assert.equal(r.status, 200, `Login fixture ${username}`)
  if (expectedRole) assert.equal(r.data.user.role, expectedRole)
  return r.data.accessToken
}
try {
  const token = await login(process.env.KIOSK_E2E_OFFICER_USERNAME, process.env.KIOSK_E2E_OFFICER_PASSWORD, 'examination_officer')
  const fixture = JSON.parse(sql(`SELECT row_to_json(s) FROM (SELECT session_id,proctor_user_id,examiner_user_id FROM real_exam_session_shifts WHERE id='00000000-0000-0000-0000-000000000027') s;`))
  let next = Math.max(Date.now(), Number(sql('SELECT EXTRACT(EPOCH FROM MAX(end_time)) FROM real_exam_session_shifts;')) * 1000) + 86400000
  const body = () => {
    next += 86400000
    return { sessionId: fixture.session_id, shiftName: `D01 matrix ${randomUUID()}`, roomLab: 'D01 isolated', startTime: new Date(next).toISOString(), endTime: new Date(next + 3600000).toISOString(), proctorUserId: fixture.proctor_user_id, examinerUserId: fixture.examiner_user_id, maxSeats: 24 }
  }
  const create = async overrides => {
    const payload = { ...body(), ...overrides }
    const r = await api('/official-exams/shifts', 'POST', payload, token)
    assert.equal(r.status, 200, JSON.stringify(r.data))
    report.shifts.push(r.data.id)
    return { id: r.data.id, payload }
  }
  const policy = async id => {
    const r = await api(`/official-exams/shifts/${id}/kiosk-environment-policy`, 'GET', undefined, token)
    assert.equal(r.status, 200)
    return r.data
  }
  const dbPolicy = id => sql(`SELECT json_build_array(check_in_photo_policy,allow_multiple_displays,enforce_unique_device,enable_keyboard_lockdown) FROM real_exam_session_shifts WHERE id='${id}';`)
  const auditCount = id => sql(`SELECT COUNT(*) FROM audit_logs WHERE entity_id='${id}';`)
  const batchBody = overrides => {
    const shift = body()
    return { shiftGroupName: shift.shiftName, startTime: shift.startTime, endTime: shift.endTime,
      rooms: [{ roomLab: 'D01-R1', maxSeats: 24 }, { roomLab: 'D01-R2', maxSeats: 24 }], ...overrides }
  }
  for (const photo of ['DISABLED', 'REQUIRED_PHOTO_ONLY', 'REQUIRED_WITH_PROCTOR_FALLBACK']) await check(`Batch two rooms independently persist policy ${photo}`, async () => {
    const payload = batchBody({ checkInPhotoPolicy: photo, allowMultipleDisplays: true, enforceUniqueDevice: false, enableKeyboardLockdown: false })
    const r = await api(`/official-exams/sessions/${fixture.session_id}/shifts/batch`, 'POST', payload, token)
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.shifts.length, 2)
    for (const shift of r.data.shifts) {
      report.shifts.push(shift.id)
      assert.equal(dbPolicy(shift.id), JSON.stringify([photo, true, false, false]).replaceAll(',', ', '))
    }
    const first = r.data.shifts[0], second = r.data.shifts[1]
    assert.equal((await api(`/official-exams/shifts/${first.id}/kiosk-environment-policy`, 'PUT', { allowMultipleDisplays: false }, token)).status, 200)
    assert.equal((await policy(second.id)).allowMultipleDisplays, true)
  })
  const a = await create({ checkInPhotoPolicy: 'DISABLED', allowMultipleDisplays: true, enforceUniqueDevice: false, enableKeyboardLockdown: false })
  for (const photo of ['DISABLED', 'REQUIRED_PHOTO_ONLY', 'REQUIRED_WITH_PROCTOR_FALLBACK']) {
    await check(`Photo enum roundtrip ${photo}`, async () => {
      const r = await api(`/official-exams/shifts/${a.id}`, 'PUT', { ...a.payload, checkInPhotoPolicy: photo }, token)
      assert.equal(r.status, 204, JSON.stringify(r.data)); assert.equal((await policy(a.id)).checkInPhotoPolicy, photo)
    })
  }
  for (const invalid of ['', 'disabled', 'UNKNOWN']) {
    await check(`Reject invalid photo ${JSON.stringify(invalid)}`, async () => {
      const before = dbPolicy(a.id), audits = auditCount(a.id)
      const r = await api(`/official-exams/shifts/${a.id}`, 'PUT', { ...a.payload, checkInPhotoPolicy: invalid }, token)
      assert.equal(r.status, 400, JSON.stringify(r.data)); assert.equal(dbPolicy(a.id), before); assert.equal(auditCount(a.id), audits)
    })
  }
  await check('Malformed boolean rejected without policy mutation', async () => {
    const before = dbPolicy(a.id)
    assert.equal((await api(`/official-exams/shifts/${a.id}`, 'PUT', { ...a.payload, allowMultipleDisplays: 'yes' }, token)).status, 400)
    assert.equal(dbPolicy(a.id), before)
  })
  await check('Omitted and null update policy fields preserve existing values', async () => {
    const before = dbPolicy(a.id)
    const { checkInPhotoPolicy, allowMultipleDisplays, enforceUniqueDevice, enableKeyboardLockdown, ...withoutPolicy } = a.payload
    for (const overrides of [{}, { checkInPhotoPolicy: null, allowMultipleDisplays: null, enforceUniqueDevice: null, enableKeyboardLockdown: null }]) {
      assert.equal((await api(`/official-exams/shifts/${a.id}`, 'PUT', { ...withoutPolicy, ...overrides }, token)).status, 204)
      assert.equal(dbPolicy(a.id), before)
    }
  })
  const endpoints = roleToken => [
    () => api('/official-exams/shifts', 'POST', body(), roleToken),
    () => api(`/official-exams/shifts/${a.id}`, 'PUT', a.payload, roleToken),
    () => api(`/official-exams/shifts/${a.id}/kiosk-environment-policy`, 'PUT', { allowMultipleDisplays: false }, roleToken),
    () => api(`/official-exams/sessions/${fixture.session_id}/shifts/batch`, 'POST', batchBody({}), roleToken),
  ]
  for (const [role, username, password] of [
    ['anonymous', null, null], ['student', process.env.KIOSK_E2E_USERNAME, process.env.KIOSK_E2E_PASSWORD],
    ['proctor', process.env.KIOSK_E2E_PROCTOR_USERNAME, process.env.KIOSK_E2E_PROCTOR_PASSWORD],
    ['lecturer', process.env.KIOSK_E2E_LECTURER_USERNAME, process.env.KIOSK_E2E_LECTURER_PASSWORD],
    ['department head', process.env.KIOSK_E2E_HEAD_USERNAME, process.env.KIOSK_E2E_HEAD_PASSWORD],
  ]) {
    await check(`RBAC ${role}: create/batch/full update/legacy update denied`, async () => {
      const anonymous = role === 'anonymous'
      const roleToken = anonymous ? undefined : await login(username, password, role === 'department head' ? 'department_head' : role)
      const before = dbPolicy(a.id), audits = auditCount(a.id)
      for (const call of endpoints(roleToken)) assert.equal((await call()).status, anonymous ? 401 : 403)
      assert.equal(dbPolicy(a.id), before); assert.equal(auditCount(a.id), audits)
    })
  }
  const guards = [
    ['published', "is_exam_published=true", 'SHIFT_EXAM_PUBLISHED'],
    ['published timestamp alone', 'published_at=NOW()', 'SHIFT_EXAM_PUBLISHED'],
    ['in progress', "status='in_progress'", 'SHIFT_NOT_SCHEDULED'],
    ['past start', "start_time=NOW()-INTERVAL '1 minute'", 'SHIFT_ALREADY_STARTED'],
    ['bound device', null, 'SHIFT_HAS_USED_TICKETS'],
    ['anti-cheat history', null, 'SHIFT_HAS_ANTI_CHEAT_LOGS'],
    ['attendance history', null, 'SHIFT_HAS_USED_TICKETS'],
    ['submission history', null, 'SHIFT_HAS_SUBMISSIONS'],
  ]
  for (const [name, state, code] of guards) await check(`Guard ${name}: both update routes deny, no mutation/audit`, async () => {
    const s = await create({ allowMultipleDisplays: true })
    if (state) sql(`UPDATE real_exam_session_shifts SET ${state} WHERE id='${s.id}';`)
    else {
      const ticketId = randomUUID()
      const candidateId = randomUUID()
      const studentId = randomUUID()
      sql(`INSERT INTO users SELECT (jsonb_populate_record(NULL::users,to_jsonb(u)||jsonb_build_object('id','${studentId}','email','d01-${studentId}@example.invalid','username','d01-${studentId}','student_code','D01${studentId.slice(0, 12)}','password_hash',NULL,'is_active',false))).* FROM users u WHERE u.id=(SELECT student_id FROM kiosk_e2e_ticket_template);`)
      sql(`INSERT INTO official_exam_candidates SELECT (jsonb_populate_record(NULL::official_exam_candidates,to_jsonb(c)||jsonb_build_object('id','${candidateId}','student_id','${studentId}'))).* FROM official_exam_candidates c JOIN kiosk_e2e_ticket_template t ON t.candidate_id=c.id;
        INSERT INTO student_exam_tickets SELECT (jsonb_populate_record(NULL::student_exam_tickets,to_jsonb(t)||jsonb_build_object('id','${ticketId}','exam_code','D01-${ticketId}','candidate_id','${candidateId}','student_id','${studentId}','shift_id','${s.id}','seat_number',1,'status','SCHEDULED','device_id',${name === 'bound device' ? "'d01-matrix-device'" : 'NULL'},'device_locked_at',NULL,'device_session_token_hash',NULL,'checked_in_at','-infinity','is_locked',false))).* FROM kiosk_e2e_ticket_template t;`)
      if (name === 'anti-cheat history') sql(`INSERT INTO exam_anti_cheat_logs(id,ticket_id,shift_id,student_id,event_type,severity,occurred_at,violation_count) SELECT '${randomUUID()}',id,shift_id,student_id,'MULTI_MONITOR','high',NOW(),1 FROM student_exam_tickets WHERE id='${ticketId}';`)
      if (name === 'attendance history') sql(`INSERT INTO audit_logs(id,action,entity_name,entity_id,new_values,created_at) VALUES('${randomUUID()}','PROCTOR_ATTENDANCE_UPDATED','student_exam_tickets','${ticketId}',to_jsonb('status=IN_PROGRESS'::text),NOW());`)
      if (name === 'submission history') sql(`INSERT INTO exam_question_submissions SELECT (jsonb_populate_record(NULL::exam_question_submissions,to_jsonb(q)||jsonb_build_object('id','${randomUUID()}','ticket_id','${ticketId}','parent_submission_id',NULL))).* FROM exam_question_submissions q LIMIT 1;`)
    }
    const before = dbPolicy(s.id), audits = auditCount(s.id)
    for (const [endpoint, payload] of [[`/official-exams/shifts/${s.id}`, { ...s.payload, allowMultipleDisplays: false }], [`/official-exams/shifts/${s.id}/kiosk-environment-policy`, { allowMultipleDisplays: false }]]) {
      const r = await api(endpoint, 'PUT', payload, token)
      assert.equal(r.status, 409, JSON.stringify(r.data))
      assert.equal(r.data.code, code)
      assert.equal(dbPolicy(s.id), before); assert.equal(auditCount(s.id), audits)
    }
  })
  for (const legacy of [false, true]) await check(`Concurrent publish against ${legacy ? 'legacy policy' : 'full shift'} update`, async () => {
    const s = await create({ allowMultipleDisplays: true })
    const marker = `d01-race-${s.id}`
    // Publish holds a real row lock. The competing API must re-check after waiting.
    const publisher = new Promise((resolve, reject) => execFile('docker', ['exec', 'oralexam-postgres', 'psql', '-U', 'oralexam', '-d', 'oralexam_kiosk_b01_e2e_20261212', '-v', 'ON_ERROR_STOP=1', '-Atc',
      `SET application_name='${marker}'; BEGIN; UPDATE real_exam_session_shifts SET is_exam_published=true,published_at=NOW() WHERE id='${s.id}'; SELECT pg_sleep(5); COMMIT;`], { windowsHide: true, timeout: 15000 }, error => error ? reject(error) : resolve()))
    let ready = false
    for (let attempt = 0; attempt < 20; attempt++) {
      ready = sql(`SELECT COUNT(*) FROM pg_stat_activity WHERE application_name='${marker}' AND wait_event='PgSleep';`) === '1'
      if (ready) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!ready) { await publisher; throw new Error('Publisher barrier not reached; concurrency result inconclusive') }
    const response = await api(`/official-exams/shifts/${s.id}${legacy ? '/kiosk-environment-policy' : ''}`, 'PUT', legacy ? { allowMultipleDisplays: false } : { ...s.payload, allowMultipleDisplays: false }, token)
    await publisher
    const state = JSON.parse(sql(`SELECT json_build_object('published',is_exam_published,'allowMultipleDisplays',allow_multiple_displays) FROM real_exam_session_shifts WHERE id='${s.id}';`))
    ;(report.races ??= []).push({ shiftId: s.id, route: legacy ? 'legacy' : 'full', status: response.status, state })
    assert.equal(state.published, true)
    assert.equal(state.allowMultipleDisplays, true, `Published shift policy must remain frozen; API status=${response.status}`)
    assert.equal(response.status, 409)
    assert.equal(response.data.code, 'SHIFT_EXAM_PUBLISHED')
  })
} catch (e) { report.checks.push({ name: 'setup', status: 'FAIL', detail: e.message }); process.exitCode = 1 }
finally { await writeFile(new URL('report.json', output), JSON.stringify(report, null, 2)); console.log(`Artifacts: ${output.pathname}`) }
