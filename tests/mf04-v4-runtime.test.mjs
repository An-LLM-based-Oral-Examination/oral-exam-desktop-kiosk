import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('private media download stays behind the Electron trust boundary', () => {
  const main = read('electron/main.ts')
  const preload = read('electron/preload.ts')
  assert.match(main, /download-media-from-r2/)
  assert.match(main, /isTrustedSender\(event\.sender,\s*event\.senderFrame\)/)
  assert.match(main, /redirect: 'error'/)
  assert.match(main, /MAX_R2_DOWNLOAD_BYTES/)
  assert.match(main, /isAllowedR2UploadHostname/)
  assert.match(preload, /downloadMediaFromR2/)
})

test('private audio pre-cache waits for Start and refreshes expired URLs', () => {
  const app = read('src/App.tsx')
  const cache = read('src/services/media-cache.ts')
  const cacheEffect = app.slice(app.indexOf("if ((screen !== 'exam' && screen !== 'lobby')"), app.indexOf('void run().catch((cacheError)'))
  assert.match(cacheEffect, /!ticket\?\.examStartedAt[\s\S]*?return[\s\S]*?refreshMediaUrls/)
  assert.match(cacheEffect, /ticket\.resumeState !== 'ACTIVE'/)
  assert.match(cacheEffect, /ensurePrivateMediaCached/)
  assert.match(app, /refreshMediaUrls/)
  assert.match(cache, /saveMediaCacheEntry/)
  assert.match(cache, /createCachedMediaObjectUrl/)
  assert.match(cache, /URL\.createObjectURL/)
})

test('writing and multi-item oral runtime follow V4.1 constraints', () => {
  const app = read('src/App.tsx')
  const screen = read('src/screens/ExamScreen.tsx')
  const writingPanel = read('src/components/WritingAnswerPanel.tsx')
  const security = read('electron/security.ts')
  assert.match(writingPanel, /rows=\{5\}/)
  assert.match(writingPanel, /spellCheck=\{false\}/)
  assert.match(writingPanel, /autoCorrect="off"/)
  assert.match(writingPanel, /autoCapitalize="none"/)
  assert.match(writingPanel, /autoComplete="off"/)
  assert.doesNotMatch(screen, /Rà soát trước khi niêm phong/)
  assert.doesNotMatch(screen, /<h3>Hiệu đính bản trả lời<\/h3>/)
  assert.match(app, /questionItemId: activeQuestionItemId/)
  assert.match(app, /audioObjectKey: null, audioHashSha256: null/)
  assert.match(app, /consumeSlotAudioPlay/)
  assert.match(app, /completeSlot/)
  assert.match(screen, /!isWriting\s*&&\s*\(!allMainCompleted \|\| recording\)/)
  assert.match(screen, /event\.preventDefault\(\)/)
  assert.match(screen, /STIMULUS_MULTI_ORAL/)
  assert.match(screen, /const allQuestionItemsCompleted = Boolean/)
  assert.match(screen, /const currentQuestionCompleted = !activeFollowUp/)
  assert.match(screen, /showWritingSubmitConfirm/)
  assert.match(writingPanel, /'Đã nộp bài viết'/)
  assert.match(writingPanel, /const locked = transitioning \|\| finalizing \|\| submitted \|\| sealed \|\| recovering \|\| recoveryFailed/)
  assert.match(writingPanel, /<textarea[^>]*disabled=\{locked\}/)
  assert.match(screen, /reviewTake \? \(/)
  assert.match(screen, /\(busy && !answerInteractionCompleted\)/)
  assert.match(app, /completedMainIdsRef\.current\.includes\(activeQuestion\.questionId\)/)
  assert.match(app, /pendingTranscriptAudioRef\.current = null/)
  assert.match(app, /setTranscriptReviewPending\(false\)/)
  assert.doesNotMatch(screen, /Đang đồng bộ|Đã đồng bộ máy chủ/)
  assert.match(security, /isWritingSaveShortcut/)
  assert.doesNotMatch(security, /\['p', 's', 'u'\]/)
})

test('A04 composes reusable media, multi-item, voice, and writing renderers', () => {
  const screen = read('src/screens/ExamScreen.tsx')
  const stimulus = read('src/components/QuestionStimulusPanel.tsx')
  const writing = read('src/components/WritingAnswerPanel.tsx')
  const voice = read('src/components/VoiceAnswerPanel.tsx')
  const styles = read('src/styles/app.css')

  assert.match(screen, /<QuestionMediaPanel/)
  assert.match(screen, /<QuestionStimulusPanel/)
  assert.match(screen, /<WritingAnswerPanel/)
  assert.match(screen, /<VoiceAnswerPanel/)
  assert.match(screen, /candidate\.keepStimulusVisible/)
  assert.match(screen, /candidate\.structureSlotId === question\.structureSlotId/)
  assert.match(screen, /listening && question\.allowNotepad/)
  assert.match(screen, /Ghi chú cá nhân/)
  assert.match(stimulus, /audioObjectKey/)
  assert.match(stimulus, /sortedItems\.map/)
  assert.match(writing, /rows=\{5\}/)
  assert.match(styles, /\.v41-writing-panel textarea[^}]*resize:\s*vertical/s)
  assert.match(voice, /onToggleRecording/)
})

test('slot state machine keeps questions inside the active slot and selects the next slot after completion', () => {
  const app = read('src/App.tsx')
  const screen = read('src/screens/ExamScreen.tsx')
  assert.match(app, /q\.structureSlotId === ticket\.activeSlotId/)
  assert.match(app, /firstQuestionIndexForActiveScope\(updatedTicket, completedMainIdsRef\.current\)/)
  assert.match(app, /Câu trả lời đã được lưu\. Bạn có thể sang Bài tiếp theo\./)
  assert.match(screen, /Sang Bài kế tiếp/)
  assert.match(screen, /Đã hoàn thành Bài/)
  assert.doesNotMatch(screen, /Hoàn thành nhóm câu|Đã hoàn thành nhóm câu/)
})

test('student processing messages explain the wait without exposing internal providers', () => {
  const app = read('src/App.tsx')
  const voice = read('src/components/VoiceAnswerPanel.tsx')
  const screen = read('src/screens/ExamScreen.tsx')

  assert.match(voice, /Đang xử lý câu trả lời/)
  assert.match(voice, /Đang chuẩn bị câu hỏi phụ\. Câu trả lời của bạn đã được ghi nhận\./)
  assert.match(app, /Câu hỏi phụ .* đã sẵn sàng\./)
  assert.match(app, /Dịch vụ câu hỏi phụ đang tạm thời gián đoạn\./)
  assert.match(app, /Câu hỏi phụ chưa sẵn sàng\./)
  assert.doesNotMatch(voice, /STT|Whisper|Gemini|Cloudflare|upload/i)
  assert.doesNotMatch(screen, /Transcript câu trả lời|Hoàn thành nhóm câu/)
})

test('A05 caps follow-up processing by available time and releases the student safely', () => {
  const app = read('src/App.tsx')

  assert.match(app, /getFollowUpWaitBudgetMs/)
  assert.match(app, /getFollowUpWaitBudgetMs\(ticket, serverNow/)
  assert.match(app, /while \(followUpResponse\.isProcessing && Date\.now\(\) < followUpWaitDeadlineMs\)/)
  assert.match(app, /followUpAbortController\.abort\(\)/)
  assert.match(app, /Câu hỏi phụ chưa sẵn sàng/)
  assert.match(app, /Bạn có thể sang Bài tiếp theo/)
  assert.doesNotMatch(app, /Câu hỏi phụ chưa sẵn sàng\. Câu trả lời đã được lưu/)
})

test('slot timeout seals local audio, flushes with bounded grace timeout before completeSlot, and never hangs', () => {
  const app = read('src/App.tsx')
  assert.match(app, /async function sealActiveVoiceDraftForSlotTimeout/)
  assert.match(app, /reason === 'SLOT_TIMEOUT'[\s\S]*sealActiveVoiceDraftForSlotTimeout\(currentTicket\)/)
  assert.match(app, /stage: existingDraft\?\.metadata\.stage \?\? 'UPLOAD_AUTHORIZED'/)
  assert.match(app, /recordingLeaseToken: existingDraft\?\.metadata\.recordingLeaseToken/)
  assert.match(app, /const flushPromise = flushPendingTurnDrafts\(currentTicket, false\)\.catch\(\(\) => undefined\)/)
  assert.match(app, /await Promise\.race\(\[\s*flushPromise,/)
  assert.match(app, /apiClient\.completeSlot\(currentTicket\.id, activeSlot\.slotId/)
  assert.ok(
    app.indexOf('const flushPromise = flushPendingTurnDrafts(currentTicket, false)') <
      app.indexOf('apiClient.completeSlot(currentTicket.id, activeSlot.slotId'),
    'SLOT_TIMEOUT must await bounded flush before calling completeSlot',
  )
  assert.match(app, /ticketRef\.current\?\.id === ticket\.id &&\s+ticketRef\.current\.activeSectionId === ticket\.activeSectionId &&\s+\(ticketRef\.current\.activeSlotId \?\? null\) === answerScopeSlotId/)
  assert.match(app, /if \(!answerScopeIsCurrent\(\)\) \{/)
  assert.doesNotMatch(
    app,
    /if \(recordingRef\.current \|\| pendingTranscriptAudioRef\.current\) await completeQuestion\(true\)/,
  )
})

test('late work from the previous slot cannot overwrite the active slot UI', () => {
  const source = read('src/App.tsx')
  assert.match(source, /const answerScopeIsCurrent = \(\) =>/)
  assert.match(source, /if \(answerScopeIsCurrent\(\)\) setTranscribing\(true\)/)
  assert.match(source, /if \(answerScopeIsCurrent\(\)\) setTranscribing\(false\)/)
  assert.match(source, /answerScopeIsCurrent\(\) &&[\s\S]*answerResult\.canRequestFollowUp/)
  assert.match(source, /if \(answerScopeIsCurrent\(\)\) \{[\s\S]*pendingTranscriptAudioRef\.current = null[\s\S]*setTranscriptReviewPending\(false\)/)
})

test('a locked slot retains its encrypted local answer for recovery', () => {
  const source = read('src/services/turn-sync.ts')
  const lockedSlotBranch = source.match(/if \(isSlotLockedError\(turnError\)\) \{([\s\S]*?)\n\s*\}/)?.[1] ?? ''
  assert.match(lockedSlotBranch, /onSectionLocked/)
  assert.doesNotMatch(lockedSlotBranch, /deleteTurnDraft/)
})

test('final submission fails closed while any encrypted audio or writing draft lacks a server receipt', () => {
  const appSource = read('src/App.tsx')
  const offlineDraftSource = read('src/services/offline-draft.ts')

  assert.match(appSource, /loadTicketWritingDrafts/)
  assert.match(appSource, /remainingTurnDrafts\.length > 0 \|\| remainingWritingDrafts\.length > 0/)
  assert.match(appSource, /Bài làm vẫn còn dữ liệu đã lưu an toàn trên máy nhưng máy chủ chưa xác nhận/)
  assert.match(offlineDraftSource, /export async function loadTicketWritingDrafts/)
  assert.match(offlineDraftSource, /Không thể đọc lại bản lưu bài viết trên máy/)
  assert.match(appSource, /Máy chủ đã xác nhận nộp bài thành công\. Bạn có thể kết thúc phiên thi\./)
})

test('writing timeout-after-commit recovery advances multi-item progress without completing the whole question early', () => {
  const appSource = read('src/App.tsx')
  const recoveryBranch = appSource.slice(
    appSource.indexOf('if (isSubmissionAlreadyExistsError(writingError))'),
    appSource.indexOf("setError(errorMessage(writingError))"),
  )

  assert.match(recoveryBranch, /recoveredSubmittedItemIds/)
  assert.match(recoveryBranch, /nextUnsubmittedItem/)
  assert.match(recoveryBranch, /setActiveQuestionItemId\(nextUnsubmittedItem\.id\)/)
})

test('sealed audio replays with the backend recording lease until a receipt is returned', () => {
  const source = read('src/services/turn-sync.ts')
  const app = read('src/App.tsx')
  const types = read('src/types/official-exam.types.ts')
  assert.match(types, /recordingLeaseToken\?: string \| null/)
  assert.match(source, /recordingLeaseToken = uploadAuthorization\.recordingLeaseToken/)
  assert.match(source, /recordingLeaseToken,/)
  assert.match(app, /createQuestionAudioUploadAuthorization[\s\S]*saveTurnDraft/)
})

test('development can delay STT and turn sync independently for manual race testing', () => {
  const api = read('src/services/api.ts')
  const turnSync = read('src/services/turn-sync.ts')
  const delay = read('src/utils/development-delay.ts')
  const viteConfig = read('vite.config.ts')
  assert.match(api, /__KIOSK_STT_DELAY_MS__/)
  assert.match(turnSync, /__KIOSK_TURN_SYNC_DELAY_MS__/)
  assert.match(viteConfig, /VITE_KIOSK_STT_DELAY_MS/)
  assert.match(viteConfig, /VITE_KIOSK_TURN_SYNC_DELAY_MS/)
  assert.match(delay, /isDevelopment !== true/)
  assert.match(delay, /Math\.min\(delayMs, 120_000\)/)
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
  assert.match(runner, /Xác nhận nộp bài viết/)
  assert.match(runner, /Nút bài viết vẫn còn bật/)
  assert.match(runner, /Ticket không có mediaPreCache\/R2 object/)
})
