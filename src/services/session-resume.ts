import type { ApiClient, RecoveryIncident, RecoveryReport } from './api'
import type { RecordingEvidenceSummary } from '../types/recording-evidence.types'

class ResumeProtocolError extends Error {}

export type ResumeView = 'retry' | 'ready' | 'reporting' | 'waiting' | 'forwarded' | 'blocked' | 'offline' | 'restoring'

export function latestInterruption(entries: RecordingEvidenceSummary[]) {
  const replaced = new Set(entries.map(e => e.metadata.replacesCaptureId))
  return entries.filter(e => !e.disposition && !replaced.has(e.metadata.captureId) && e.state === 'RECORDING')
    .sort((a, b) => Date.parse(b.metadata.startedAtUtc) - Date.parse(a.metadata.startedAtUtc))[0]
}

export function replacementForInterruption(report: RecoveryReport | undefined, entry: RecordingEvidenceSummary | undefined) {
  if (report?.resumeState !== 'ACTIVE' || !entry || entry.disposition || entry.state !== 'RECORDING' || report?.ticketId !== entry.metadata.ticketId) return
  return report.incidents.find(i =>
    i.captureId === entry.metadata.captureId && i.questionId === entry.metadata.questionId &&
    (i.questionItemId ?? null) === (entry.metadata.questionItemId ?? null) &&
    i.kind === 'SESSION_INTERRUPTED' && i.status === 'RESUMED' && i.canReplaceInterruptedRecording === true,
  )?.id
}

// Reuse the same report ID after a lost response. Poll serially so an older HOLD cannot overtake approval.
export async function awaitResume(
  client: Pick<ApiClient, 'reportRecovery' | 'resumeTicket'>, ticketId: string, pending: number,
  incident: RecoveryIncident | undefined, current: () => boolean, show: (state: ResumeView) => void,
  delay = () => new Promise<void>(resolve => setTimeout(resolve, 3000)),
  accept?: (incidentId: string) => boolean,
  onSnapshot?: (report: RecoveryReport) => void,
): Promise<RecoveryReport | undefined> {
  let sent = false
  let requested: string | undefined
  show('reporting')
  while (current()) {
    try {
      const report = requested ? await client.resumeTicket(ticketId, requested)
        : await client.reportRecovery(ticketId, pending, sent ? undefined : incident)
      if (!current()) return
      if (report.ticketId !== ticketId || !report.resumeState) throw new ResumeProtocolError('Invalid resume response')
      onSnapshot?.(report)
      sent = true
      if (report.resumeState === 'BLOCKED') {
        show('blocked')
        return
      }
      if (report.resumeState === 'ACTIVE' || report.resumeState === 'SYNC_ONLY' || report.resumeState === 'SEALED_SYNC') return report
      if (report.resumeState === 'RESUME_READY' && report.resumeIncidentId && !requested) {
        if (accept && !accept(report.resumeIncidentId)) {
          show('ready')
          await delay()
          continue
        }
        requested = report.resumeIncidentId
        show('restoring')
        continue
      }
      if (report.resumeState !== 'HOLD') throw new ResumeProtocolError('Unexpected resume state')
      show(report.incidents.some(i => i.id === report.resumeIncidentId && i.status === 'FORWARDED') ? 'forwarded' : 'waiting')
    } catch (error) {
      if (!current()) return
      if (error instanceof Error && (error instanceof ResumeProtocolError || ('status' in error && Number(error.status) >= 400 && Number(error.status) < 500))) throw error
      show('offline')
    }
    await delay()
  }
}
