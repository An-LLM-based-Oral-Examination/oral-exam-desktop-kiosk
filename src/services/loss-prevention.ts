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

import type { LocalWritingDraft } from '../types/offline-draft.types'
import type { StudentWorkstationTicket, WorkstationExamQuestion } from '../types/official-exam.types'
import type { RecoveryReport } from './api'
import { getActiveSectionState, getExamDeadlineMs, isStrictSlotTimersSection, recordingDeadline } from '../utils/section-runtime'

export function scheduledAdvance(ticket: StudentWorkstationTicket, report: RecoveryReport | undefined, now: number) {
  return offlineAdvance(ticket, report, now, false)
}

export function manualAdvance(ticket: StudentWorkstationTicket, report: RecoveryReport | undefined, now: number) {
  return offlineAdvance(ticket, report, now, true)
}

function offlineAdvance(ticket: StudentWorkstationTicket, report: RecoveryReport | undefined, now: number, manual: boolean) {
  const active = getActiveSectionState(ticket)
  if (!active?.deadlineUtc || active.status !== 'IN_PROGRESS' || !ticket.sectionStates ||
      !report?.offlineSections || report.ticketId !== ticket.id || isStrictSlotTimersSection(ticket)) return null
  const ordered = [...ticket.sectionStates].sort((a, b) => a.sectionOrderIndex - b.sectionOrderIndex)
  const next = ordered[ordered.indexOf(active) + 1]
  if (!next || next.status !== 'NOT_STARTED' || !ticket.questions.some(q => q.sectionId === next.sectionId) ||
      isStrictSlotTimersSection(ticket, next.sectionId)) return null
  const grants = report.offlineSections
  const index = grants.findIndex(g => g.sectionId === next.sectionId)
  const grant = grants[index]
  const deadline = Date.parse(active.deadlineUtc)
  if (!grant || !Number.isFinite(deadline) || !Number.isFinite(now)) return null
  // After an early handoff the original schedule is shifted. Require the same adjacent
  // sections and an actual earlier start, never extend a stale or rescheduled grant.
  const shifted = Date.parse(grant.startsAt) !== deadline
  if (shifted) {
    const prior = grants[index - 1]
    if (!prior || prior.sectionId !== active.sectionId || !active.startedAt ||
        !(Date.parse(active.startedAt) < Date.parse(prior.startsAt)) ||
        !(deadline < Date.parse(grant.startsAt)) || Date.parse(prior.deadlineUtc) !== Date.parse(grant.startsAt)) return null
  }
  if (manual && (!grant.allowManualNext || !active.startedAt ||
      !(now >= Date.parse(active.startedAt) && now < deadline))) return null
  const start = manual ? now : deadline
  const allocation = grant.allocatedSeconds
  if ((manual || shifted) && (!allocation || allocation <= 0 || allocation !== next.allocatedSeconds)) return null
  const end = Math.min(Date.parse(grant.deadlineUtc), getExamDeadlineMs(ticket) ?? Infinity,
    allocation ? start + allocation * 1000 : Infinity)
  if (!(now >= start && now < end)) return null
  const startsAt = new Date(start).toISOString()
  const sectionStates = ticket.sectionStates.map(s => s.sectionId === active.sectionId
    ? { ...s, status: manual ? 'COMPLETED' as const : 'TIMED_OUT' as const,
        completionReason: manual ? 'MANUAL_NEXT' as const : 'SECTION_TIMEOUT' as const,
        completedAt: startsAt, remainingSeconds: 0, unusedSecondsCarriedOut: 0 }
    : s.sectionId === next.sectionId ? { ...s, status: 'IN_PROGRESS' as const, startedAt: startsAt,
        deadlineUtc: new Date(end).toISOString(), carryOverSeconds: 0, remainingSeconds: Math.ceil((end - now) / 1000) } : s)
  return { ...ticket, activeSectionId: next.sectionId, sectionStates }
}

type Snapshot = { sealedAt?: string; draftVersion: number; writtenAnswerText?: string | null }

export function resolveWritingSnapshot(local?: Snapshot | null, server?: Snapshot | null) {
  if (!local) return server?.writtenAnswerText
  if (!server || local.draftVersion > server.draftVersion) return local.writtenAnswerText
  if ((local.sealedAt || local.draftVersion === server.draftVersion) &&
      local.writtenAnswerText !== (server.writtenAnswerText ?? '')) {
    throw new Error('VERSION_CONFLICT')
  }
  return server.writtenAnswerText
}

// A deadline ends editing. The backend verifies the seal, session and delivery window.
// Do not re-save the essay to the draft endpoint before a sealed retry.
export function writingDelivery(
  ticket: StudentWorkstationTicket, question: WorkstationExamQuestion, now: number,
  local: LocalWritingDraft | null, server: Snapshot | null | undefined,
  text: string, hash: string, lastSynced: number, closingInput = false,
) {
  const deadline = Math.min(recordingDeadline(ticket, question.sectionId, question.structureSlotId) ?? Infinity,
    ticket.endTime ? Date.parse(ticket.endTime) : Infinity)
  const sendDirect = ticket.resumeState === 'SEALED_SYNC' || ticket.resumeState === 'SYNC_ONLY' || now >= deadline
  const same = local?.contentHash === hash && local.writtenAnswerText === text
  const serverVersion = Math.max(server?.draftVersion ?? 0, lastSynced)
  const saved = server?.writtenAnswerText === text && server.draftVersion >= serverVersion
  // A final keystroke can precede the autosave. The preload preserves its original timestamp.
  const flushInput = closingInput && !local?.sealedAt && !['SEALED_SYNC','SYNC_ONLY'].includes(ticket.resumeState ?? '')
  if (local && !same && (local.sealedAt || (sendDirect && !flushInput &&
      (!saved || local.draftVersion >= serverVersion && local.writtenAnswerText !== text)))) {
    throw new Error('VERSION_CONFLICT')
  }
  if (same && local.draftVersion >= serverVersion) return { draftVersion: local.draftVersion, reuseLocal: true, sendDirect }
  if (saved) return { draftVersion: server.draftVersion, reuseLocal: false, sendDirect }
  if (sendDirect && !flushInput || local?.sealedAt) throw new Error('VERSION_CONFLICT')
  return { draftVersion: Math.max(local?.draftVersion ?? 0, serverVersion) + 1, reuseLocal: false, sendDirect }
}
