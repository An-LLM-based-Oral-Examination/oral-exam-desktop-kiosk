export type ScreenId =
  | 'sign-in'
  | 'waiting-ticket'
  | 'pre-check'
  | 'lobby'
  | 'exam'
  | 'submitted'
  | 'blocked'

export interface ActiveFollowUpState {
  roleplayPlaybackState?: import('./official-exam.types').RoleplayPlaybackState
  autoPlay?: boolean
  questionId: string
  parentSubmissionId: string
  followUpIndex: number
  maxFollowUpQuestions: number
  prompt: string
}

export type BlockReason = 'ANTI_CHEAT' | 'BYOD_CONFLICT' | 'SERVER_LOCKED'
