import type { RecordingCaptureMetadata, RecordingCaptureWriter, RecordingEvidenceRepository } from '../types/recording-evidence.types'

type RecorderPort = Pick<MediaRecorder, 'state' | 'ondataavailable' | 'onstop' | 'onerror' | 'start' | 'stop'>

export interface EvidenceAudioRecorder {
  readonly captureId: string
  readonly answerScopeKey: string
  stop: () => Promise<Blob>
  interrupt: () => void
}

export interface StartEvidenceAudioRecorderOptions {
  stream: MediaStream
  metadata: RecordingCaptureMetadata
  repository: Pick<RecordingEvidenceRepository, 'createCapture'>
  canStart?: () => boolean
  onFailure?: () => void
  onStopped?: () => void
  createRecorder?: (stream: MediaStream, mimeType: string) => RecorderPort
  stopTimeoutMs?: number
}

export const RECORDING_EVIDENCE_FAILURE_MESSAGE =
  'Bản ghi đã bị gián đoạn hoặc chưa lưu đầy đủ trên máy. Phần đã lưu được giữ làm bằng chứng, không tự nộp; hãy báo Giám thị.'

export function recordingAnswerScopeKey(scope: Pick<RecordingCaptureMetadata,
  'ticketId' | 'questionId' | 'questionItemId' | 'sectionId' | 'slotId' | 'followUpIndex'>): string {
  return JSON.stringify([scope.ticketId, scope.questionId, scope.questionItemId, scope.sectionId, scope.slotId, scope.followUpIndex])
}

/** Coordinates media and persistence only. No API client, submission queue, React state or retake permission. */
export async function startEvidenceAudioRecorder({
  stream, metadata, repository, canStart = () => true, onFailure, onStopped,
  createRecorder = (source, mimeType) => new MediaRecorder(source, { mimeType }), stopTimeoutMs = 2_000,
}: StartEvidenceAudioRecorderOptions): Promise<EvidenceAudioRecorder> {
  const scope = Object.freeze({ ...metadata })
  // Persist the manifest before capturing the first byte; a failed local store must not be bypassed.
  let writer: RecordingCaptureWriter
  try { writer = await repository.createCapture(scope) } catch {
    throw new Error('Chưa thể tạo bản lưu ghi âm trên máy. Chưa bắt đầu thu âm; hãy thử lại hoặc báo Giám thị.')
  }
  if (!canStart()) throw new Error('Câu hỏi đã chuyển trước khi bắt đầu ghi âm. Vui lòng kiểm tra câu hiện tại.')
  const recorder = createRecorder(stream, scope.mimeType)
  const chunks: Blob[] = []
  let interrupted = false
  let stopRequested = false
  let finished = false
  let settled = false
  let stopTimer: ReturnType<typeof setTimeout> | undefined
  let failureReported = false
  let resolveResult!: (blob: Blob) => void
  let rejectResult!: (error: Error) => void
  const result = new Promise<Blob>((resolve, reject) => { resolveResult = resolve; rejectResult = reject })
  void result.catch(() => undefined)

  const reportFailure = () => {
    interrupted = true
    if (!failureReported) { failureReported = true; onFailure?.() }
  }
  const finish = async () => {
    if (finished) return
    finished = true
    if (stopTimer !== undefined) clearTimeout(stopTimer)
    if (!stopRequested) interrupted = true
    try {
      // MediaRecorder fires final dataavailable before stop. The FIFO writer must commit it first.
      await writer.flush()
      if (interrupted) throw new Error(RECORDING_EVIDENCE_FAILURE_MESSAGE)
      await writer.stop()
      if (interrupted) throw new Error(RECORDING_EVIDENCE_FAILURE_MESSAGE)
      settled = true
      resolveResult(new Blob(chunks, { type: scope.mimeType }))
    } catch {
      reportFailure()
      // An interrupt may arrive while the STOPPED manifest is committing.
      // Restore its evidence-only marker before publishing the rejected result.
      try { await writer.preserveInterrupted() } catch { /* Preserve existing records if storage failed. */ }
      settled = true
      rejectResult(new Error(RECORDING_EVIDENCE_FAILURE_MESSAGE))
    } finally { onStopped?.() }
  }
  const requestStop = () => {
    if (finished) return
    if (stopTimer === undefined) {
      stopTimer = setTimeout(() => { reportFailure(); void finish() }, stopTimeoutMs)
    }
    if (recorder.state === 'inactive') {
      // Without the final stop event a truncated buffer must never become an ordinary answer.
      reportFailure()
      void finish()
      return
    }
    try { recorder.stop() } catch { reportFailure(); void finish() }
  }
  recorder.ondataavailable = (event) => {
    if (!event.data.size) return
    chunks.push(event.data)
    void writer.append(event.data).catch(() => { reportFailure(); requestStop() })
  }
  recorder.onstop = () => { void finish() }
  recorder.onerror = () => { reportFailure(); requestStop() }
  try {
    recorder.start(250)
  } catch {
    reportFailure()
    void finish()
    throw new Error(RECORDING_EVIDENCE_FAILURE_MESSAGE)
  }
  return {
    captureId: writer.metadata.captureId,
    answerScopeKey: recordingAnswerScopeKey(scope),
    stop() {
      if (!stopRequested && !finished) { stopRequested = true; requestStop() }
      return result
    },
    interrupt() {
      if (settled) return
      interrupted = true
      requestStop()
    },
  }
}
