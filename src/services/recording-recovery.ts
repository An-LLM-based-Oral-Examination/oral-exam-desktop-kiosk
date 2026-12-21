import type { RecordingEvidenceSummary } from '../types/recording-evidence.types'
import { evaluateAudioCapture } from '../utils/audio-guard'
import { recordingAnswerScopeKey } from './evidence-audio-recorder'
import { listRecordingEvidenceSummaries, loadRecordingCaptures } from './recording-journal'

export interface RecoveredAudio {
  captureId: string
  audio: Blob
  durationMs: number
}

export function resolveCaptureRecovery(summaries: RecordingEvidenceSummary[], scope: string, count: number, max: number) {
  const matching = summaries.filter(s => recordingAnswerScopeKey(s.metadata) === scope)
  const replaced = new Set(matching.map(s => s.metadata.replacesCaptureId))
  // Each interruption consumes one opportunity unless the replacement explicitly used a grant.
  const spent = matching.filter(s => s.metadata.replacesCaptureId && !s.metadata.grantedByIncidentId).length
  const candidate = matching
    .filter(s => !s.disposition && !replaced.has(s.metadata.captureId) && s.metadata.priorCount === count)
    .sort((a,b) => Date.parse(b.metadata.startedAtUtc) - Date.parse(a.metadata.startedAtUtc))[0]
  // An interrupted attempt replaced with a normal turn can be refunded once.
  const usedGrants = new Set(matching.flatMap(s => [s.metadata.refundedCaptureId, s.metadata.grantedByIncidentId].filter(Boolean)))
  const refund = matching.find(s => s.state === 'RECORDING' && !usedGrants.has(s.metadata.captureId) &&
    matching.some(next => next.metadata.replacesCaptureId === s.metadata.captureId && !next.metadata.grantedByIncidentId))
  return {
    scope, count, refund,
    candidate,
    remaining: Math.max(0, max - count - spent - Number(Boolean(candidate))),
  }
}

export async function checkRecordingRecovery(ticketId: string, deviceId: string, scope: string, count: number, max: number) {
  return resolveCaptureRecovery(await listRecordingEvidenceSummaries(ticketId, deviceId), scope, count, max)
}

/** A contiguous encrypted prefix alone does not establish that Chromium can decode speech. */
export async function decodeRecoveredAudio(summary: RecordingEvidenceSummary, singleWord = false): Promise<RecoveredAudio | null> {
  const { ticketId, deviceId, captureId } = summary.metadata
  const [capture] = await loadRecordingCaptures(ticketId, deviceId, captureId)
  if (!capture || capture.disposition || !capture.audio.size || capture.chunkCount !== summary.chunkCount ||
      recordingAnswerScopeKey(capture.metadata) !== recordingAnswerScopeKey(summary.metadata)) return null
  const buffer = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await capture.audio.arrayBuffer())
  const samples = buffer.getChannelData(0)
  let peak = 0
  for (let offset = 0; offset < samples.length; offset += 1024) {
    let sum = 0
    const end = Math.min(offset + 1024, samples.length)
    for (let i = offset; i < end; i++) sum += samples[i] ** 2
    peak = Math.max(peak, Math.round(100 + 20 * Math.log10(Math.sqrt(sum / (end - offset)))))
  }
  const durationMs = buffer.duration * 1000
  return evaluateAudioCapture(durationMs, peak, singleWord) ? null : { audio: capture.audio, captureId, durationMs }
}
