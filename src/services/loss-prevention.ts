// Serialize by answer, so a slow write or upload cannot overwrite a newer snapshot.
export class KeyedQueue {
  private readonly pending = new Map<string, Promise<unknown>>()

  run<T>(key: string, action: () => Promise<T>): Promise<T> {
    const result = (this.pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(action)
    this.pending.set(key, result)
    const release = () => { if (this.pending.get(key) === result) this.pending.delete(key) }
    void result.then(release, release)
    return result
  }

  async drain() { await Promise.allSettled([...this.pending.values()]) }
}

export function syncOffset(key: string) {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash % 15000
}

export function scheduleSnapshots(save: () => void, idleMs: number, maxMs = 2000) {
  let idle: ReturnType<typeof setTimeout> | undefined
  let limit: ReturnType<typeof setTimeout> | undefined
  function cancel() {
    clearTimeout(idle)
    clearTimeout(limit)
    idle = limit = undefined
  }
  function flush() {
    cancel()
    save()
  }
  return {
    change() {
      clearTimeout(idle)
      idle = setTimeout(flush, idleMs)
      limit ??= setTimeout(flush, maxMs)
    },
    cancel,
  }
}

import type { StudentWorkstationTicket } from '../types/official-exam.types'
import type { RecoveryReport } from './api'
import { getActiveSectionState, isStrictSlotTimersSection } from '../utils/section-runtime'

export function scheduledAdvance(ticket: StudentWorkstationTicket, report: RecoveryReport | undefined, now: number) {
  const active = getActiveSectionState(ticket)
  if (!active?.deadlineUtc || !report || report.ticketId !== ticket.id || isStrictSlotTimersSection(ticket)) return null
  const deadline = Date.parse(active.deadlineUtc)
  const grant = report.offlineSections?.find(g => Date.parse(g.startsAt) === deadline)
  if (!grant || !(now >= deadline && now < Date.parse(grant.deadlineUtc)) ||
      !ticket.sectionStates?.some(s => s.sectionId === grant.sectionId && s.status === 'NOT_STARTED') ||
      !ticket.questions.some(q => q.sectionId === grant.sectionId) ||
      isStrictSlotTimersSection(ticket, grant.sectionId)) return null
  const sectionStates = ticket.sectionStates.map(s => s.sectionId === active.sectionId
    ? { ...s, status: 'TIMED_OUT' as const, completedAt: grant.startsAt, remainingSeconds: 0 }
    : s.sectionId === grant.sectionId ? { ...s, status: 'IN_PROGRESS' as const, startedAt: grant.startsAt,
        deadlineUtc: grant.deadlineUtc, remainingSeconds: Math.ceil((Date.parse(grant.deadlineUtc) - now) / 1000) } : s)
  return { ...ticket, activeSectionId: grant.sectionId, sectionStates }
}

type Snapshot = { draftVersion: number; writtenAnswerText?: string | null }

export function resolveWritingSnapshot(local?: Snapshot | null, server?: Snapshot | null) {
  if (!local) return server?.writtenAnswerText
  if (!server || local.draftVersion > server.draftVersion) return local.writtenAnswerText
  if (local.draftVersion === server.draftVersion &&
      local.writtenAnswerText !== (server.writtenAnswerText ?? '')) {
    throw new Error('VERSION_CONFLICT')
  }
  return server.writtenAnswerText
}
