import type { StudentWorkstationTicket } from '../types/official-exam.types'

export function canCheckInAt(ticket: Pick<StudentWorkstationTicket, 'startTime' | 'examStartedAt'>, now: number) {
  return !!ticket.examStartedAt || now >= Date.parse(ticket.startTime) - 15 * 60_000
}

export function needsLateApproval(deadline: number, now: number) {
  return now > deadline + 120_000
}
