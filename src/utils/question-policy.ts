import type {
  ExamInputMode,
  StudentWorkstationTicket,
  WorkstationExamQuestion,
} from '../types/official-exam.types'

export function presentationKind(q: { questionTypeCode?: string | null; archetypeCode?: string | null }) {
  if (q.archetypeCode === 'ORAL_CLOZE_READ_ALOUD') return 'READ_ALOUD_CLOZE'
  if (q.archetypeCode === 'AUDIO_PROMPT_ORAL') return 'AUDIO_QA'
  return q.questionTypeCode ?? q.archetypeCode
}

export function prepRemaining(start: string | null | undefined, seconds: number | null | undefined, now: number) {
  const started = Date.parse(start ?? '')
  if (!Number.isFinite(started) || !seconds || seconds <= 0) return 0
  return Math.max(0, seconds - Math.floor(Math.max(0, now - started) / 1000))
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
  const cloze = question && presentationKind(question) === 'READ_ALOUD_CLOZE'
  const inputMode = cloze ? 'VoiceOnly' : question?.inputMode ?? ticket.examInputMode ?? 'VoiceOnly'
  const allowsTranscriptEdit = inputMode === 'VoiceWithTranscriptEdit'
  const rawBuffer = question?.transcriptBufferSeconds ?? ticket.transcriptBufferSeconds ?? 60
  const transcriptBufferSeconds = allowsTranscriptEdit
    ? Math.max(10, Math.min(300, rawBuffer || 60))
    : 0
  const hasFollowUp =
    cloze ? false : typeof question?.hasFollowUp === 'boolean' ? question.hasFollowUp : ticket.hasFollowUp
  const maxFollowUpQuestions = hasFollowUp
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
