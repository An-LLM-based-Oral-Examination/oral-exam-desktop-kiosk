export type ByodConflictCode =
  | 'DEVICE_MISMATCH'
  | 'ACTIVE_SESSION_CONFLICT'
  | 'DEVICE_IN_USE_OTHER_TICKET'


export interface RecordingState {
  questionItemId: string | null
  selectedTakeNumber?: number
  isFinalized?: boolean
  takes?: { takeNumber: number; playbackUrl?: string | null }[]
  recordingCount: number
  playbackUrl?: string | null
}

export interface WorkstationExamQuestion {
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  recordingStates?: RecordingState[]
  questionId: string
  orderIndex: number
  title: string
  content: string
  bloomLevel: string
  difficulty: string
  imageUrl: string | null
  imageDescription: string | null
  structureSlotId?: string | null
  sectionId?: string | null
  sectionOrderIndex?: number
  slotOrderInSection?: number
  questionTypeCode?: string | null
  questionTypeName?: string | null
  maxPoints?: number
  inputMode?: ExamInputMode | null
  transcriptBufferSeconds?: number | null
  hasFollowUp?: boolean
  roleplayResponseMode?: RoleplayResponseMode
  roleplayFinished?: boolean
  maxFollowUpQuestions?: number
  archetypeCode?: QuestionArchetype
  gradingMode?: SlotGradingMode
  durationSeconds?: number | null
  prepSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  contextSourceSlotId?: string | null
  maxAudioPlays?: number | null
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  audioObjectKey?: string | null
  audioPresignedUrl?: string | null
  audioPresignedExpiresAt?: string | null
  authoringConfigJson?: string | null
  items?: KioskQuestionItem[]
  savedWritingDraft?: KioskWritingDraftState | null
  englishStt?: boolean
}

export type CheckInPhotoPolicy =
  | 'REQUIRED_WITH_PROCTOR_FALLBACK'
  | 'REQUIRED_PHOTO_ONLY'
  | 'DISABLED'

export type DirectCheckInVerificationStatus = 'NONE' | 'PENDING' | 'CONFIRMED'

export type ExamInputMode = 'VoiceOnly' | 'VoiceWithTranscriptEdit' | string

export type QuestionArchetype =
  | 'ORAL_STANDARD'
  | 'STIMULUS_MULTI_ORAL'
  | 'ORAL_CLOZE_READ_ALOUD'
  | 'TEXT_WRITING'
  | 'ORAL_REPRODUCTION'
  | 'AI_ROLEPLAY'
  | 'AUDIO_PROMPT_ORAL'

export type SlotGradingMode =
  | 'TRANSCRIPT_RUBRIC'
  | 'AUDIO_NATIVE_RUBRIC'
  | 'TEXT_RUBRIC'
  | 'CROSS_BLOCK_CHECK'

export type TicketSectionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'

export type SectionCompletionReason =
  | 'MANUAL_NEXT'
  | 'SECTION_TIMEOUT'
  | 'EXAM_SUBMITTED'
  | 'TICKET_LOCKED'

export interface KioskExamSection {
  sectionId: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  hasStrictSlotTimers?: boolean
  allowSlotCarryOver?: boolean
  questionIds: string[]
  slotIds?: string[]
}

export interface KioskSectionState {
  sectionStateId: string
  sectionId: string
  sectionOrderIndex: number
  status: TicketSectionStatus
  allocatedSeconds: number
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SectionCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
}

export type TicketSlotStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'

export type SlotCompletionReason =
  | 'MANUAL_NEXT'
  | 'SLOT_TIMEOUT'
  | 'SECTION_TIMEOUT'
  | 'EXAM_SUBMITTED'
  | 'TICKET_LOCKED'

export interface KioskSlotState {
  slotStateId: string
  sectionStateId: string
  slotId: string
  sectionId: string
  slotOrderInSection: number
  status: TicketSlotStatus
  allocatedSeconds: number | null
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SlotCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string | null
}

export interface KioskQuestionItem {
  id: string
  orderIndex: number
  promptText: string
  internalWeight: number
  promptTtsAudioKey: string | null
  promptTtsPresignedUrl: string | null
  promptTtsPresignedExpiresAt: string | null
  savedWritingDraft?: KioskWritingDraftState | null
}

export interface KioskWritingDraftState {
  submissionId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  savedAt: string
  isSubmitted?: boolean
  isFinalized?: boolean
}

export interface KioskMediaPreCacheItem {
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  downloadUrl: string
  expiresAt: string
}

export interface RecoveryClock {
  checkedInAt?: string | null
  recoveryMode?: string | null
  frozenRemainingSeconds?: number | null
  frozenRemainingSlotSeconds?: number | null
  shiftEndTimeUtc?: string | null
}

export interface StudentWorkstationTicket extends RecoveryClock {
  requiredKioskVersion?: string
  examConfigVersion?: string
  storageNamespace?: string | null
  resumeState?: string | null
  id: string
  shiftId: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  shiftStatus: string
  sessionTitle: string
  examDistributionMode?: 'SHARED_PER_SHIFT' | 'UNIQUE_PER_STUDENT' | 'LEGACY' | null
  courseCode?: string | null
  courseName?: string | null
  hasCheckInPhoto: boolean
  checkInPhotoCapturedAtUtc: string | null
  requireCheckInPhoto: boolean
  checkInPhotoPolicy: CheckInPhotoPolicy
  directCheckInVerificationStatus: DirectCheckInVerificationStatus
  directCheckInVerificationRequestedAtUtc: string | null
  directCheckInVerificationConfirmedAtUtc: string | null
  studentId: string
  seatNumber: number
  status: string
  examSetId: string | null
  examSetCode: string | null
  examCode?: string | null
  examInputMode: ExamInputMode | null
  transcriptBufferSeconds: number
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  serverTimeUtc: string
  questions: WorkstationExamQuestion[]
  isExamPublished?: boolean
  isKioskLocked?: boolean
  isSuspended?: boolean
  deviceId?: string | null
  deviceLockedAt?: string | null
  deviceUnlockCount?: number
  violationCount?: number
  maxViolations?: number
  lockThreshold?: number
  remainingStrikes?: number
  examAttemptType?: string | null
  followUps?: WorkstationFollowUpItem[]
  sessionSetId?: string | null
  compensatedSeconds?: number
  examStartedAt?: string | null
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  activeSectionId?: string | null
  sections?: KioskExamSection[]
  sectionStates?: KioskSectionState[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotState[]
  mediaPreCache?: KioskMediaPreCacheItem[]
  submittedQuestionItemIds?: string[]
}

export interface ExamTicketResponse {
  id: string
  shiftId: string
  studentId: string
  seatNumber: number
  ipAddress: string | null
  status: string
  checkedInAt: string
  hasCheckInPhoto: boolean
  checkInPhotoCapturedAtUtc: string | null
  requireCheckInPhoto: boolean
  checkInPhotoPolicy: CheckInPhotoPolicy
  directCheckInVerificationStatus: DirectCheckInVerificationStatus
  directCheckInVerificationRequestedAtUtc: string | null
  directCheckInVerificationConfirmedAtUtc: string | null
  examSetId: string | null
  examSetCode?: string | null
  examCode?: string | null
  activeSessionToken?: string | null
  deviceId?: string | null
  deviceLockedAt?: string | null
  deviceUnlockCount?: number
  sessionSetId?: string | null
  compensatedSeconds?: number
  examStartedAt?: string | null
  examDeadlineUtc?: string | null
  activeSectionId?: string | null
  sectionStates?: KioskSectionState[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotState[]
  mediaPreCache?: KioskMediaPreCacheItem[]
  autoSubmittedOnTimeout?: boolean
}

export interface StartExamTicketResponse {
  ticketId: string
  examStartedAt: string
  examDeadlineUtc: string | null
  activeSectionId: string | null
  activeSlotId: string | null
  activeSlotDeadlineUtc: string | null
  autoSubmittedOnTimeout: boolean
}

export interface TicketCheckInPhotoResponse {
  ticketId: string
  hasCheckInPhoto: boolean
  capturedAtUtc: string
  sha256: string
  previewUrl: string
  previewExpiresAtUtc: string
  contentType: string
  sizeBytes: number
}

export interface CheckInPhotoUrlResponse {
  ticketId: string
  previewUrl: string
  expiresAtUtc: string
  capturedAtUtc: string | null
  sha256: string | null
}

export interface DirectCheckInVerificationResponse {
  ticketId: string
  shiftId: string
  status: Exclude<DirectCheckInVerificationStatus, 'NONE'>
  reason: string
  requestedAtUtc: string
  confirmedByUserId: string | null
  confirmedAtUtc: string | null
  note: string | null
}

export type RoleplayResponseMode = 'TEXT_ONLY' | 'AUDIO_ONLY' | 'AUDIO_AND_TEXT'
export type RoleplayPlaybackState = 'NOT_PLAYED' | 'PLAYING' | 'COMPLETED'

export interface WorkstationFollowUpItem {
  retryAttempts?: number
  turnSubmittedAtUtc?: string | null
  roleplayFinished?: boolean
  roleplayResponseMode?: RoleplayResponseMode
  roleplayPlaybackState?: RoleplayPlaybackState
  followUpGenerationStatus?: string | null
  submissionId: string
  parentSubmissionId: string | null
  questionId: string
  followUpIndex: number
  followUpPrompt: string | null
  generatedFollowUpPrompt: string | null
  transcriptWhisper: string | null
  audioObjectKey: string | null
  audioHashSha256: string | null
  questionItemId: string | null
}

export interface OfficialExamTicketStateResponse extends RecoveryClock {
  resumeState?: string | null
  ticketId: string
  shiftId: string
  status: string
  examCode?: string | null
  isExamPublished: boolean
  isKioskLocked: boolean
  isSuspended?: boolean
  hasCheckInPhoto: boolean
  checkInPhotoCapturedAtUtc: string | null
  requireCheckInPhoto: boolean
  checkInPhotoPolicy: CheckInPhotoPolicy
  directCheckInVerificationStatus: DirectCheckInVerificationStatus
  directCheckInVerificationRequestedAtUtc: string | null
  directCheckInVerificationConfirmedAtUtc: string | null
  violationCount: number
  maxAllowedWindowBlurs: number
  windowBlurLockThreshold: number
  remainingStrikes: number
  serverUtcNow: string
  deviceId: string | null
  deviceLockedAt: string | null
  deviceUnlockCount: number
  followUps: WorkstationFollowUpItem[]
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  activeSectionId?: string | null
  activeSectionDeadlineUtc?: string | null
  activeSectionRemainingSeconds?: number | null
  sectionStates?: KioskSectionState[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotState[]
  mediaPreCache?: KioskMediaPreCacheItem[]
  submittedQuestionItemIds?: string[]
}

export interface KioskHeartbeatRequest {
  audioLevelDb?: number | null
  isFullscreen?: boolean | null
  displayCount?: number | null
  deviceId?: string | null
  kioskVersion?: string | null
}

export interface KioskHeartbeatResponse {
  ticketId: string
  shiftId: string
  ticketStatus: string
  shiftStatus: string
  serverUtcNow: string
  remainingShiftSeconds: number
  isLocked: boolean
  isSuspended?: boolean
  deviceUnlockRequired: boolean
  shouldTerminateExam: boolean
  notice: string | null
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  activeSectionId?: string | null
  activeSectionDeadlineUtc?: string | null
  activeSectionRemainingSeconds?: number | null
  sectionStates?: KioskSectionState[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotState[]
  allowMultipleDisplays?: boolean
  enableFocusMonitoring?: boolean
}

export interface KioskEnvironmentPolicy {
  shiftId: string
  allowMultipleDisplays: boolean
  enableKeyboardLockdown: boolean
  enableFocusMonitoring: boolean
}

export interface CompleteTicketSectionRequest {
  offlineCompletedAtUtc?: string
  reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT'
  confirmUnanswered: boolean
}

export interface CompleteTicketSectionResponse {
  ticketId: string
  completedSection: KioskSectionState
  nextSection: KioskSectionState | null
  unusedSecondsCarriedOver: number
  activeSectionId: string | null
  activeSlotId: string | null
  activeSlotDeadlineUtc: string | null
  activeSlotRemainingSeconds: number | null
  allSectionsFinished: boolean
  serverUtcNow: string
  sectionStates: KioskSectionState[]
  slotStates: KioskSlotState[]
}

export interface CompleteTicketSlotRequest {
  reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT'
  confirmUnanswered: boolean
}

export interface CompleteTicketSlotResponse {
  ticketId: string
  completedSlot: KioskSlotState
  nextSlot: KioskSlotState | null
  unusedSecondsCarriedOver: number
  activeSlotId: string | null
  activeSectionId: string | null
  allSlotsInSectionFinished: boolean
  serverUtcNow: string
  sectionStates: KioskSectionState[]
  slotStates: KioskSlotState[]
}

export interface OfflineAudioCounter {
  slotId: string
  audioPlayCount: number
  maxAudioPlays: number
  remainingAudioPlays: number
}

export interface OfflineAudioResponse {
  ticketId: string
  leaseId: string
  slots: OfflineAudioCounter[]
}

export interface ConsumeSlotAudioPlayResponse {
  ticketId: string
  slotId: string
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string
}

export interface SaveWritingDraftRequest {
  seal?: import('./offline-draft.types').OfflineSeal
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  timeSpentSeconds: number
  contentHash: string
}

export interface SaveWritingDraftResponse {
  submissionId: string
  ticketId: string
  questionId: string
  questionItemId: string | null
  draftVersion: number
  wordCount: number
  savedAt: string
  idempotentReplay: boolean
}

export interface RefreshMediaUrlsResponse {
  ticketId: string
  serverUtcNow: string
  mediaPreCache: KioskMediaPreCacheItem[]
}

export interface AudioUploadAuthorization {
  objectKey: string
  fileName: string
  uploadUrl: string
  expiresAt: string
  requiredHeaders: Record<string, string>
  recordingLeaseToken?: string | null
  recordingLeaseExpiresAtUtc?: string | null
}

export interface AudioSealResponse {
  ticketId: string
  objectKey: string
  sha256: string
  contentLength: number
  verifiedAt: string
}

export interface ExamAnswer {
  examQuestionId: string
  transcriptWhisper: string
  initialVoiceTranscript?: string | null
  isManuallyEdited?: boolean
  timestampsWhisper: string | null
  timeSpentSeconds: number
}

export interface SubmitQuestionAnswerRequest {
  seal?: import('./offline-draft.types').OfflineSeal
  localRecordingCount?: number
  confirmedTakeNumber?: number
  localTakeTimesUtc?: (string | null)[]
  followUpIndex: number
  parentSubmissionId: string | null
  questionItemId?: string | null
  audioObjectKey: string | null
  audioHashSha256: string | null
  initialVoiceTranscript: string | null
  transcriptWhisper: string
  timestampsWhisper: string | null
  timeSpentSeconds: number
  isManuallyEdited: boolean
  writtenAnswerText?: string | null
  draftVersion?: number | null
  recordingLeaseToken?: string | null
}

export interface SubmitQuestionAnswerResponse {
  retryAttempts?: number
  followUpGenerationStatus?: string | null
  submissionId: string
  ticketId: string
  questionId: string
  followUpIndex: number
  questionItemId?: string | null
  audioObjectKey: string | null
  audioHashSha256: string | null
  status: string
  recordingCount?: number
  playbackUrl?: string | null
  canRequestFollowUp: boolean
}

export type FollowUpOutcome = 'PROCESSING' | 'GENERATED' | 'NOT_REQUIRED' | 'SYSTEM_ERROR' | 'TIME_EXPIRED'

export interface OfficialExamNextFollowUpResponse {
  retryAttempts?: number
  roleplayPlaybackState?: RoleplayPlaybackState
  outcome?: FollowUpOutcome | null
  hasMoreFollowUp: boolean
  isProcessing: boolean
  followUpIndex: number
  maxFollowUpQuestions: number
  parentSubmissionId: string
  questionId: string
  followUpPrompt: string | null
}

export interface SubmitResponse {
  ticketId: string
  status: string
  submittedAt: string
  submissionCount: number
  isKioskLocked?: boolean
}

export interface SubmissionStatus {
  storageNamespace?: string | null
  examConfigVersion: string | null
  requiredAnswers: unknown
  ticketId: string
  status: string
  submittedAt: string | null
  totalSubmissions: number
  pendingSubmissions: number
  gradedSubmissions: number
  failedSubmissions: number
}
