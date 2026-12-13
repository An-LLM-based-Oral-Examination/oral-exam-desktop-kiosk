import type { FollowUpOutcome } from '../types/official-exam.types'

const outcomes: ReadonlySet<string> = new Set(['PROCESSING', 'GENERATED', 'NOT_REQUIRED', 'SYSTEM_ERROR', 'TIME_EXPIRED'])

export function parseFollowUpOutcome(value: unknown): FollowUpOutcome | null {
  return typeof value === 'string' && outcomes.has(value) ? value as FollowUpOutcome : null
}

export function followUpCompletionNotice(outcome: FollowUpOutcome | null | undefined): string {
  switch (outcome) {
    case 'NOT_REQUIRED':
      return 'Câu trả lời đã được lưu. Không có câu hỏi phụ cho câu trả lời này; bạn có thể tiếp tục.'
    case 'SYSTEM_ERROR':
    case 'GENERATED': // Inconsistent response: generated outcome without a usable prompt.
      return 'Không thể tạo câu hỏi phụ do sự cố hệ thống. Câu trả lời đã được lưu; bạn có thể sang Bài tiếp theo.'
    case 'TIME_EXPIRED':
      return 'Không còn đủ thời gian để trả lời câu hỏi phụ. Câu trả lời đã được lưu; bạn có thể sang Bài tiếp theo.'
    default: // Legacy/unknown contracts must not pretend a system failure was intentional.
      return 'Câu trả lời đã được lưu. Bạn có thể sang Bài tiếp theo.'
  }
}
