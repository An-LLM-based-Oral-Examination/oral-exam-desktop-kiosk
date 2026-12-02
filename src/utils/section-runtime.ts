import type {
  KioskSectionState,
  StudentWorkstationTicket,
} from '../types/official-exam.types'

export interface SectionRuntimeSnapshot {
  activeSectionId?: string | null
  examDeadlineUtc?: string | null
  sectionStates?: KioskSectionState[]
}

function validTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function hasSectionRuntime(ticket: StudentWorkstationTicket): boolean {
  return Boolean(ticket.sections?.length && ticket.sectionStates?.length)
}

export function getExamDeadlineMs(ticket: StudentWorkstationTicket): number | null {
  const sessionDeadline = validTimestamp(ticket.endTime)
  const examDeadline = validTimestamp(ticket.examDeadlineUtc)
  if (sessionDeadline === null) return examDeadline
  if (examDeadline === null) return sessionDeadline
  return Math.min(sessionDeadline, examDeadline)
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
  return active ? remainingSecondsUntil(active.deadlineUtc, nowMs) : getExamRemainingSeconds(ticket, nowMs)
}

export function canRequestFollowUpForActiveSection(
  ticket: StudentWorkstationTicket,
  nowMs: number,
): boolean {
  return !hasSectionRuntime(ticket) || getSectionRemainingSeconds(ticket, nowMs) >= 15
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
    activeSectionId:
      snapshot.activeSectionId !== undefined
        ? snapshot.activeSectionId
        : ticket.activeSectionId ?? null,
    examDeadlineUtc:
      snapshot.examDeadlineUtc !== undefined
        ? snapshot.examDeadlineUtc
        : ticket.examDeadlineUtc ?? null,
    sectionStates: snapshot.sectionStates ?? ticket.sectionStates,
  }
}

export function firstQuestionIndexForSection(
  ticket: StudentWorkstationTicket,
  sectionId: string | null | undefined,
): number {
  if (!sectionId) return 0
  const index = ticket.questions.findIndex((question) => question.sectionId === sectionId)
  return index < 0 ? 0 : index
}
