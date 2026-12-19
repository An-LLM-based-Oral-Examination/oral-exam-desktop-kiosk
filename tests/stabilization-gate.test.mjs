import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApiProblemError } from '../node_modules/.tmp/test-dist/services/api.js'
import { describeCheckInPhotoFailure } from '../node_modules/.tmp/test-dist/utils/check-in-photo-error.js'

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
  assert.match(appSource, /API_HEALTH_RETRY_INTERVAL_MS = 5_000/)
  assert.match(appSource, /window\.setInterval\(\(\) => void refreshApiHealth\(\), API_HEALTH_RETRY_INTERVAL_MS\)/)
  assert.match(appSource, /window\.clearInterval\(intervalId\)/)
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
  const recorderSource = read('src/services/evidence-audio-recorder.ts')

  assert.match(audioFormatSource, /REQUIRED_RECORDING_MIME_TYPE = 'audio\/webm'/)
  assert.match(audioFormatSource, /typeof mediaRecorder\.isTypeSupported === 'function'/)
  assert.match(appSource, /if \(!supportsRequiredRecordingFormat\(\)\)/)
  assert.match(appSource, /mimeType: REQUIRED_RECORDING_MIME_TYPE/)
  assert.match(recorderSource, /new MediaRecorder\(source, \{ mimeType \}\)/)
  assert.doesNotMatch(appSource, /new MediaRecorder\(stream\)/)
  assert.match(preCheckSource, /!recordingFormatSupported/)
  assert.match(preCheckSource, /Không thể ghi âm\. Hãy báo Giám thị/)
})

test('DK-08: microphone pre-check waits for two seconds of sound and explains it', () => {
  const appSource = read('src/App.tsx')
  const preCheckSource = read('src/screens/PreCheckScreen.tsx')
  const styles = read('src/styles/app.css')

  assert.match(appSource, /MIC_TEST_TIMEOUT_SECONDS = 5/)
  assert.match(appSource, /hasEnoughMicrophoneSignal\(decibel, performance\.now\(\)\)/)
  assert.match(preCheckSource, /nhận diện giọng nói khoảng 2 giây/)
  assert.match(appSource, /finishMicrophoneTest\(true\)/)
  assert.doesNotMatch(appSource, /passingRatio >= 0\.6/)
  assert.match(preCheckSource, /MIC_LEVEL_BAR_COUNT = 16/)
  assert.match(preCheckSource, /Micro đã sẵn sàng/)
  assert.match(preCheckSource, /Đang kiểm tra tín hiệu/)
  assert.doesNotMatch(preCheckSource, /Bấm kiểm tra|Hãy nói thử/)
  assert.match(preCheckSource, /photo-confirm-preview" src=\{previewUrl\}/)
  assert.match(styles, /\.mic-check-status\.is-ready/)
  assert.match(styles, /\.mic-level-bars/)
})

test('voice-only questions warn students before recording that the answer can be recorded once', () => {
  const voicePanelSource = read('src/components/VoiceAnswerPanel.tsx')

  assert.match(voicePanelSource, /!allowsTranscriptEdit/)
  assert.match(voicePanelSource, /Câu hỏi chỉ ghi âm một lần/)
  assert.match(voicePanelSource, /không thể ghi lại hoặc sửa nội dung nhận diện/)
})

test('DK-12: check-in photo keeps camera, upload, and direct-verification states separate', () => {
  const preCheckSource = read('src/screens/PreCheckScreen.tsx')

  assert.match(preCheckSource, /const \[cameraError, setCameraError\] = useState\(''\)/)
  assert.match(preCheckSource, /const \[photoUploadError, setPhotoUploadError\] = useState\(''\)/)
  assert.match(preCheckSource, /setPhotoUploadError\(describeCheckInPhotoFailure\(error\)\)/)
  assert.doesNotMatch(
    preCheckSource,
    /catch \(error\) \{\s*setCameraError\(error instanceof Error \? error\.message : 'Không thể lưu ảnh/,
  )
  assert.match(preCheckSource, /clearLocalPreview\(\)\s*setPhotoAccepted\(false\)/)
  assert.doesNotMatch(preCheckSource, /cameraBypassed|Tiếp tục không có camera/)
  assert.match(preCheckSource, /directVerificationPending/)
  assert.match(preCheckSource, /directVerificationConfirmed/)
  assert.match(preCheckSource, /checkInPhotoPolicy === 'REQUIRED_WITH_PROCTOR_FALLBACK'/)
  assert.match(preCheckSource, /Yêu cầu Giám thị đối chiếu/)
  assert.match(preCheckSource, /!photoAccepted && !directVerificationConfirmed/)
  assert.match(preCheckSource, /!directVerificationConfirmed && capturedPhoto && !photoAccepted/)
})

test('A02: direct check-in verification is server-authoritative and English STT is opt-in per question', () => {
  const apiSource = read('src/services/api.ts')
  const appSource = read('src/App.tsx')

  assert.match(apiSource, /direct-check-in-verification\/request/)
  assert.match(apiSource, /normalizeDirectVerificationStatus/)
  assert.match(apiSource, /englishStt: question\.englishStt === true/)
  assert.match(appSource, /directCheckInVerificationStatus === 'CONFIRMED'/)
  assert.match(appSource, /window\.setInterval\(\(\) => void refreshVerification\(\), 3_000\)/)
  assert.match(appSource, /const effectiveHint = question\.englishStt \? 'lang:en' : hint/)
  assert.match(appSource, /apiClient\.transcribe\(audio, effectiveHint, ''\)/)
})

test('DK-12: check-in photo failures surface the real machine code and HTTP status', () => {
  const preCheckSource = read('src/screens/PreCheckScreen.tsx')

  // Regression: the JSX used to hardcode a single sentence and silently drop photoUploadError.
  assert.match(preCheckSource, /<span className="camera-error-detail">\{localize\(photoUploadError\)\}<\/span>/)
  assert.match(preCheckSource, /<span className="camera-error-detail">\{localize\(cameraError\)\}<\/span>/)

  assert.equal(
    describeCheckInPhotoFailure(
      new ApiProblemError({ errorCode: 'STORAGE_UNAVAILABLE', detail: 'Dịch vụ lưu trữ R2 tạm thời không khả dụng.' }, 503),
    ),
    'STORAGE_UNAVAILABLE · HTTP 503 · Dịch vụ lưu trữ R2 tạm thời không khả dụng.',
  )
  assert.equal(
    describeCheckInPhotoFailure(new ApiProblemError({ detail: 'Ticket đã khóa.' }, 409)),
    'HTTP 409 · Ticket đã khóa.',
  )
  assert.equal(describeCheckInPhotoFailure(new Error('Camera chưa sẵn sàng.')), 'Camera chưa sẵn sàng.')
  assert.equal(describeCheckInPhotoFailure('boom'), 'Không nhận được phản hồi chi tiết từ máy chủ.')
})
