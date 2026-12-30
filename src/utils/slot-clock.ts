import type { StudentWorkstationTicket } from '../types/official-exam.types'

import { frozenClock } from './section-runtime'

function timestamp(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** null means this Bài has no independent countdown; the section clock applies. */
export function getSlotRemainingSeconds(
  ticket: StudentWorkstationTicket,
  serverNowMs: number,
  displayedSlotId?: string | null,
): number | null {
  if (!Number.isFinite(serverNowMs)) return null
  const slotId = ticket.activeSlotId ?? displayedSlotId
  // Never attach a previous Bài's clock to a newly displayed question.
  if (ticket.activeSlotId && displayedSlotId && ticket.activeSlotId !== displayedSlotId) return null
  const inProgress = ticket.slotStates?.filter((state) => state.status === 'IN_PROGRESS') ?? []
  const slot = slotId
    ? ticket.slotStates?.find((state) => state.slotId === slotId)
    : inProgress.length === 1 ? inProgress[0] : undefined

  if (slot && slot.status !== 'IN_PROGRESS') return null
  // Backend uses RemainingSeconds=0 as the sentinel for an untimed slot.
  // Do not turn it into a false expired timer, even when old metadata lingers.
  if (slot && (slot.allocatedSeconds === null || slot.allocatedSeconds <= 0)) return null

  const frozen = frozenClock(ticket, serverNowMs)
  if (frozen) return frozen.slot
  let deadline = timestamp(slot?.deadlineUtc)
  if (deadline === null && ticket.activeSlotId && ticket.activeSlotId === slotId) {
    deadline = timestamp(ticket.activeSlotDeadlineUtc)
  }
  if (deadline === null && slot && Number.isFinite(slot.allocatedSeconds) && (slot.allocatedSeconds ?? 0) > 0) {
    const startedAt = timestamp(slot.startedAt)
    if (startedAt !== null && Number.isFinite(slot.carryOverSeconds) && slot.carryOverSeconds >= 0) {
      deadline = startedAt + ((slot.allocatedSeconds ?? 0) + slot.carryOverSeconds) * 1000
    }
  }
  // A remaining-seconds snapshot alone cannot advance safely across refresh/reconnect.
  if (deadline === null) return null
  const section = ticket.sectionStates?.find((state) => state.sectionId === (slot?.sectionId ?? ticket.activeSectionId))
  for (const limit of [section?.deadlineUtc, ticket.examDeadlineUtc, ticket.endTime, ticket.shiftEndTimeUtc]) {
    const limitMs = timestamp(limit)
    if (limitMs !== null) deadline = Math.min(deadline, limitMs)
  }
  return Math.max(0, Math.ceil((deadline - serverNowMs) / 1000))
}
