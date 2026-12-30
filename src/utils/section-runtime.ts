import type {
  RecoveryClock,
  KioskQuestionItem,
  KioskSectionState,
  KioskSlotState,
  KioskWritingDraftState,
  StudentWorkstationTicket,
  WorkstationExamQuestion,
  WorkstationFollowUpItem,
} from '../types/official-exam.types'

export interface SectionRuntimeSnapshot extends RecoveryClock {
  resumeState?: string | null
  activeSectionId?: string | null
  examDeadlineUtc?: string | null
  sectionStates?: KioskSectionState[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotState[]
  submittedQuestionItemIds?: string[]
}

function validTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function hasSectionRuntime(ticket: StudentWorkstationTicket): boolean {
  return Boolean(ticket.sections?.length && ticket.sectionStates?.length)
}

export function shiftEnd(ticket: StudentWorkstationTicket) {
  const end = validTimestamp(ticket.endTime)
  const ceiling = validTimestamp(ticket.shiftEndTimeUtc)
  return ceiling !== null && (end === null || ceiling < end) ? ticket.shiftEndTimeUtc! : ticket.endTime
}

export function frozenClock(ticket: StudentWorkstationTicket, now: number) {
  if (ticket.recoveryMode !== 'FREEZE' || !['HOLD', 'RESUME_READY'].includes(ticket.resumeState ?? '') ||
      ticket.frozenRemainingSeconds == null) return null
  const part = Math.max(0, Math.min(ticket.frozenRemainingSeconds, remainingSecondsUntil(shiftEnd(ticket), now)))
  const slot = ticket.frozenRemainingSlotSeconds
  return { part, slot: slot == null ? null : Math.max(0, Math.min(part, slot)) }
}

export function getExamDeadlineMs(ticket: StudentWorkstationTicket): number | null {
  const sessionDeadline = validTimestamp(shiftEnd(ticket))
  const examDeadline = validTimestamp(ticket.examDeadlineUtc)
  if (sessionDeadline === null) return examDeadline
  if (examDeadline === null) return sessionDeadline
  return Math.min(sessionDeadline, examDeadline)
}

export function recordingDeadline(ticket: StudentWorkstationTicket, section?: string | null, slot?: string | null) {
  const sectionEnd = ticket.sectionStates?.find(s => s.sectionId === section)?.deadlineUtc
  const slotEnd = ticket.slotStates?.find(s => s.slotId === slot)?.deadlineUtc ??
    (slot && slot === ticket.activeSlotId ? ticket.activeSlotDeadlineUtc : undefined)
  const end = Math.min(getExamDeadlineMs(ticket) ?? Infinity,
    sectionEnd ? Date.parse(sectionEnd) : Infinity, slotEnd ? Date.parse(slotEnd) : Infinity)
  return Number.isFinite(end) ? end : undefined
}

export function getActiveSectionState(
  ticket: StudentWorkstationTicket,
): KioskSectionState | null {
  if (!hasSectionRuntime(ticket)) return null
  const explicit = ticket.activeSectionId
    ? ticket.sectionStates?.find((state) => state.sectionId === ticket.activeSectionId)
    : null
  return explicit ?? ticket.sectionStates?.find((state) => state.status === 'IN_PROGRESS') ?? null
}

export function isStrictSlotTimersSection(
  ticket: StudentWorkstationTicket,
  sectionId?: string | null,
): boolean {
  if (!hasSectionRuntime(ticket)) {
    return Boolean(ticket.activeSlotId)
  }
  const activeSectionState = getActiveSectionState(ticket)
  const targetSectionId = sectionId ?? activeSectionState?.sectionId ?? ticket.activeSectionId
  const section = targetSectionId
    ? ticket.sections?.find((item) => item.sectionId === targetSectionId)
    : undefined
  return typeof section?.hasStrictSlotTimers === 'boolean'
    ? section.hasStrictSlotTimers
    : Boolean(ticket.activeSlotId)
}

export function remainingSecondsUntil(deadlineUtc: string | null | undefined, nowMs: number): number {
  const deadline = validTimestamp(deadlineUtc)
  return deadline === null ? 0 : Math.max(0, Math.ceil((deadline - nowMs) / 1000))
}

export function getExamRemainingSeconds(ticket: StudentWorkstationTicket, nowMs: number): number {
  const deadline = getExamDeadlineMs(ticket)
  return deadline === null ? 0 : Math.max(0, Math.ceil((deadline - nowMs) / 1000))
}

export function getSectionRemainingSeconds(ticket: StudentWorkstationTicket, nowMs: number): number {
  const active = getActiveSectionState(ticket)
  const frozen = frozenClock(ticket, nowMs)
  if (frozen) return frozen.part
  const exam = getExamDeadlineMs(ticket)
  return active ? Math.min(remainingSecondsUntil(active.deadlineUtc, nowMs),
    exam === null ? Infinity : getExamRemainingSeconds(ticket, nowMs)) : getExamRemainingSeconds(ticket, nowMs)
}

export function canRequestFollowUpForActiveSection(
  ticket: StudentWorkstationTicket,
  nowMs: number,
): boolean {
  return !hasSectionRuntime(ticket) || getSectionRemainingSeconds(ticket, nowMs) >= 15
}

export function canRequestFollowUpForActiveScope(
  ticket: StudentWorkstationTicket,
  nowMs: number,
): boolean {
  if (!canRequestFollowUpForActiveSection(ticket, nowMs)) return false
  return getFollowUpWaitBudgetMs(ticket, nowMs, true) >= 15_000
}

// Backend allows 15s for generation plus 12s for STT when the answer has no transcript.
export function getFollowUpWaitBudgetMs(
  ticket: StudentWorkstationTicket,
  nowMs: number,
  hasTranscript: boolean,
  audioOnly = false,
): number {
  const slot = ticket.activeSlotId
    ? ticket.slotStates?.find(s => s.slotId === ticket.activeSlotId)
    : undefined
  const deadlines = [
    getExamDeadlineMs(ticket),
    validTimestamp(getActiveSectionState(ticket)?.deadlineUtc),
    ticket.activeSlotId ? validTimestamp(slot?.deadlineUtc ?? ticket.activeSlotDeadlineUtc) : null,
  ]
  // The server owns both retries within its STT/generation budgets. Leave 3s for polling and transport.
  const budget = (hasTranscript ? 15_000 : 27_000) + 3_000 + (audioOnly ? 12_000 : 0)
  return deadlines.reduce<number>((remaining, deadline) =>
    deadline === null ? remaining : Math.min(remaining, Math.max(0, deadline - nowMs)), budget)
}

export function requiresSectionAdvanceConfirmation(unansweredQuestionCount: number): boolean {
  return unansweredQuestionCount > 0
}

export function mergeSectionRuntime(
  ticket: StudentWorkstationTicket,
  snapshot: SectionRuntimeSnapshot,
): StudentWorkstationTicket {
  return {
    ...ticket,
    resumeState: snapshot.resumeState === undefined ? ticket.resumeState : snapshot.resumeState,
    recoveryMode: snapshot.recoveryMode === undefined ? ticket.recoveryMode : snapshot.recoveryMode,
    checkedInAt: snapshot.checkedInAt === undefined ? ticket.checkedInAt : snapshot.checkedInAt,
    frozenRemainingSeconds: snapshot.frozenRemainingSeconds === undefined ? ticket.frozenRemainingSeconds : snapshot.frozenRemainingSeconds,
    frozenRemainingSlotSeconds: snapshot.frozenRemainingSlotSeconds === undefined ? ticket.frozenRemainingSlotSeconds : snapshot.frozenRemainingSlotSeconds,
    shiftEndTimeUtc: snapshot.shiftEndTimeUtc === undefined ? ticket.shiftEndTimeUtc : snapshot.shiftEndTimeUtc,
    activeSectionId:
      snapshot.activeSectionId !== undefined
        ? snapshot.activeSectionId
        : ticket.activeSectionId ?? null,
    examDeadlineUtc:
      snapshot.examDeadlineUtc !== undefined
        ? snapshot.examDeadlineUtc
        : ticket.examDeadlineUtc ?? null,
    sectionStates:
      snapshot.sectionStates && snapshot.sectionStates.length > 0
        ? snapshot.sectionStates
        : ticket.sectionStates,
    activeSlotId:
      snapshot.activeSlotId !== undefined
        ? snapshot.activeSlotId
        : ticket.activeSlotId ?? null,
    activeSlotDeadlineUtc:
      snapshot.activeSlotDeadlineUtc !== undefined
        ? snapshot.activeSlotDeadlineUtc
        : ticket.activeSlotDeadlineUtc ?? null,
    activeSlotRemainingSeconds:
      snapshot.activeSlotRemainingSeconds !== undefined
        ? snapshot.activeSlotRemainingSeconds
        : ticket.activeSlotRemainingSeconds ?? null,
    slotStates:
      snapshot.slotStates && snapshot.slotStates.length > 0
        ? snapshot.slotStates
        : ticket.slotStates,
    submittedQuestionItemIds:
      snapshot.submittedQuestionItemIds && snapshot.submittedQuestionItemIds.length > 0
        ? snapshot.submittedQuestionItemIds
        : ticket.submittedQuestionItemIds,
  }
}

export function isWritingDraftFinalized(
  draft: KioskWritingDraftState | null | undefined,
): boolean {
  return Boolean(draft && (draft.isSubmitted || draft.isFinalized))
}

export function resolveCompletedMainQuestionIds(
  questions: readonly WorkstationExamQuestion[],
  followUps: readonly WorkstationFollowUpItem[],
  submittedQuestionItemIds: readonly string[] = [],
): string[] {
  const submittedItems = new Set(submittedQuestionItemIds)
  const mainFollowUpZeroIds = new Set(
    followUps.filter((item) => item.followUpIndex === 0).map((item) => item.questionId),
  )
  const questionsById = new Map(questions.map((question) => [question.questionId, question]))
  const completed: string[] = []
  const seen = new Set<string>()

  for (const question of questions) {
    const items = question.items ?? []
    const isDone =
      items.length > 0
        ? items.every(
            (item) =>
              submittedItems.has(item.id) || isWritingDraftFinalized(item.savedWritingDraft),
          )
        : mainFollowUpZeroIds.has(question.questionId) ||
          isWritingDraftFinalized(question.savedWritingDraft)
    if (isDone && !seen.has(question.questionId)) {
      seen.add(question.questionId)
      completed.push(question.questionId)
    }
  }

  for (const questionId of mainFollowUpZeroIds) {
    if (!seen.has(questionId) && !questionsById.has(questionId)) {
      seen.add(questionId)
      completed.push(questionId)
    }
  }

  return completed
}

export function resolveFirstUnsubmittedQuestionItemId(
  question: WorkstationExamQuestion | null | undefined,
  submittedQuestionItemIds: readonly string[] = [],
  currentItemId?: string | null,
): string | null {
  const items = question?.items ?? []
  if (items.length === 0) return null
  const ordered = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  const submittedItems = new Set(submittedQuestionItemIds)
  const isItemSubmitted = (item: KioskQuestionItem) =>
    submittedItems.has(item.id) || isWritingDraftFinalized(item.savedWritingDraft)
  if (
    currentItemId &&
    ordered.some((item) => item.id === currentItemId && !isItemSubmitted(item))
  ) {
    return currentItemId
  }
  const firstUnsubmitted = ordered.find((item) => !isItemSubmitted(item))
  return firstUnsubmitted?.id ?? ordered[0].id
}

export function firstQuestionIndexForSection(
  ticket: StudentWorkstationTicket,
  sectionId: string | null | undefined,
): number {
  if (!sectionId) return 0
  const index = ticket.questions.findIndex((question) => question.sectionId === sectionId)
  return index < 0 ? 0 : index
}

export function firstQuestionIndexForActiveScope(
  ticket: StudentWorkstationTicket,
  completedQuestionIds: readonly string[] = [],
): number {
  const completed = new Set(completedQuestionIds)
  const strictSlotScope = isStrictSlotTimersSection(ticket)
  const activeSectionId = ticket.activeSectionId ?? getActiveSectionState(ticket)?.sectionId ?? null
  const belongsToActiveScope = (question: WorkstationExamQuestion): boolean => {
    if (strictSlotScope && ticket.activeSlotId) {
      return question.structureSlotId === ticket.activeSlotId
    }
    if (activeSectionId) return question.sectionId === activeSectionId
    return true
  }

  const firstUnanswered = ticket.questions.findIndex(
    (question) => belongsToActiveScope(question) && !completed.has(question.questionId),
  )
  if (firstUnanswered >= 0) return firstUnanswered

  const firstInScope = ticket.questions.findIndex(belongsToActiveScope)
  return firstInScope >= 0 ? firstInScope : 0
}
