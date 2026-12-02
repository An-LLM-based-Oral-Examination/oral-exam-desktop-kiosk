export type AntiCheatSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

export interface AntiCheatLogRequest {
  ticketId: string
  shiftId: string
  studentId: string
  clientEventId: string
  eventType: string
  severity: AntiCheatSeverity
  details?: string | null
}

export interface ExamAntiCheatLogResponse {
  id: string
  clientEventId: string
  ticketId: string
  shiftId: string
  studentId: string
  studentCode: string
  studentName: string
  eventType: string
  severity: string
  details: string | null
  violationCount: number
  isLocked: boolean
  maxViolations: number
  lockThreshold: number
  remainingStrikes: number
  occurredAt: string
}
