import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8')

test('DK-FIX-01: pre-check scans locally without reporting session-bound anti-cheat events', () => {
  const appSource = read('src/App.tsx')
  const monitorSource = read('src/hooks/useAntiCheatMonitor.ts')

  assert.match(appSource, /active:\s*screen === 'pre-check' \|\| screen === 'lobby' \|\| screen === 'exam'/)
  assert.match(appSource, /reportSecurityEvents:\s*screen === 'lobby' \|\| screen === 'exam'/)
  assert.match(monitorSource, /if \(reportSecurityEvents\) \{\s*void callbacksRef\.current\.onSecurityEvent/s)
  assert.match(monitorSource, /callbacksRef\.current\.onSecuritySnapshot\?\.\(snapshot \?\? null\)/)
})

test('DK-FIX-02: health check crosses a narrow trusted IPC and Renderer no longer fetches /health', () => {
  const appSource = read('src/App.tsx')
  const mainSource = read('electron/main.ts')
  const preloadSource = read('electron/preload.ts')

  assert.match(appSource, /window\.kioskApi\?\.checkApiHealth/)
  assert.doesNotMatch(appSource, /fetch\(healthUrl/)
  assert.match(mainSource, /ipcMain\.handle\('check-api-health'/)
  assert.match(mainSource, /new URL\('\/health', getApiBaseUrl\(\)\)/)
  assert.match(mainSource, /method:\s*'HEAD'/)
  assert.match(mainSource, /AbortSignal\.timeout\(3_000\)/)
  assert.match(preloadSource, /checkApiHealth:[\s\S]*ipcRenderer\.invoke\('check-api-health'\)/)
})

test('DK-FIX-03: reusable follow-up E2E requires disposable mutation opt-in and verifies every turn', () => {
  const source = read('scripts/e2e-followup.mjs')

  assert.match(source, /KIOSK_E2E_ALLOW_MUTATION/)
  assert.match(source, /KIOSK_E2E_TRANSCRIPTS_JSON/)
  assert.match(source, /page\.route\('\*\*\/speech\/stt'/)
  assert.match(source, /followUpCount < minFollowUps/)
  assert.match(source, /followUpIndex/)
  assert.match(source, /hashLength === 64/)
  assert.match(source, /Đã nhận câu hỏi phụ/)
  assert.match(source, /Bài làm đã được lưu an toàn/)
  assert.match(source, /report\.httpErrors\.length > 0/)
  assert.match(source, /await response\.text\(\)/)
  assert.match(source, /errorCode/)
  assert.match(source, /detail/)
})

test('DK-FIX-04: audio capture fails closed when WebM recording is unsupported', () => {
  const appSource = read('src/App.tsx')
  const preCheckSource = read('src/screens/PreCheckScreen.tsx')
  const audioFormatSource = read('src/utils/audio-format.ts')

  assert.match(audioFormatSource, /REQUIRED_RECORDING_MIME_TYPE = 'audio\/webm'/)
  assert.match(audioFormatSource, /typeof mediaRecorder\.isTypeSupported === 'function'/)
  assert.match(appSource, /if \(!supportsRequiredRecordingFormat\(\)\)/)
  assert.match(appSource, /new MediaRecorder\(stream, \{ mimeType: REQUIRED_RECORDING_MIME_TYPE \}\)/)
  assert.doesNotMatch(appSource, /new MediaRecorder\(stream\)/)
  assert.match(preCheckSource, /!recordingFormatSupported/)
  assert.match(preCheckSource, /không hỗ trợ ghi âm WebM bắt buộc/)
})
