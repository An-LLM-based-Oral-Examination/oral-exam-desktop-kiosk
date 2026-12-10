import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { toStudentMessage } from '../node_modules/.tmp/test-dist/utils/student-message.js'

test('UX-05 maps technical failures to short student actions without hiding ordinary validation', () => {
  assert.equal(
    toStudentMessage('Mã SHA-256 không khớp với nội dung audio trên kho lưu trữ.'),
    'Chưa thể lưu câu trả lời. Bài làm vẫn được giữ trên máy; hãy giữ nguyên màn hình và báo Giám thị.',
  )
  assert.equal(
    toStudentMessage('Không tìm thấy file audio đã tải lên.'),
    'Chưa thể lưu câu trả lời. Bài làm vẫn được giữ trên máy; hãy giữ nguyên màn hình và báo Giám thị.',
  )
  assert.equal(
    toStudentMessage('Không tải được audio lên kho lưu trữ. (HTTP 412)'),
    'Chưa thể lưu câu trả lời. Bài làm vẫn được giữ trên máy; hãy giữ nguyên màn hình và báo Giám thị.',
  )
  assert.equal(
    toStudentMessage('Failed to fetch API'),
    'Mất kết nối. Hãy giữ nguyên màn hình; hệ thống sẽ tự thử lại.',
  )
  assert.equal(
    toStudentMessage('KIOSK_UPGRADE_REQUIRED (426)'),
    'Ứng dụng cần được cập nhật. Hãy báo Giám thị.',
  )
  assert.equal(toStudentMessage('Vui lòng nhập tên đăng nhập và mật khẩu.'), 'Vui lòng nhập tên đăng nhập và mật khẩu.')
  assert.equal(toStudentMessage('Ca thi không còn mở điểm danh. (SHIFT_NOT_OPEN)'), 'Ca thi không còn mở điểm danh.')
  assert.equal(
    toStudentMessage('Vui lòng xác nhận (confirmUnanswered = true) để chuyển vị trí.'),
    'Hãy xác nhận để hoàn thành phần hiện tại.',
  )
  assert.equal(toStudentMessage('SUBMISSION_ALREADY_EXISTS'), 'Câu trả lời đã được lưu.')
  assert.equal(toStudentMessage('Audio của bài thi đã được niêm phong.'), 'Câu trả lời đã được lưu.')
  assert.equal(
    toStudentMessage('Câu hỏi bài viết (TEXT_WRITING / TEXT_RUBRIC) không sử dụng ghi âm audio.'),
    'Chưa thể lưu bài viết. Hãy thử lại.',
  )

  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(appSource, /toStudentMessage\(securityWarning\)/)
  assert.match(appSource, /toStudentMessage\(blockDetail\)/)
  assert.match(appSource, /const activeStudentBanner = studentError/)
  assert.doesNotMatch(appSource, /setNotice\('Đang tải audio lên kho lưu trữ và niêm phong SHA-256/)
})

test('UX-05 hides unknown internal failures behind a safe student action', () => {
  const message = toStudentMessage('Internal Server Exception: dependency circuit failed with HTTP 503')
  assert.equal(
    message,
    'Hệ thống đang gặp sự cố. Bài làm vẫn được giữ an toàn; hãy thử lại hoặc báo Giám thị.',
  )
  assert.doesNotMatch(message, /exception|dependency|circuit|503/i)
})

test('UX-05 hides speech provider and circuit-breaker details while preserving a recovery action', () => {
  const message = toStudentMessage(
    'BAD_GATEWAY: Lỗi khi bóc băng âm thanh: GeminiMultimodalStt circuit is open; CloudflareWhisper returned HTTP 429.',
  )
  assert.equal(
    message,
    'Chưa thể xử lý giọng nói. Câu trả lời vẫn được giữ trên máy; hãy thử lại hoặc báo Giám thị.',
  )
  assert.doesNotMatch(message, /Gemini|Cloudflare|429|circuit/i)
})
