/** Evidence is deliberately separate from TurnDraft: it cannot be replayed as an answer. */
export interface RecordingCaptureMetadata {
  captureId: string
  /** Logical take before this capture. Legacy journals have no ordinal. */
  priorCount?: number
  replacesCaptureId?: string
  replacementIncidentId?: string
  /** Read compatibility for V3 journals written before the field rename. */
  grantedByIncidentId?: string
  ticketId: string
  studentId: string
  shiftId: string
  deviceId: string
  questionId: string
  questionItemId: string | null
  sectionId: string | null
  slotId: string | null
  followUpIndex: number
  parentSubmissionId: string | null
  followUpPrompt: string | null
  startedAtUtc: string
  mimeType: string
}

export interface RecordingEvidenceSummary {
  metadata: RecordingCaptureMetadata
  state: 'RECORDING' | 'STOPPED'
  lastChunkAtUtc?: string
  chunkCount: number
  disposition?: 'HANDED_OFF' | 'INVALID'
}

export interface RecordingCaptureWriter {
  readonly metadata: Readonly<RecordingCaptureMetadata>
  append: (chunk: Blob) => Promise<void>
  flush: () => Promise<void>
  stop: () => Promise<void>
  preserveInterrupted: () => Promise<void>
}

/** Persistence port; recording lifecycle code knows no IndexedDB/React/API client. */
export interface RecordingEvidenceRepository {
  createCapture: (metadata: RecordingCaptureMetadata) => Promise<RecordingCaptureWriter>
  listSummaries: (ticketId: string, deviceId: string) => Promise<RecordingEvidenceSummary[]>
}
