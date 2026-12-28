const NETWORK_PATTERN = /failed to fetch|network|mất kết nối|timeout|timed out|econn|api.*(?:offline|unavailable)/i
const VERSION_PATTERN = /426|kiosk_upgrade_required|minimum.*version|phiên bản.*(?:không hỗ trợ|quá cũ)/i
const SESSION_PATTERN = /401|token|session revoked|phiên.*(?:hết hạn|bị thu hồi)/i
const ENVIRONMENT_PATTERN = /windowsagent|windows agent|máy ảo|remote control|multi.?monitor|disallowed process/i
const UNANSWERED_CONFIRM_PATTERN = /confirmUnanswered|câu hỏi(?: con)? chưa trả lời|UNANSWERED_QUESTIONS/i
const ALREADY_SAVED_PATTERN = /SUBMISSION_ALREADY_EXISTS|bài thi đã được nộp trước đó|AUDIO_ALREADY_SEALED|audio của bài thi đã được niêm phong/i
const WRITING_AUDIO_PATTERN = /TEXT_WRITING|TEXT_RUBRIC.*(?:ghi âm|audio)|câu hỏi bài viết.*(?:ghi âm|audio)/i
const AUDIO_STORAGE_VERIFICATION_PATTERN = /sha-?256|audiohash|file audio|object key|kho lưu trữ|r2/i
const STORAGE_PATTERN = /upload|tải audio/i
const SPEECH_TO_TEXT_PATTERN = /BAD_GATEWAY|bóc băng|speech.?to.?text|(?:GeminiMultimodalStt|GeminiStt|CloudflareWhisper)|(?:Whisper|STT).*(?:429|circuit)/i
const INTERNAL_FAILURE_PATTERN = /(?:HTTP\s*)?5\d\d|exception|stack trace|dependency|circuit|gateway|service unavailable|internal server/i
const TECHNICAL_CODE_PATTERN = /\s*\([A-Z][A-Z0-9_]{2,}\)\.?/g

export function toStudentMessage(message: string): string {
  const normalized = message.trim()
  if (!normalized) return ''
  if (/audio receipt|audio draft integrity|empty recording|recording unavailable|recording confirmation required|draft changed during|pending review|invalid (draft|recording) scope/i.test(normalized)) {
    return 'Chưa thể xác nhận bản ghi. Vui lòng báo Giám thị để được hỗ trợ.'
  }
  if (/UNRESOLVED_EXAM_INCIDENT/i.test(normalized)) return 'Sự cố đang chờ xử lý. Hãy báo Giám thị và đợi xác nhận nộp bài.'
  if (/PENDING_ANSWER_SYNC/i.test(normalized)) return 'Đang gửi các câu trả lời còn lại. Hãy giữ nguyên màn hình.'
  if (/INCIDENT_NOT_OPEN/i.test(normalized)) return 'Yêu cầu hỗ trợ đã được xử lý hoặc không còn mở. Hãy làm mới trạng thái.'
  if (/SYNC_WINDOW_ACTIVE|RETRY_WINDOW_ACTIVE/i.test(normalized)) return 'Thời gian làm bài vẫn đang còn hiệu lực. Hệ thống sẽ tiếp tục đồng bộ bình thường.'
  if (/DELIVERY_LOCKED/i.test(normalized)) return 'Bản nộp trễ này không được chấp nhận hoặc đã bị khóa đồng bộ. Hãy báo Giám thị để kiểm tra.'
  if (/KIOSK_VERSION_UNAVAILABLE/i.test(normalized)) return 'Không thể xác minh phiên bản ứng dụng thi trên máy chủ. Hãy thử lại hoặc báo Giám thị.'
  if (/ANSWER_FINALIZED/i.test(normalized)) return 'Câu trả lời này đã được chốt nộp và không thể ghi âm lại.'
  if (/SESSION_WORKFLOW_REQUIRED/i.test(normalized)) return 'Phiên thi đang chờ xác nhận khôi phục. Hãy báo Giám thị để xử lý sự cố phiên.'
  if (/SESSION_RESUME_REQUIRED/i.test(normalized)) return 'Phiên thi bị gián đoạn cần được Giám thị và Khảo thí duyệt cho phép tiếp tục.'
  if (/SESSION_SYNC_ONLY/i.test(normalized)) return 'Phiên thi đang ở chế độ chỉ đồng bộ nộp bài. Hãy hoàn tất nộp bài thi.'
  if (/EXAM_ENDED/i.test(normalized)) return 'Thời gian làm bài thi đã kết thúc theo máy chủ.'
  if (/SECTION_CLOSED/i.test(normalized)) return 'Phần thi này đã đóng hoặc hết thời gian làm bài.'
  if (/RESUME_NOT_APPROVED/i.test(normalized)) return 'Yêu cầu tiếp tục phiên thi chưa được Khảo thí phê duyệt.'
  if (/REASON_REQUIRED/i.test(normalized)) return 'Vui lòng nhập lý do xử lý sự cố trước khi gửi.'
  if (/INVALID_DECISION/i.test(normalized)) return 'Yêu cầu xử lý sự cố không hợp lệ. Hãy kiểm tra lại.'
  if (/INVALID_REQUEST/i.test(normalized)) return 'Yêu cầu không hợp lệ. Hãy thử lại hoặc báo Giám thị.'
  if (/INCIDENT_CONFLICT/i.test(normalized)) return 'Yêu cầu hỗ trợ này đã được ghi nhận trước đó.'
  if (/TICKET_NOT_IN_PROGRESS/i.test(normalized)) return 'Vé thi không còn ở trạng thái đang làm bài. Hãy làm mới hoặc báo Giám thị.'
  if (/EXAM_NOT_STARTED/i.test(normalized)) return 'Bài thi chưa được bắt đầu. Hãy quay lại phòng chờ và bắt đầu làm bài.'
  if (/SESSION_NOT_HELD/i.test(normalized)) return 'Phiên thi hiện không ở trạng thái tạm giữ khôi phục.'
  if (/INVALID_INCIDENT/i.test(normalized)) return 'Thông tin sự cố không hợp lệ. Hãy báo Giám thị.'
  if (/INVALID_HASH/i.test(normalized)) return 'Mã kiểm tra dữ liệu bài làm không hợp lệ. Hãy báo Giám thị.'
  if (/INVALID_QUESTION/i.test(normalized)) return 'Không xác định được câu hỏi thuộc bộ đề của vé thi.'
  if (/INVALID_ITEM/i.test(normalized)) return 'Không xác định được câu hỏi con trong bài thi.'
  if (/INVALID_COUNT/i.test(normalized)) return 'Số lượng dữ liệu đồng bộ không hợp lệ. Hãy báo Giám thị.'
  if (/^FORBIDDEN\b/i.test(normalized)) return 'Bạn không có quyền thực hiện thao tác này. Hãy báo Giám thị hoặc Cán bộ Khảo thí.'
  if (/^NOT_FOUND\b/i.test(normalized)) return 'Không tìm thấy vé thi hoặc dữ liệu yêu cầu. Hãy báo Giám thị.'
  if (/^(?:Invalid resume response|Unexpected resume state|Unable to restore this exam)\.?$/i.test(normalized)) {
    return 'Không thể xác nhận trạng thái khôi phục phiên thi. Vui lòng báo Giám thị.'
  }
  if (/^Recording unavailable\.?$/i.test(normalized)) {
    return 'Không tìm thấy bản ghi âm trên máy. Vui lòng thử lại hoặc báo Giám thị.'
  }
  if (/Unreconciled local data/i.test(normalized)) {
    return 'Còn dữ liệu bài làm chưa đối soát trên máy. Hãy báo Giám thị.'
  }
  if (/^(?:UNPROCESSABLE|VALIDATION):\s*/i.test(normalized)) {
    return normalized.replace(/^(?:UNPROCESSABLE|VALIDATION):\s*/i, '').trim()
  }
  if (/Insufficient storage|QuotaExceededError/i.test(normalized)) return 'Máy thi không đủ dung lượng lưu bài. Hãy báo Giám thị.'
  if (/VERSION_CONFLICT|DRAFT_CONTENT_CONFLICT/i.test(normalized)) return 'Hai bản nháp khác nhau. Hãy kiểm tra lại trước khi tiếp tục.'
  if (VERSION_PATTERN.test(normalized)) {
    return 'Ứng dụng cần được cập nhật. Hãy báo Giám thị.'
  }
  const cleaned = normalized.replace(TECHNICAL_CODE_PATTERN, '').trim()
  if (AUDIO_STORAGE_VERIFICATION_PATTERN.test(normalized)) {
    return 'Chưa thể lưu câu trả lời. Bài làm vẫn được giữ trên máy; hãy giữ nguyên màn hình và báo Giám thị.'
  }
  if (STORAGE_PATTERN.test(normalized)) {
    return 'Chưa thể lưu câu trả lời. Hãy giữ nguyên màn hình và báo Giám thị.'
  }
  if (SPEECH_TO_TEXT_PATTERN.test(normalized)) {
    return 'Chưa thể xử lý giọng nói. Câu trả lời vẫn được giữ trên máy; hãy thử lại hoặc báo Giám thị.'
  }
  if (INTERNAL_FAILURE_PATTERN.test(normalized)) {
    return 'Hệ thống đang gặp sự cố. Bài làm vẫn được giữ an toàn; hãy thử lại hoặc báo Giám thị.'
  }
  if (NETWORK_PATTERN.test(normalized)) {
    return 'Mất kết nối. Hãy giữ nguyên màn hình; hệ thống sẽ tự thử lại.'
  }
  if (SESSION_PATTERN.test(normalized)) {
    return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.'
  }
  if (ENVIRONMENT_PATTERN.test(normalized)) {
    return 'Môi trường thi chưa đạt yêu cầu. Hãy quay về đăng nhập, đóng các ứng dụng chạy nền và báo Giám thị nếu cảnh báo vẫn còn.'
  }
  if (UNANSWERED_CONFIRM_PATTERN.test(normalized)) {
    return 'Hãy xác nhận để hoàn thành phần hiện tại.'
  }
  if (WRITING_AUDIO_PATTERN.test(normalized)) {
    return 'Chưa thể lưu bài viết. Hãy thử lại.'
  }
  if (ALREADY_SAVED_PATTERN.test(normalized)) {
    return 'Câu trả lời đã được lưu.'
  }
  return cleaned
}
