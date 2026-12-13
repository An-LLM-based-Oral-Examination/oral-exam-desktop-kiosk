import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')

test('start exam reconciles authoritative state and classifies blocking failures', () => {
  const source = read('src/App.tsx')
  const start = source.slice(source.indexOf('async function startExam'), source.indexOf('function handleToggleRecording'))
  assert.match(start, /applyServerTime\(refreshedTicket\.serverTimeUtc\)/)
  assert.match(start, /ticketRef\.current = startedTicket/)
  assert.match(start, /classifyByodConflict\(startError\)/)
  assert.match(start, /isTicketLockedError\(startError\)/)
  assert.match(start, /isKioskUpgradeRequiredError\(startError\)/)
  assert.match(start, /Đã bắt đầu bài thi[\s\S]*Kết nối đang được khôi phục/)
})

test('camera fallback reports request failure and confirmed photo state follows server props', () => {
  const source = read('src/screens/PreCheckScreen.tsx')
  const request = source.slice(
    source.indexOf('async function requestDirectVerification'),
    source.indexOf('const clampedDb'),
  )
  assert.match(request, /catch \(error\)[\s\S]*setDirectVerificationError\(describeCheckInPhotoFailure\(error\)\)/)
  assert.match(source, /Chưa thể gửi yêu cầu đối chiếu trực tiếp\. Hãy thử lại hoặc báo Giám thị\./)
  assert.match(source, /setPhotoAccepted\(Boolean\(hasCheckInPhoto\) \|\| !cameraCheckEnabled\)/)
  assert.doesNotMatch(source, /onGetCheckInPhotoUrl/)
})

test('test runner rebuilds the Electron main bundle before contract tests', () => {
  const source = read('scripts/run-tests.mjs')
  assert.match(source, /viteEntry/)
  assert.match(source, /\[viteEntry, 'build', '--config', 'vite\.electron\.config\.ts'\]/)
  assert.ok(source.indexOf('const buildElectron') < source.indexOf('const testRun'))
})
