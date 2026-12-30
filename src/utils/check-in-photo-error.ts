import { ApiProblemError } from '../services/api'

const FALLBACK_DETAIL = 'Không nhận được phản hồi chi tiết từ máy chủ.'

// Internal diagnostics only. Never render raw API details in the student UI.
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
