import type { AntiCheatLogRequest } from './anti-cheat.types'
import type { AudioUploadAuthorization } from './official-exam.types'

export type TurnDraftStage =
  | 'RECORDED'
  | 'UPLOAD_AUTHORIZED'
  | 'AUDIO_UPLOADED'
  | 'ANSWER_SUBMITTED'

export interface OfflineSeal { key: string; elapsedMs: number; signature: string; followUpIndex?: number; parentSubmissionId?: string | null }

export interface TurnDraftMetadata {
  deviceId?: string
  seal?: OfflineSeal
  draftKey: string
  ticketId: string
  shiftId: string
  studentId: string
  questionId: string
  questionItemId?: string | null
  sectionId?: string | null
  structureSlotId?: string | null
  followUpIndex: number
  parentSubmissionId: string | null
  followUpPrompt: string | null
  initialVoiceTranscript: string | null
  transcriptWhisper: string
  timestampsWhisper: string | null
  timeSpentSeconds: number
  isManuallyEdited: boolean
  objectKey: string | null
  sha256: string | null
  sha256Base64?: string | null
  uploadAuthorization?: AudioUploadAuthorization | null
  recordingLeaseToken?: string | null
  expectedRecordingCount?: number
  deliveryStartedAt?: string
  queued?: boolean
  savedAtMs?: number
  reviewCount?: number
  selectedTakeNumber?: number
  stage: TurnDraftStage
  createdAt: string
  updatedAt: string
}

export interface PendingAntiCheatLogRecord {
  clientEventId: string
  ticketId: string
  createdAt: number
  request: AntiCheatLogRequest
}

export interface TurnDraft {
  metadata: TurnDraftMetadata
  audio: Blob
}

export interface LocalWritingDraft {
  seal?: OfflineSeal
  sealedAt?: string
  ticketId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  timeSpentSeconds: number
  contentHash: string
  updatedAt: string
}

export interface LocalMediaCacheEntry {
  ticketId: string
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  contentType: string
  data: ArrayBuffer
  cachedAt: string
}
