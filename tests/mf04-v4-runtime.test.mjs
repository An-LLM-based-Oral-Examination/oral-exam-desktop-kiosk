import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('private media download stays behind the Electron trust boundary', () => {
  const main = read('electron/main.ts')
  const preload = read('electron/preload.ts')
  assert.match(main, /download-media-from-r2/)
  assert.match(main, /isTrustedSender\(event\.sender\)/)
  assert.match(main, /redirect: 'error'/)
  assert.match(main, /MAX_R2_DOWNLOAD_BYTES/)
  assert.match(main, /isAllowedR2UploadHostname/)
  assert.match(preload, /downloadMediaFromR2/)
})

test('lobby pre-cache encrypts media and refreshes expired URLs', () => {
  const app = read('src/App.tsx')
  const cache = read('src/services/media-cache.ts')
  assert.match(app, /ensurePrivateMediaCached/)
  assert.match(app, /refreshMediaUrls/)
  assert.match(cache, /saveMediaCacheEntry/)
  assert.match(cache, /createCachedMediaObjectUrl/)
  assert.match(cache, /URL\.createObjectURL/)
})

test('writing and multi-item oral runtime follow V4.1 constraints', () => {
  const app = read('src/App.tsx')
  const screen = read('src/screens/ExamScreen.tsx')
  const security = read('electron/security.ts')
  assert.match(app, /questionItemId: activeQuestionItemId/)
  assert.match(app, /audioObjectKey: null, audioHashSha256: null/)
  assert.match(app, /consumeSlotAudioPlay/)
  assert.match(app, /completeSlot/)
  assert.match(screen, /isWriting && !allMainCompleted/)
  assert.match(screen, /event\.preventDefault\(\)/)
  assert.match(screen, /STIMULUS_MULTI_ORAL/)
  assert.match(screen, /Đã đồng bộ máy chủ/)
  assert.match(security, /isWritingSaveShortcut/)
  assert.doesNotMatch(security, /\['p', 's', 'u'\]/)
})

test('slot state machine keeps questions inside the active slot and selects the next slot after completion', () => {
  const app = read('src/App.tsx')
  assert.match(app, /q\.structureSlotId === ticket\.activeSlotId/)
  assert.match(app, /candidate\.structureSlotId === response\.activeSlotId/)
  assert.match(app, /Đã hoàn thành các câu hỏi trong Slot hiện tại/)
})

test('question item selection is refreshed when protected questions arrive after exam start', () => {
  const app = read('src/App.tsx')
  assert.match(app, /const activeQuestionItemIds = ticket\?\.questions\[questionIndex\]\?\.items/)
  assert.match(app, /\[activeQuestionItemIds, questionIndex, ticket\?\.id, ticket\?\.questions\]/)
  assert.match(app, /questionItemId: activeQuestionItemId/)
})

test('V4.1 E2E runner is mutation-gated and verifies slot and writing boundaries', () => {
  const runner = read('scripts/e2e-v41.mjs')
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.scripts['test:e2e:v41'], 'npm run build:electron && node ./scripts/e2e-v41.mjs')
  assert.match(runner, /KIOSK_E2E_ALLOW_MUTATION/)
  assert.match(runner, /Writing slot became visible before explicit slot completion/)
  assert.match(runner, /Control\+S/)
  assert.match(runner, /Ticket không có mediaPreCache\/R2 object/)
})
