import type { FollowUpOutcome } from '../types/official-exam.types'

const outcomes: ReadonlySet<string> = new Set(['PROCESSING', 'GENERATED', 'NOT_REQUIRED', 'SYSTEM_ERROR', 'TIME_EXPIRED'])

export function parseFollowUpOutcome(value: unknown): FollowUpOutcome | null {
  return typeof value === 'string' && outcomes.has(value) ? value as FollowUpOutcome : null
}

export function followUpCompletionNotice(outcome: FollowUpOutcome | null | undefined): string {
  switch (outcome) {
    case 'NOT_REQUIRED':
      return 'Không có câu hỏi phụ cho câu trả lời này.'
    case 'SYSTEM_ERROR':
    case 'GENERATED': // Inconsistent response: generated outcome without a usable prompt.
      return 'Không thể tạo câu hỏi phụ do sự cố hệ thống.'
    case 'TIME_EXPIRED':
      return 'Không còn đủ thời gian để trả lời câu hỏi phụ.'
    default: // Legacy/unknown contracts must not pretend a system failure was intentional.
      return ''
  }
}
