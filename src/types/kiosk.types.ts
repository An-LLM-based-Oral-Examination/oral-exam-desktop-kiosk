export type ScreenId =
  | 'sign-in'
  | 'waiting-ticket'
  | 'pre-check'
  | 'lobby'
  | 'exam'
  | 'submitted'
  | 'blocked'

export interface ActiveFollowUpState {
  questionId: string
  parentSubmissionId: string
  followUpIndex: number
  maxFollowUpQuestions: number
  prompt: string
}

export type BlockReason = 'ANTI_CHEAT' | 'BYOD_CONFLICT' | 'SERVER_LOCKED'
