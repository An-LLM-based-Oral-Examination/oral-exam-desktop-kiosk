export type ByodConflictCode =
  | 'DEVICE_MISMATCH'
  | 'ACTIVE_SESSION_CONFLICT'
  | 'DEVICE_IN_USE_OTHER_TICKET'


export interface WorkstationExamQuestion {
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
  questionTypeName?: string | null
  maxPoints?: number
  inputMode?: ExamInputMode | null
  transcriptBufferSeconds?: number | null
  hasFollowUp?: boolean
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
}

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
}

export interface KioskWritingDraftState {
  submissionId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  savedAt: string
}

export interface KioskMediaPreCacheItem {
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  downloadUrl: string
  expiresAt: string
}

export interface StudentWorkstationTicket {
  id: string
  shiftId: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  shiftStatus: string
  sessionTitle: string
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
  examSetId: string | null
  examSetCode?: string | null
  examCode?: string | null
  activeSessionToken?: string | null
  deviceId?: string | null
  deviceLockedAt?: string | null
  deviceUnlockCount?: number
  sessionSetId?: string | null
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

export interface WorkstationFollowUpItem {
  submissionId: string
  parentSubmissionId: string | null
  questionId: string
  followUpIndex: number
  followUpPrompt: string | null
  generatedFollowUpPrompt: string | null
  transcriptWhisper: string | null
  audioObjectKey: string | null
  audioHashSha256: string | null
}

export interface OfficialExamTicketStateResponse {
  ticketId: string
  shiftId: string
  status: string
  examCode?: string | null
  isExamPublished: boolean
  isKioskLocked: boolean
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
}

export interface CompleteTicketSectionRequest {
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

export interface ConsumeSlotAudioPlayResponse {
  ticketId: string
  slotId: string
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string
}

export interface SaveWritingDraftRequest {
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
}

export interface SubmitQuestionAnswerResponse {
  submissionId: string
  ticketId: string
  questionId: string
  followUpIndex: number
  questionItemId?: string | null
  audioObjectKey: string | null
  audioHashSha256: string | null
  status: string
  canRequestFollowUp: boolean
}

export interface OfficialExamNextFollowUpResponse {
  hasMoreFollowUp: boolean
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
  ticketId: string
  status: string
  submittedAt: string | null
  totalSubmissions: number
  pendingSubmissions: number
  gradedSubmissions: number
  failedSubmissions: number
}
