import { ApiProblemError } from '../services/api'

export function formatDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds))
  return `${String(Math.floor(safeSeconds / 60)).padStart(2, '0')}:${String(safeSeconds % 60).padStart(2, '0')}`
}

export function formatDateTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN')
}

function formatDatePart(date: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function formatTimePart(date: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

export function formatExamTimeRange(startValue: string, endValue: string): string {
  const start = new Date(startValue)
  const end = new Date(endValue)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startValue} – ${endValue}`
  }

  const startDate = formatDatePart(start)
  const endDate = formatDatePart(end)
  const startTime = formatTimePart(start)
  const endTime = formatTimePart(end)
  return startDate === endDate
    ? `${startDate} · ${startTime}–${endTime}`
    : `${startDate} ${startTime} – ${endDate} ${endTime}`
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiProblemError) return error.problem.detail ?? error.message
  if (error instanceof Error) return error.message
  return 'Không thể hoàn tất thao tác với máy chủ.'
}

export function isStudentRole(role: string): boolean {
  return role.toLowerCase() === 'student'
}

export function formatRoomLab(roomLab?: string | null): string {
  const trimmed = (roomLab ?? '').trim()
  if (!trimmed) return 'Phòng thi'
  return /^(phòng|phong)(?:[\s\-:_.]|$)/iu.test(trimmed) ? trimmed : `Phòng ${trimmed}`
}

export function normalizeShiftStatus(status?: string | null): string {
  return (status ?? '').trim().toLowerCase()
}
