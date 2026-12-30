import type { StudentWorkstationTicket } from '../types/official-exam.types'

type AttendanceTicket = Pick<StudentWorkstationTicket, 'startTime' | 'examStartedAt'> &
  Partial<Pick<StudentWorkstationTicket, 'status' | 'checkedInAt'>>

export function attendanceExpired(ticket: AttendanceTicket, now: number) {
  return ticket.status === 'SCHEDULED' && !ticket.examStartedAt && !ticket.checkedInAt &&
    now > Date.parse(ticket.startTime) + 10 * 60_000
}

export function canCheckInAt(ticket: AttendanceTicket, now: number) {
  return !!ticket.examStartedAt || (now >= Date.parse(ticket.startTime) - 15 * 60_000 && !attendanceExpired(ticket, now))
}

export function needsLateApproval(deadline: number, now: number) {
  return now > deadline + 120_000
}
