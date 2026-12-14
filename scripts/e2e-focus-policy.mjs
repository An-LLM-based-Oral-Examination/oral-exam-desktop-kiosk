import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { assertRecoveryFixture, fixtureSql as sql, recoveryApiBase as base } from './local-recovery-fixture.mjs'
assertRecoveryFixture()
const output = new URL(`../../tmp/focus-policy-e2e-${Date.now()}/`, import.meta.url)
await mkdir(output, { recursive: true })
const report = { scope: 'real local API/PostgreSQL; isolated temporary test identities; shift publication injected in disposable clone', checks: [], shifts: [] }
const api = async (path, method='GET', body, token, device, session) => {
 const r = await fetch(base+path, { method, headers: { 'Content-Type':'application/json', ...(token ? {Authorization:`Bearer ${token}`} : {}), ...(device ? {'X-Device-Id':device,'X-Kiosk-Version':'desktop-kiosk-0.1.1'} : {}), ...(session ? {'X-Kiosk-Session-Token':session} : {}) }, body: body===undefined ? undefined : JSON.stringify(body) })
 const json=await r.json().catch(()=>null)
 return { status:r.status, data:json?.data ?? json }
}
const ok = name => { report.checks.push({name,status:'PASS'}); console.log('PASS '+name) }
const identities=[]
try {
 const login=await api('/auth/password-login','POST',{username:process.env.KIOSK_E2E_OFFICER_USERNAME,password:process.env.KIOSK_E2E_OFFICER_PASSWORD})
 assert.equal(login.status,200);const officer=login.data.accessToken
 const fixture=JSON.parse(sql(`SELECT row_to_json(s) FROM (SELECT session_id,proctor_user_id,examiner_user_id FROM kiosk_d01_shift_template LIMIT 1) s;`))
 const proctorLogin=await api('/auth/password-login','POST',{username:process.env.KIOSK_E2E_PROCTOR_USERNAME,password:process.env.KIOSK_E2E_PROCTOR_PASSWORD})
 assert.equal(proctorLogin.status,200);const proctor=proctorLogin.data.accessToken
 assert.equal(sql(`SELECT column_default FROM information_schema.columns WHERE table_name='real_exam_session_shifts' AND column_name='enable_focus_monitoring';`),'true')
 assert.equal(sql(`SELECT count(*) FROM "__EFMigrationsHistory" WHERE "MigrationId" LIKE '%AddShiftFocusMonitoring';`),'1')
 ok('Migration applied with true default on isolated PostgreSQL')
 for(const enabled of [false,true]) {
  const start=Date.now()+86400000*(enabled?4:3)
  const payload={sessionId:fixture.session_id,shiftName:`FOCUS E2E ${randomUUID()}`,roomLab:'FOCUS-E2E',startTime:new Date(start).toISOString(),endTime:new Date(start+3600000).toISOString(),proctorUserId:fixture.proctor_user_id,examinerUserId:fixture.examiner_user_id,maxSeats:24,checkInPhotoPolicy:'DISABLED',allowMultipleDisplays:true,enforceUniqueDevice:false,enableKeyboardLockdown:false,...(!enabled?{enableFocusMonitoring:false}:{})}
  const created=await api('/official-exams/shifts','POST',payload,officer);assert.equal(created.status,200,JSON.stringify(created.data))
  const shift=created.data.id;report.shifts.push(shift)
  assert.equal(created.data.enableFocusMonitoring,enabled)
  const policy=await api(`/official-exams/shifts/${shift}/kiosk-environment-policy`,'GET',undefined,officer)
  assert.equal(policy.data.enableFocusMonitoring,enabled)
  const refreshed=await api(`/official-exams/shifts/${shift}`,'PUT',{...payload,enableFocusMonitoring:!enabled},officer)
  assert.equal(refreshed.status,204,JSON.stringify(refreshed.data))
  assert.equal((await api(`/official-exams/shifts/${shift}/kiosk-environment-policy`,'GET',undefined,officer)).data.enableFocusMonitoring,!enabled)
  assert.equal((await api(`/official-exams/shifts/${shift}`,'PUT',{...payload,enableFocusMonitoring:enabled},officer)).status,204)
  ok(`Create/default/update/policy roundtrip focus=${enabled}`)
  const user=randomUUID(),candidate=randomUUID(),ticket=randomUUID(),username=`focus-${user}`
  identities.push({user,candidate,ticket})
  sql(`BEGIN;
   INSERT INTO users SELECT (jsonb_populate_record(NULL::users,to_jsonb(u)||jsonb_build_object('id','${user}','username','${username}','email','${username}@example.invalid','student_code','F${user.slice(0,8)}'))).* FROM users u WHERE username='hoalvse170001';
   INSERT INTO official_exam_candidates SELECT (jsonb_populate_record(NULL::official_exam_candidates,to_jsonb(c)||jsonb_build_object('id','${candidate}','student_id','${user}'))).* FROM official_exam_candidates c JOIN kiosk_e2e_ticket_template t ON t.candidate_id=c.id;
   INSERT INTO student_exam_tickets SELECT (jsonb_populate_record(NULL::student_exam_tickets,to_jsonb(t)||jsonb_build_object('id','${ticket}','shift_id','${shift}','candidate_id','${candidate}','student_id','${user}','exam_code','FOCUS-${ticket}','status','SCHEDULED','device_id',NULL,'device_locked_at',NULL,'device_session_token_hash',NULL,'checked_in_at','-infinity','exam_started_at',NULL,'exam_deadline_utc',NULL,'submitted_at',NULL,'is_locked',false))).* FROM kiosk_e2e_ticket_template t;
   UPDATE real_exam_session_shifts SET status='in_progress',start_time=NOW()-INTERVAL '5 minutes',end_time=NOW()+INTERVAL '1 day',is_exam_published=true,published_at=NOW() WHERE id='${shift}'; COMMIT;`)
  const studentLogin=await api('/auth/password-login','POST',{username,password:process.env.KIOSK_E2E_PASSWORD});assert.equal(studentLogin.status,200)
  const token=studentLogin.data.accessToken,device=`focus-e2e-${user}`
  const checkin=await api(`/official-exams/tickets/${ticket}/check-in`,'POST',{deviceId:device,kioskVersion:'desktop-kiosk-0.1.1'},token,device)
  assert.equal(checkin.status,200,JSON.stringify(checkin.data));const session=checkin.data.activeSessionToken
  assert.ok(session)
  assert.equal((await api(`/proctor/tickets/${ticket}/attendance`,'PUT',{isPresent:true},proctor)).status,200)
  const started=await api(`/official-exams/tickets/${ticket}/start`,'POST',undefined,token,device,session)
  assert.equal(started.status,200,JSON.stringify(started.data))
  const hb=await api(`/official-exams/tickets/${ticket}/heartbeat`,'POST',{isFullscreen:false,displayCount:2},token,device,session)
  assert.equal(hb.status,200,JSON.stringify(hb.data));assert.equal(hb.data.enableFocusMonitoring,enabled)
  if(!enabled)assert.doesNotMatch(hb.data.notice??'',/FULLSCREEN_EXIT|MULTI_MONITOR/)
  ok(`Check-in/attendance/start/heartbeat carries focus=${enabled}`)
  for(let i=0;i<3;i++) {
   const log=await api('/official-exams/anti-cheat/log','POST',{ticketId:ticket,shiftId:shift,studentId:user,eventType:'WINDOW_BLUR',severity:'high',clientEventId:randomUUID(),details:'Focus policy E2E'},token,device,session)
   assert.equal(log.status,200,JSON.stringify(log.data));assert.equal(log.data.ignoredByPolicy,!enabled)
  }
  assert.equal(sql(`SELECT count(*) FROM exam_anti_cheat_logs WHERE ticket_id='${ticket}';`),enabled?'3':'0')
  assert.equal(sql(`SELECT status FROM student_exam_tickets WHERE id='${ticket}';`),enabled?'LOCKED':'IN_PROGRESS')
  ok(`Repeated blur focus=${enabled}: ${enabled?'strict locks':'no log/count/lock'}`)
  const forbidden=await api(`/official-exams/shifts/${shift}`,'PUT',{...payload,enableFocusMonitoring:!enabled},officer)
  assert.equal(forbidden.status,409)
  assert.equal(sql(`SELECT enable_focus_monitoring FROM real_exam_session_shifts WHERE id='${shift}';`),enabled?'t':'f')
  ok(`Used/published shift cannot change focus=${enabled}`)
 }
} catch(e) {report.checks.push({name:'Focus API acceptance',status:'FAIL',detail:e.message});console.error(e);process.exitCode=1}
finally {
 // Only resources created by this runner are removed; manual DEMO/STRICT are preserved.
 for(const {user,candidate,ticket} of identities)sql(`DELETE FROM grading_jobs WHERE submission_id IN (SELECT id FROM exam_question_submissions WHERE ticket_id='${ticket}'); DELETE FROM student_exam_tickets WHERE id='${ticket}'; DELETE FROM official_exam_candidates WHERE id='${candidate}'; DELETE FROM users WHERE id='${user}';`)
 for(const shift of report.shifts)sql(`DELETE FROM real_exam_session_shifts WHERE id='${shift}';`)
 await writeFile(new URL('report.json',output),JSON.stringify(report,null,2));console.log(`Artifacts: ${output.pathname}`)
}
