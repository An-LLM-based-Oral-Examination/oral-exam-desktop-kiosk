import { ApiProblemError } from '../services/api'

const FALLBACK_DETAIL = 'Không nhận được phản hồi chi tiết từ máy chủ.'

/**
 * Giữ lại mã lỗi máy + HTTP status để màn hình điểm danh không nuốt mất nguyên nhân gốc.
 * Mã lỗi backend nằm trong ProblemDetails.errorCode (ví dụ STORAGE_UNAVAILABLE) nên phải
 * hiển thị cùng detail thay vì thay bằng một câu thông báo chung.
 */
export function describeCheckInPhotoFailure(error: unknown): string {
  if (error instanceof ApiProblemError) {
    const code = error.problem.errorCode?.trim()
    const status = `HTTP ${error.status}`
    const detail = (error.problem.detail ?? error.message ?? '').trim()
    const head = code ? `${code} · ${status}` : status
    return detail ? `${head} · ${detail}` : head
  }

  if (error instanceof Error) {
    return error.message.trim() || FALLBACK_DETAIL
  }

  return FALLBACK_DETAIL
}
