import type {
  ExamInputMode,
  StudentWorkstationTicket,
  WorkstationExamQuestion,
} from '../types/official-exam.types'

export function presentationKind(q: { questionTypeCode?: string | null; archetypeCode?: string | null }) {
  if (q.archetypeCode === 'ORAL_CLOZE_READ_ALOUD') return 'READ_ALOUD_CLOZE'
  if (q.archetypeCode === 'AUDIO_PROMPT_ORAL') return 'AUDIO_QA'
  if (q.archetypeCode === 'AI_ROLEPLAY') return 'AI_ROLEPLAY'
  if (q.archetypeCode === 'ORAL_REPRODUCTION') return 'ORAL_REPRODUCTION'
  if (q.archetypeCode === 'TEXT_WRITING') return 'ENGLISH_WRITING'
  return q.questionTypeCode ?? q.archetypeCode
}

export function isTimedRoleplay(question?: WorkstationExamQuestion | null): boolean {
  return !!question?.roleplayResponseMode && presentationKind(question) === 'AI_ROLEPLAY'
}

export interface ResolvedQuestionPolicy {
  inputMode: ExamInputMode
  allowsTranscriptEdit: boolean
  transcriptBufferSeconds: number
  hasFollowUp: boolean
  maxFollowUpQuestions: number
}

export function resolveQuestionPolicy(
  question: WorkstationExamQuestion | null | undefined,
  ticket: StudentWorkstationTicket,
): ResolvedQuestionPolicy {
  const timedRoleplay = isTimedRoleplay(question)
  const inputMode = timedRoleplay ? 'VoiceOnly' : question?.inputMode ?? ticket.examInputMode ?? 'VoiceOnly'
  const allowsTranscriptEdit = inputMode === 'VoiceWithTranscriptEdit'
  const rawBuffer = question?.transcriptBufferSeconds ?? ticket.transcriptBufferSeconds ?? 60
  const transcriptBufferSeconds = allowsTranscriptEdit
    ? Math.max(10, Math.min(300, rawBuffer || 60))
    : 0
  const hasFollowUp = timedRoleplay || (question?.hasFollowUp ?? ticket.hasFollowUp)
  const maxFollowUpQuestions = timedRoleplay ? Number.POSITIVE_INFINITY : hasFollowUp
    ? Math.max(1, Math.min(5, question?.maxFollowUpQuestions ?? ticket.maxFollowUpQuestions ?? 2))
    : 0

  return {
    inputMode,
    allowsTranscriptEdit,
    transcriptBufferSeconds,
    hasFollowUp,
    maxFollowUpQuestions,
  }
}
