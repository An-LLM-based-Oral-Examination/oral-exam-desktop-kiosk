import { reconcileSubmission, recordAnswerReceipt, pruneSubmissionReceipts } from './services/submission-receipts'
import type { RecoveryReport, RecoveryIncident } from './services/api'
import { persistParts, restoreParts, rememberFinal, readFinal, clearFinal, finalRetryMs, verifyFinalDelivery } from './services/section-journal'
import { KeyedQueue, manualAdvance, scheduledAdvance, resolveWritingSnapshot, writingDelivery } from './services/loss-prevention'
import { WritingTimeTracker } from './utils/writing-history'
import { ExamLanguageContext, examLanguage, examText } from './i18n/exam'
import { translateExamMessage } from './i18n/messages'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SectionAnnotationProvider } from './features/reading-annotation'
import { PausedPlaybackContext, releaseAudio } from './components/QuestionStimulusPanel'
import type { FormEvent } from 'react'
import { followUpCompletionNotice } from './utils/follow-up-status'
import { useRoleplaySession } from './hooks/useRoleplaySession'
import { createMicrophoneSignalTracker, watchMicrophone } from './utils/microphone-test'
import { getSlotRemainingSeconds } from './utils/slot-clock'
import { useAntiCheatMonitor } from './hooks/useAntiCheatMonitor'
import { useKioskHeartbeat } from './hooks/useKioskHeartbeat'
import { useKioskRuntime } from './hooks/useKioskRuntime'
import { BlockedScreen } from './screens/BlockedScreen'
import { DialogTransition } from './components/DialogTransition'
import { ExamScreen } from './screens/ExamScreen'
import { LobbyScreen } from './screens/LobbyScreen'
import { PreCheckScreen } from './screens/PreCheckScreen'
import { SignInScreen } from './screens/SignInScreen'
import { SubmittedScreen } from './screens/SubmittedScreen'
import { WaitingTicketScreen } from './screens/WaitingTicketScreen'
import {
  ApiClient,
  ApiProblemError,
  classifyByodConflict,
  describeKioskUpgradeRequired,
  describeByodConflict,
  isAudioPlayLimitExceededError,
  isSectionLockedError,
  isSlotLockedError,
  isSubmissionAlreadyExistsError,
  isKioskUpgradeRequiredError,
  VersionUnavailable, deliveryDecision, deliveryIssue, writingIssue,
  isTicketLockedError,
  isTicketNotInProgressError,
  isValidKioskDeviceId,
} from './services/api'
import {
  buildTurnDraftKey,
  buildWritingDraftKey,
  clearTicketAntiCheatLogs,
  checkLocalStorage,
  deleteTurnDraft,
  deleteWritingDraft,
  loadWritingDraft,
  loadTicketWritingDrafts,
  loadPendingAntiCheatLogs,
  loadTicketTurnDrafts, queueExpiredTakes, archiveUnconfirmedTakes, invalidExpiredTakes, isUnconfirmedTake, pendingRecoveryData,
  chooseLocalTake, hasSealedExpiredTake, ownsRecording,
  savePendingAntiCheatLog,
  saveTurnDraft,
  saveWritingDraft,
} from './services/offline-draft'
import {
  executeTurnUploadAndSubmit,
  flushPendingAntiCheatLogsQueue,
  flushPendingTurnDraftsQueue,
} from './services/turn-sync'
import { createCachedMediaObjectUrl, ensurePrivateMediaCached, loadCachedMediaBlob } from './services/media-cache'
import { mayPlayOffline, OfflineAudio } from './services/offline-audio'
import type { OfflineAudioCounter } from './types/official-exam.types'
import { startEvidenceAudioRecorder, recordingAnswerScopeKey, RECORDING_EVIDENCE_FAILURE_MESSAGE } from './services/evidence-audio-recorder'
import type { EvidenceAudioRecorder } from './services/evidence-audio-recorder'
import { awaitResume, latestInterruption, replacementForInterruption, type ResumeView } from './services/session-resume'
import { RecordingRecoveryPanel } from './components/RecordingRecoveryPanel'
import { checkRecordingRecovery, decodeRecoveredAudio, type RecoveredAudio } from './services/recording-recovery'
import { markCaptureDisposition, recordingEvidenceRepository } from './services/recording-journal'
import { activateTicketStorage } from './services/storage-scope'
import type {
  ActiveFollowUpState,
  BlockReason,
  ScreenId,
} from './types/kiosk.types'
import type { AntiCheatSeverity } from './types/anti-cheat.types'
import type {
  ByodConflictCode,
  KioskHeartbeatResponse,
  KioskQuestionItem,
  OfficialExamTicketStateResponse,
  StartExamTicketResponse,
  StudentWorkstationTicket,
  WorkstationFollowUpItem,
} from './types/official-exam.types'
import type { SessionRevokedEvent } from './types/auth.types'
import { describeAudioGuardFailure, evaluateAudioCapture, isPromptEcho } from './utils/audio-guard'
import { REQUIRED_RECORDING_MIME_TYPE, supportsRequiredRecordingFormat } from './utils/audio-format'
import {
  resolveEffectiveSlotMaxAudioPlays,
  resolveItemPromptAudio,
  shouldConsumeSlotAudioPlay,
} from './utils/audio-playback'
import { retryOnce, sha256HexAndBase64 } from './utils/crypto'
import { errorMessage, isStudentRole, normalizeShiftStatus } from './utils/formatters'
import { recordingPolicy, type RecordedTake } from './utils/recording-policy'
import { isTimedRoleplay, presentationKind, resolveQuestionPolicy } from './utils/question-policy'
import { restoredReply } from './utils/roleplay-turn'
import { flushRoleplayDecisions, roleplayDecision, sealExpiredRoleplays } from './services/roleplay-journal'
import {
  canRequestFollowUpForActiveScope,
  getFollowUpWaitBudgetMs,
  firstQuestionIndexForActiveScope,
  firstQuestionIndexForSection,
  getActiveSectionState,
  getExamDeadlineMs, frozenClock, shiftEnd,
  recordingDeadline,
  getExamRemainingSeconds,
  getSectionRemainingSeconds,
  hasSectionRuntime,
  isStrictSlotTimersSection,
  isWritingDraftFinalized,
  mergeSectionRuntime,
  resolveCompletedMainQuestionIds,
  resolveFirstUnsubmittedQuestionItemId,
} from './utils/section-runtime'
import { evaluateTranscriptEdit } from './utils/transcript-diff'
import { toStudentMessage } from './utils/student-message'
import { createMonotonicServerClock } from './utils/server-clock'
import { attendanceExpired, canCheckInAt, needsLateApproval } from './utils/exam-window'

const DEFAULT_WINDOW_BLUR_LOCK_THRESHOLD = 4

const submittedStatuses = new Set(['SUBMITTED', 'AI_GRADED', 'PUBLISHED'])
const isDisciplinaryOrAuditedStatus = (status: string): boolean => status === 'LOCKED' || status === 'AUDITED'
const isTerminalTicketStatus = (status: string): boolean =>
  submittedStatuses.has(status) || isDisciplinaryOrAuditedStatus(status)
const LIVE_MIC_WINDOW_MS = 4_000
const FOLLOW_UP_POLL_INTERVAL_MS = 1_000
function isTransientFollowUpFailure(error: unknown) {
  return error instanceof ApiProblemError
    ? [0, 408, 429, 500, 502, 503, 504].includes(error.status)
    : error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
}

function hasLiveAudioTrack(stream: MediaStream | null | undefined): stream is MediaStream {
  return Boolean(
    stream &&
      stream
        .getAudioTracks()
        .some((track) => track.readyState === 'live' || track.readyState === undefined),
  )
}

const MIC_LOW_SENTENCE_REGEX =
  /Tín hiệu micro quá nhỏ hoặc đang bị tắt tiếng \(MICROPHONE_LOW_SIGNAL\)\. Vui lòng kiểm tra lại thiết bị thu âm\./gi

function isMicLowNotice(message: string): boolean {
  const upper = message.toUpperCase()
  const lower = message.toLowerCase()
  return (
    upper.includes('MICROPHONE_LOW_SIGNAL') ||
    lower.includes('tín hiệu micro') ||
    lower.includes('micro yếu') ||
    lower.includes('âm lượng micro')
  )
}

function splitHeartbeatNotice(message: string): {
  hasMicLow: boolean
  nonMicNotice: string
} {
  const trimmed = message.trim()
  const hasMicLow = isMicLowNotice(trimmed)
  if (!hasMicLow) {
    return { hasMicLow: false, nonMicNotice: trimmed }
  }
  const stripped = trimmed.replace(MIC_LOW_SENTENCE_REGEX, '').replace(/\s{2,}/g, ' ').trim()
  if (stripped !== trimmed) {
    return { hasMicLow: true, nonMicNotice: stripped }
  }
  const hasNonMicWarning = /\b(MULTI_MONITOR|FULLSCREEN_EXIT)\b/i.test(trimmed)
  return {
    hasMicLow: true,
    nonMicNotice: hasNonMicWarning ? trimmed : '',
  }
}

function resolveBlurThreshold(value?: number): number {
  return value !== undefined && Number.isSafeInteger(value) && value > 1 ? value : DEFAULT_WINDOW_BLUR_LOCK_THRESHOLD
}

function formatBlurWarningMessage(currentBlurCount: number, lockThreshold: number): string {
  const safeThreshold = Math.max(2, lockThreshold)
  const maxAllowed = safeThreshold - 1
  const remaining = Math.max(0, safeThreshold - currentBlurCount)
  if (remaining <= 1) {
    return `Cảnh báo mất tiêu điểm cuối cùng (${currentBlurCount}/${maxAllowed}): Rời cửa sổ thêm 1 lần nữa hệ thống sẽ tự động khóa vé thi.`
  }
  return `Cảnh báo mất tiêu điểm (${currentBlurCount}/${maxAllowed}): Cửa sổ làm bài vừa mất tiêu điểm. Còn ${remaining} lần nữa (chạm lần thứ ${safeThreshold}) hệ thống sẽ tự động khóa vé.`
}

function resolvePendingFollowUpsFromState(
  state: OfficialExamTicketStateResponse,
  ticket: StudentWorkstationTicket,
): Map<string, ActiveFollowUpState> {
  const pending = new Map<string, ActiveFollowUpState>()

  const byQuestion = new Map<string, typeof state.followUps>()
  for (const item of state.followUps) {
    const list = byQuestion.get(item.questionId) ?? []
    list.push(item)
    byQuestion.set(item.questionId, list)
  }

  for (const [questionId, items] of byQuestion.entries()) {
    const question = ticket.questions.find((candidate) => candidate.questionId === questionId)
    if (!question || (ticket.activeSectionId && question.sectionId !== ticket.activeSectionId)) continue
    const policy = resolveQuestionPolicy(question, ticket)
    if (!policy.hasFollowUp || policy.maxFollowUpQuestions <= 0) continue
    const sorted = [...items].sort((a, b) => a.followUpIndex - b.followUpIndex)
    const latest = sorted[sorted.length - 1]
    if (isTimedRoleplay(question)) {
      if (ticket.activeSlotId && question.structureSlotId !== ticket.activeSlotId) continue
      const reply = restoredReply(question, latest)
      if (reply) pending.set(questionId, reply)
      continue
    }
    if (
      latest &&
      latest.generatedFollowUpPrompt &&
      latest.followUpIndex < policy.maxFollowUpQuestions
    ) {
      pending.set(questionId, {
        questionId,
        parentSubmissionId: latest.submissionId,
        followUpIndex: latest.followUpIndex + 1,
        maxFollowUpQuestions: policy.maxFollowUpQuestions,
        prompt: latest.generatedFollowUpPrompt,
      })
    }
  }

  return pending
}

function isPermanentIncidentRejection(error: unknown): boolean {
  if (!(error instanceof ApiProblemError)) return false
  if (error.status === 400 || error.status === 422 || error.status === 404) return true
  if (error.status !== 409) return false
  if (classifyByodConflict(error) || isTicketLockedError(error) || isTicketNotInProgressError(error)) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return (
    combined.includes('ANSWER_FINALIZED') ||
    combined.includes('SYNC_WINDOW_ACTIVE') ||
    combined.includes('INCIDENT_CONFLICT') ||
    combined.includes('SESSION_WORKFLOW_REQUIRED')
  )
}

function App() {
  const { runtimeInfo, runtimeReady, runtimeError, syncDeviceId, retryRuntimeInit } = useKioskRuntime()
  const [apiConnected, setApiConnected] = useState(true)
  const onResumeRequired = useRef<(id: string) => void>(() => {})
  const apiClient = useMemo(
    () =>
      new ApiClient({
        baseUrl: runtimeInfo.apiBaseUrl,
        onConnectivity: setApiConnected,
        onResumeRequired: id => onResumeRequired.current(id),
        kioskVersion: runtimeInfo.kioskVersion,
      }),
    [runtimeInfo.apiBaseUrl, runtimeInfo.kioskVersion],
  )

  const syncClientDeviceId = useCallback(
    (candidateDeviceId: string | null | undefined) => {
      if (!candidateDeviceId || !isValidKioskDeviceId(candidateDeviceId)) return
      if (apiClient.getKioskSessionToken()) return
      if (apiClient.getDeviceId() !== candidateDeviceId) {
        apiClient.setDeviceId(candidateDeviceId)
      }
      syncDeviceId(candidateDeviceId)
    },
    [apiClient, syncDeviceId],
  )

  useEffect(() => {
    if (runtimeInfo.deviceId && isValidKioskDeviceId(runtimeInfo.deviceId) && !apiClient.getKioskSessionToken()) {
      apiClient.setDeviceId(runtimeInfo.deviceId)
    }
  }, [apiClient, runtimeInfo.deviceId])

  const [screen, setScreen] = useState<ScreenId>('sign-in')
  const [ticket, setTicket] = useState<StudentWorkstationTicket | null>(null)
  useEffect(() => {
    if (!ticket?.id) return
    if (screen === 'submitted') {
      void window.kioskApi?.interruptionEvidence?.(ticket.id, 'clear').catch(() => undefined)
    } else if (screen === 'exam' && ticket.resumeState === 'ACTIVE') {
      void window.kioskApi?.interruptionEvidence?.(ticket.id, 'arm').catch(() => undefined)
    }
  }, [screen, ticket?.id, ticket?.resumeState])
  const [completedMainIds, setCompletedMainIds] = useState<string[]>([])
  const [submittedQuestionItemIds, setSubmittedQuestionItemIds] = useState<string[]>([])
  const [submittedItemAnswers, setSubmittedItemAnswers] = useState<Record<string, string>>({})
  const [questionIndex, setQuestionIndex] = useState(0)
  const [activeQuestionItemId, setActiveQuestionItemId] = useState<string | null>(null)
  const [finalizingWriting, setFinalizingWriting] = useState(false)
  const [activeFollowUp, setActiveFollowUp] = useState<ActiveFollowUpState | null>(null)
  const [generatingFollowUp, setGeneratingFollowUp] = useState(false)
  const [initialTranscript, setInitialTranscript] = useState('')
  const [transcriptDraft, setTranscriptDraft] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [studentName, setStudentName] = useState('')
  const [studentCode, setStudentCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [securityWarning, setSecurityWarning] = useState('')
  const [error, setError] = useState('')
  const [microphoneReady, setMicrophoneReady] = useState(false)
  const [audioDevices, setAudioDevices] = useState<Array<{ deviceId: string; label: string }>>([])
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState('')
  const [testingMic, setTestingMic] = useState(false)
  const [, setMicTestSeconds] = useState(0)
  const [micLevel, setMicLevel] = useState(0)
  const noiseFloor = useRef(0.003)
  const [speakerTestSeconds, setSpeakerTestSeconds] = useState(0)
  const [testingSpeaker, setTestingSpeaker] = useState(false)
  const [securitySnapshot, setSecuritySnapshot] = useState<KioskSecuritySnapshot | null>(null)
  const [allowMultipleDisplays, setAllowMultipleDisplays] = useState(false)
  const [enableKeyboardLockdown, setEnableKeyboardLockdown] = useState(true)
  const enableKeyboardLockdownRef = useRef(true)
  const [enableFocusMonitoring, setEnableFocusMonitoring] = useState(true)
  const enableFocusMonitoringRef = useRef(true)
  const [scanningEnvironment, setScanningEnvironment] = useState(false)
  const [blurCount, setBlurCount] = useState(0)
  const [focusShieldActive, setFocusShieldActive] = useState(false)
  const [blockReason, setBlockReason] = useState<BlockReason>('ANTI_CHEAT')
  const [blockDetail, setBlockDetail] = useState('')
  const [checkingBlockStatus, setCheckingBlockStatus] = useState(false)
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [questionStartedAt, setQuestionStartedAt] = useState<number | null>(null)
  const [recording, setRecording] = useState(false)
  const [recordingElapsedSeconds, setRecordingElapsedSeconds] = useState(0)
  const [transcribing, setTranscribing] = useState(false)
  const [transcriptReviewPending, setTranscriptReviewPending] = useState(false)
  const [transcriptBufferRemaining, setTranscriptBufferRemaining] = useState(0)
  const [pendingTurnDraftsCount, setPendingTurnDraftsCount] = useState(0)
  const [refreshingLobbyTicket, setRefreshingLobbyTicket] = useState(false)
  const [mediaCacheState, setMediaCacheState] = useState<'idle' | 'caching' | 'ready' | 'error'>('idle')
  const [mediaCacheRetryToken, setMediaCacheRetryToken] = useState(0)
  const [isExitPending, setIsExitPending] = useState(false)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  const [apiHealth, setApiHealth] = useState<'checking' | 'online' | 'offline'>('checking')
  const [showEmergencyExit, setShowEmergencyExit] = useState(false)
  const [emergencyExitChallenge, setEmergencyExitChallenge] = useState('')
  const [emergencyExitPending, setEmergencyExitPending] = useState(false)

  useEffect(() => {
    // The server withholds signed media until Start. Never gate Start on those URLs.
    if ((screen !== 'exam' && screen !== 'lobby') || !ticket?.examStartedAt ||
        (ticket.resumeState && ticket.resumeState !== 'ACTIVE') || ticket.isExamPublished === false || !ticket.questions.length) {
      setMediaCacheState('idle')
      return
    }
    if (screen === 'exam' && (!isOnline || !apiConnected)) return
    let cancelled = false
    setMediaCacheState('caching')
    const run = async () => {
      const media = ticket.mediaPreCache ?? []
      const keys = new Set(ticket.questions.flatMap(q => [q.audioObjectKey, ...(q.items ?? []).map(i => i.promptTtsAudioKey)])
        .filter((key): key is string => !!key))
      let refresh = false
      try {
        await ensurePrivateMediaCached(ticket.id, media)
      } catch (cacheError) {
        const status = Number((cacheError as { status?: unknown })?.status ?? 0)
        if (status !== 401 && status !== 403) throw cacheError
        refresh = true
      }
      // Keep all usable media even if the server supplied only part of the manifest.
      for (const key of keys) {
        if (!media.some(item => item.objectKey === key) && !await loadCachedMediaBlob(ticket.id, key)) refresh = true
      }
      if (refresh && !cancelled) {
        const refreshed = await apiClient.refreshMediaUrls(ticket.id)
        if (cancelled) return
        await ensurePrivateMediaCached(ticket.id, refreshed.mediaPreCache)
        for (const key of keys) {
          if (!await loadCachedMediaBlob(ticket.id, key)) throw new Error('Chưa có dữ liệu âm thanh của đề thi.')
        }
      }
      if (!cancelled) setMediaCacheState('ready')
    }
    void run().catch((cacheError) => {
      if (cancelled) return
      setMediaCacheState('error')
      if (screen === 'exam') return // The active player retries on demand without interrupting another task.
      if (cacheError instanceof Error && cacheError.name === 'AbortError') return
      setError(t('Chưa tải được âm thanh. Vui lòng thử lại.', 'Audio is unavailable. Please try again.'))
    })
    return () => { cancelled = true }
  }, [apiClient, screen, ticket?.id, ticket?.examStartedAt, ticket?.resumeState, ticket?.isExamPublished, ticket?.questions.length, ticket?.mediaPreCache, mediaCacheRetryToken, isOnline, apiConnected])

  const sectionSession = useMemo(() => ({
    paused: new Map<string, HTMLAudioElement>(),

  }), [screen, ticket?.id, ticket?.activeSectionId])
  useEffect(() => () => {
    // Child cleanup detaches the player before the section releases its URLs.
    queueMicrotask(() => {
      sectionSession.paused.forEach(releaseAudio)
      sectionSession.paused.clear()
    })
  }, [sectionSession])
  const [takes, setTakes] = useState<Record<string, RecordedTake>>({})
  const activeTakeKey = ticket && ticket.questions[questionIndex]
    ? buildTurnDraftKey(ticket.id, ticket.questions[questionIndex].questionId, activeFollowUp?.followUpIndex ?? 0, activeQuestionItemId)
    : ''
  const activeTake = takes[activeTakeKey]
  const conversation = useRoleplaySession(ticket, questionIndex, isOnline && apiConnected, activeFollowUp?.followUpIndex)
  const connectedRef = useRef(isOnline && apiConnected)
  useEffect(() => { connectedRef.current = isOnline && apiConnected }, [isOnline, apiConnected])
  const currentTurn = useRef(activeTakeKey)
  useEffect(() => { currentTurn.current = activeTakeKey }, [activeTakeKey])
  // Closed parts cannot be revisited. Keep their audio out of memory, keep unacknowledged evidence on disk.
  const previousPart = useRef<string | null>(null)
  useEffect(() => {
    const part = ticket?.activeSectionId
    if (!ticket || !part) { previousPart.current = null; return }
    const closed = previousPart.current
    previousPart.current = part
    if (!closed || closed === part) return
    const keys = new Set(ticket.questions.filter(q => q.sectionId === closed).map(q => q.questionId))
    setTakes(current => Object.fromEntries(Object.entries(current).filter(([key]) => !keys.has(key.split(':')[1]))))
  }, [ticket?.activeSectionId, ticket?.id])
  const pendingFollowUps = useRef(new Map<string, ActiveFollowUpState>())
  const finishedRoleplays = useRef(new Set<string>())
  const fetchingReplies = useRef(new Map<string, AbortSignal>())
  const activeQuestionRef = useRef<string | undefined>(undefined)
  activeQuestionRef.current = ticket?.questions[questionIndex]?.questionId
  const switchingQuestion = useRef(false)
  const activeQuestionItemIds = ticket?.questions[questionIndex]?.items?.map((item) => item.id).join('|') ?? ''

  useEffect(() => {
    const question = ticket?.questions[questionIndex]
    const submittedItems =
      submittedQuestionItemIdsRef.current.length > 0
        ? submittedQuestionItemIdsRef.current
        : (ticket?.submittedQuestionItemIds ?? [])
    setActiveQuestionItemId((current) =>
      current && ticket && !isStrictSlotTimersSection(ticket) && question?.items?.some(item => item.id === current)
        ? current
        : resolveFirstUnsubmittedQuestionItemId(question, submittedItems, current),
    )
  }, [activeQuestionItemIds, questionIndex, ticket?.id, ticket?.questions])

  const streamRef = useRef<MediaStream | null>(null)
  const micTestRunIdRef = useRef(0)
  const recordingSessionRef = useRef<EvidenceAudioRecorder | null>(null)
  const recordingStartInFlightRef = useRef(false)
  const recordingEpochRef = useRef(0)
  const recordingScopeKeyRef = useRef('')
  recordingScopeKeyRef.current = recordingAnswerScopeKey({
    ticketId: ticket?.id ?? '', questionId: ticket?.questions[questionIndex]?.questionId ?? '',
    questionItemId: activeQuestionItemId, sectionId: ticket?.questions[questionIndex]?.sectionId ?? null,
    slotId: ticket?.activeSlotId ?? null, followUpIndex: activeFollowUp?.followUpIndex ?? 0,
  })
  const [recordingEvidenceNotice, setRecordingEvidenceNotice] = useState('')
  const analyserFrameRef = useRef<number | null>(null)
  const liveAudioContextRef = useRef<AudioContext | null>(null)
  const speakerAudioContextRef = useRef<AudioContext | null>(null)
  const speakerTestRunIdRef = useRef(0)
  const speakerTimerRef = useRef<number | null>(null)
  const liveAudioLevelRef = useRef<number | null>(null)
  const liveAudioSamplesRef = useRef<Array<{ ts: number; db: number }>>([])
  const recordingStartedAtRef = useRef<number | null>(null)
  const recordingPeakLevelRef = useRef<number | null>(null)
  const lowMicStreakRef = useRef(0)
  const micLowNoticeActiveRef = useRef(false)
  const securityWarningRef = useRef('')
  const securityWarningSourceRef = useRef<
    'blur' | 'event' | 'heartbeat-mic' | 'heartbeat-other' | 'agent' | null
  >(null)
  const refreshingLobbyRef = useRef(false)
  const returningFromLobbyRef = useRef(false)
  const blurCountRef = useRef(0)
  const blurLockThresholdRef = useRef(DEFAULT_WINDOW_BLUR_LOCK_THRESHOLD)
  const lastBlurAtRef = useRef(0)
  const ticketRef = useRef<StudentWorkstationTicket | null>(null)
  const [pendingStart, setPendingStart] = useState<StartExamTicketResponse | null>(null)
  const serverClockRef = useRef(createMonotonicServerClock())
  const submitInFlightRef = useRef(false)
  const sectionTransitionInFlightRef = useRef(false)
  const sectionTimeoutTriggeredRef = useRef<string | null>(null)
  const autoSubmitTriggeredRef = useRef(false)
  const lastAutoSubmitAttemptRef = useRef(0)
  const submitExamRef = useRef<(allowIncomplete?: boolean, ticketOverride?: StudentWorkstationTicket) => Promise<void>>(async () => undefined)
  const completeActiveSlotRef = useRef(completeActiveSlot)
  const completeActiveSectionRef = useRef<
    (reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT', confirmUnanswered: boolean) => Promise<void>
  >(async () => undefined)
  const flushPendingTurnDraftsRef = useRef<
    (
      currentTicket: StudentWorkstationTicket,
      requestFollowUp?: boolean,
      queuedOnly?: boolean,
    ) => Promise<void>
  >(async () => undefined)
  const syncTicketStateFromServerRef = useRef<
    (currentTicket: StudentWorkstationTicket) => Promise<'lobby' | 'submitted' | 'blocked'>
  >(async () => 'lobby')
  const pendingTranscriptAudioRef = useRef<Blob | null>(null)
  const pendingTimestampsRef = useRef<string | null>(null)
  const initialTranscriptRef = useRef('')
  const transcriptDraftRef = useRef('')
  const lastValidTranscriptRef = useRef('')
  const completedMainIdsRef = useRef<string[]>([])
  const submittedQuestionItemIdsRef = useRef<string[]>([])
  const pendingFinal = useRef<{ ticketId: string; sectionId: string; revision: string } | null>(null)
  const [exitCheck, setExitCheck] = useState<'waiting' | 'safe' | 'failed'>('waiting')
  const [savedFinal, setSavedFinal] = useState<string>()
  const [waitingSince, setWaitingSince] = useState<number | null>(null)
  const [sealedWriting, setSealedWriting] = useState<Set<string>>(new Set())
  const syncReport = useRef<RecoveryReport | undefined>(undefined)
  const finalWrites = useRef(new KeyedQueue())
  const reportQueue = useRef(new KeyedQueue())
  const localWrites = useRef(new KeyedQueue())
  const remoteWrites = useRef(new KeyedQueue())
  const audioUploads = useRef(new KeyedQueue())
  const lastSyncedWritingHashByKeyRef = useRef<Map<string, string>>(new Map())
  const lastSyncedWritingVersionByKeyRef = useRef<Map<string, number>>(new Map())
  const latestWritingTextByKeyRef = useRef<Map<string, string>>(new Map())
  const writingTime = useRef(new WritingTimeTracker())
  const slotAudioInFlightRef = useRef(false)
  const itemAudioInFlightRef = useRef(false)
  const slotPlaybackGenRef = useRef(0)
  const itemPlaybackGenRef = useRef(0)
  const slotAudioAbortControllerRef = useRef<AbortController | null>(null)
  const itemAudioAbortControllerRef = useRef<AbortController | null>(null)
  const itemAudioBlobCacheRef = useRef<Map<string, Blob>>(new Map())
  const activePlaybackCleanupRef = useRef<(() => void) | null>(null)
  const activeObjectUrlsRef = useRef<Set<string>>(new Set())
  const busyRef = useRef(false)
  const sessionRevokedRef = useRef(false)
  const recordingRef = useRef(false)
  const completeQuestionPromiseRef = useRef<Promise<{
    questionId: string
    followUpIndex: number
    rawVoiceTranscript: string
    finalTranscript: string
  } | null> | null>(null)
  const followUpAbortControllerRef = useRef<AbortController | null>(null)
  const followUpScopeRef = useRef<{ slotId: string | null; questionId: string } | null>(null)
  const byodConflictRef = useRef(false)
  const screenRef = useRef<ScreenId>('sign-in')
  const examTerminatedRef = useRef(false)

  const [audioCounts, setAudioCounts] = useState<{ ticketId: string; slots: OfflineAudioCounter[] } | null>(null)
  const audioTicketId = (screen === 'exam' || screen === 'lobby') && ticket?.examStartedAt &&
    ticket.status === 'IN_PROGRESS' && (!ticket.resumeState || ticket.resumeState === 'ACTIVE') &&
    ticket.questions.some(q => q.audioObjectKey && shouldConsumeSlotAudioPlay(
      resolveEffectiveSlotMaxAudioPlays(ticket.slotStates?.find(s => s.slotId === q.structureSlotId), q)))
    ? ticket.id : null
  const audioDevice = audioTicketId ? apiClient.getDeviceId() : null
  // Never issue a local permit without cross-window serialization. Older clients
  // can still ask the Backend to authorize each online play individually.
  const audioQuota = useMemo(() => audioTicketId && audioDevice && navigator.locks
    ? new OfflineAudio(audioTicketId, audioDevice, apiClient, slots => {
      if (ticketRef.current?.id === audioTicketId && !examTerminatedRef.current) {
        setAudioCounts({ ticketId: audioTicketId, slots })
      }
    }) : null, [audioTicketId, audioDevice, apiClient])

  useEffect(() => {
    if (!audioQuota) return
    // Offline playback uses committed local counts. Reconnect retries independently of
    // the current part; listening failures must never stall submission of answers.
    const run = () => { void audioQuota.sync().catch(() => undefined) }
    if (!isOnline || !apiConnected) {
      void audioQuota.restore().catch(() => undefined)
      return
    }
    run()
    const timer = window.setInterval(run, 15000)
    return () => window.clearInterval(timer)
  }, [audioQuota, isOnline, apiConnected])

  useEffect(() => {
    ticketRef.current = ticket
  }, [ticket])
  useEffect(() => {
    completedMainIdsRef.current = completedMainIds
  }, [completedMainIds])
  useEffect(() => {
    submittedQuestionItemIdsRef.current = submittedQuestionItemIds
  }, [submittedQuestionItemIds])

  useEffect(() => {
    const scope = followUpScopeRef.current
    if (!scope) return
    const activeQuestion = ticket?.questions[questionIndex]
    if (scope.slotId === (ticket?.activeSlotId ?? null) && scope.questionId === activeQuestion?.questionId) return
    followUpAbortControllerRef.current?.abort()
    followUpAbortControllerRef.current = null
    followUpScopeRef.current = null
    setGeneratingFollowUp(false)
  }, [questionIndex, ticket?.activeSlotId, ticket?.questions])
  useEffect(() => {
    busyRef.current = busy
  }, [busy])
  useEffect(() => {
    securityWarningRef.current = securityWarning
  }, [securityWarning])

  useEffect(() => {
    if (!recording) {
      setRecordingElapsedSeconds(0)
      return
    }
    const started = Date.now()
    const timer = window.setInterval(() => {
      setRecordingElapsedSeconds(Math.floor((Date.now() - started) / 1000))
    }, 500)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4_000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => setError(''), 7_000)
    return () => window.clearTimeout(timer)
  }, [error])

  function serverNow(): number {
    return serverClockRef.current.now()
  }

  function applyServerTime(serverUtcNow: string | null | undefined): void {
    if (!serverUtcNow) return
    const serverTime = Date.parse(serverUtcNow)
    if (!Number.isFinite(serverTime) || !serverClockRef.current.sync(serverTime)) return
    setClockNow(serverTime)
  }

  const stopLiveLevelMonitor = useCallback(() => {
    if (analyserFrameRef.current !== null) {
      cancelAnimationFrame(analyserFrameRef.current)
      analyserFrameRef.current = null
    }
    if (liveAudioContextRef.current) {
      void liveAudioContextRef.current.close().catch(() => undefined)
      liveAudioContextRef.current = null
    }
    liveAudioSamplesRef.current = []
    liveAudioLevelRef.current = null
  }, [])

  const stopMicrophone = useCallback(() => {
    micTestRunIdRef.current += 1
    setMicrophoneReady(false)
    setTestingMic(false)
    stopLiveLevelMonitor()
    recordingEpochRef.current += 1
    recordingSessionRef.current?.interrupt()
    recordingSessionRef.current = null
    streamRef.current?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    streamRef.current = null
    recordingRef.current = false
    recordingStartedAtRef.current = null
    recordingPeakLevelRef.current = null
    setRecording(false)
  }, [stopLiveLevelMonitor])

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return
    const devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'audioinput')
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Microphone ${index + 1}`,
      }))
    setAudioDevices(devices)
    setSelectedAudioDeviceId((current) => {
      if (devices.some((device) => device.deviceId === current)) return current
      return devices[0]?.deviceId ?? ''
    })
  }, [])

  const selectedAudioConstraints = useCallback(
    (): MediaTrackConstraints | boolean => {
      const device = selectedAudioDeviceId ? { deviceId: { exact: selectedAudioDeviceId } } : undefined
      return ticketRef.current?.questions.some(isTimedRoleplay)
        ? { ...device, noiseSuppression: true, echoCancellation: true } : device ?? true
    },
    [selectedAudioDeviceId],
  )

  const handleSelectAudioDevice = useCallback(
    (deviceId: string) => {
      if (deviceId === selectedAudioDeviceId) return
      micTestRunIdRef.current += 1
      stopMicrophone()
      setTestingMic(false)
      setMicrophoneReady(false)
      setMicTestSeconds(0)
      setMicLevel(0)
      setSelectedAudioDeviceId(deviceId)
      setNotice('')
      setError('')
    },
    [selectedAudioDeviceId, stopMicrophone],
  )

  const startLiveLevelMonitor = useCallback(
    (stream: MediaStream) => {
      stopLiveLevelMonitor()
      try {
        const audioContext = new AudioContext()
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 1024
        audioContext.createMediaStreamSource(stream).connect(analyser)
        liveAudioContextRef.current = audioContext
        const samples = new Uint8Array(analyser.fftSize)
        const measure = () => {
          analyser.getByteTimeDomainData(samples)
          let sum = 0
          for (const sample of samples) {
            const normalized = (sample - 128) / 128
            sum += normalized * normalized
          }
          const rms = Math.sqrt(sum / samples.length)
          const db = rms > 0 ? Math.max(0, Math.min(100, Math.round(20 * Math.log10(rms) + 100))) : 0
          const now = Date.now()
          const cutoff = now - LIVE_MIC_WINDOW_MS
          const nextSamples = liveAudioSamplesRef.current.filter((entry) => entry.ts >= cutoff)
          nextSamples.push({ ts: now, db })
          liveAudioSamplesRef.current = nextSamples
          let peakDb = db
          for (const entry of nextSamples) {
            if (entry.db > peakDb) peakDb = entry.db
          }
          liveAudioLevelRef.current = peakDb
          if (recordingRef.current) {
            recordingPeakLevelRef.current = Math.max(recordingPeakLevelRef.current ?? 0, peakDb)
          }
          analyserFrameRef.current = requestAnimationFrame(measure)
        }
        measure()
      } catch {
        liveAudioLevelRef.current = null
      }
    },
    [stopLiveLevelMonitor],
  )

  const updateSecurityWarning = useCallback(
    (
      message: string,
      source: 'blur' | 'event' | 'heartbeat-mic' | 'heartbeat-other' | 'agent' | null,
    ) => {
      securityWarningRef.current = message
      securityWarningSourceRef.current = message ? source : null
      setSecurityWarning(message)
    },
    [],
  )

  useEffect(() => {
    if (!securityWarning || screen === 'blocked') return
    const timer = window.setTimeout(() => updateSecurityWarning('', null), 6_000)
    return () => window.clearTimeout(timer)
  }, [screen, securityWarning, updateSecurityWarning])

  const stopSpeakerTest = useCallback(() => {
    if (speakerTimerRef.current !== null) {
      window.clearInterval(speakerTimerRef.current)
      speakerTimerRef.current = null
    }
    const context = speakerAudioContextRef.current
    speakerAudioContextRef.current = null
    if (context) void context.close().catch(() => undefined)
    setTestingSpeaker(false)
  }, [])

  const stopActiveExamAudio = useCallback((clearCache = false) => {
    slotPlaybackGenRef.current += 1
    itemPlaybackGenRef.current += 1
    slotAudioAbortControllerRef.current?.abort()
    slotAudioAbortControllerRef.current = null
    itemAudioAbortControllerRef.current?.abort()
    itemAudioAbortControllerRef.current = null
    const stopPlayback = activePlaybackCleanupRef.current
    activePlaybackCleanupRef.current = null
    stopPlayback?.()
    for (const url of activeObjectUrlsRef.current) {
      URL.revokeObjectURL(url)
    }
    activeObjectUrlsRef.current.clear()
    slotAudioInFlightRef.current = false
    itemAudioInFlightRef.current = false
    if (clearCache) {
      itemAudioBlobCacheRef.current.clear()
    }
  }, [])

  useEffect(() => {
    return () => {
      stopActiveExamAudio(true)
    }
  }, [stopActiveExamAudio, ticket?.id])

  useEffect(() => {
    return () => {
      stopActiveExamAudio(false)
    }
  }, [questionIndex, stopActiveExamAudio, ticket?.activeSlotId])

  const resetSessionState = useCallback(() => {
    micTestRunIdRef.current += 1
    speakerTestRunIdRef.current += 1
    stopMicrophone()
    setRecordingEvidenceNotice('')
    stopSpeakerTest()
    stopActiveExamAudio(true)
    apiClient.clearSession()
    enableFocusMonitoringRef.current = true
    setEnableFocusMonitoring(true)
    ticketRef.current = null
    setPendingStart(null)
    setTakes({})
    setRecordingRecoveryReport(undefined)
    resumeAccepted.current = null
    resumeOffer.current = null
    resumeCheckIn.current = undefined
    setResumeView(undefined)
    autoEnter.current = undefined
    setTicket(null)
    completedMainIdsRef.current = []
    setCompletedMainIds([])
    submittedQuestionItemIdsRef.current = []
    setSubmittedQuestionItemIds([])
    setSubmittedItemAnswers({})
    lastSyncedWritingHashByKeyRef.current.clear()
    lastSyncedWritingVersionByKeyRef.current.clear()
    latestWritingTextByKeyRef.current.clear()
    writingTime.current = new WritingTimeTracker()
    setFinalizingWriting(false)
    setQuestionIndex(0)
    setActiveFollowUp(null)
    setGeneratingFollowUp(false)
    setInitialTranscript('')
    initialTranscriptRef.current = ''
    setTranscriptDraft('')
    transcriptDraftRef.current = ''
    lastValidTranscriptRef.current = ''
    setTranscriptReviewPending(false)
    setTranscriptBufferRemaining(0)
    pendingTranscriptAudioRef.current = null
    pendingTimestampsRef.current = null
    autoSubmitTriggeredRef.current = false
    lastAutoSubmitAttemptRef.current = 0
    submitInFlightRef.current = false
    switchingQuestion.current = false
    setBusy(false)
    setTestingMic(false)
    setCheckingBlockStatus(false)
    setRefreshingLobbyTicket(false)
    refreshingLobbyRef.current = false
    setMicrophoneReady(false)
    setMicTestSeconds(0)
    setMicLevel(0)
    setSpeakerTestSeconds(0)
    lowMicStreakRef.current = 0
    micLowNoticeActiveRef.current = false
    blurCountRef.current = 0
    blurLockThresholdRef.current = DEFAULT_WINDOW_BLUR_LOCK_THRESHOLD
    lastBlurAtRef.current = 0
    setBlurCount(0)
    setFocusShieldActive(false)
    setMustChangePassword(false)
    setStudentName('')
    setStudentCode('')
    setPassword('')
    setNewPassword('')
    updateSecurityWarning('', null)
  }, [apiClient, stopActiveExamAudio, stopMicrophone, stopSpeakerTest, updateSecurityWarning])

  const handleSessionRevoked = useCallback(
    (event: SessionRevokedEvent) => {
      sessionRevokedRef.current = true
      examTerminatedRef.current = true
      resetSessionState()
      setNotice('')

      setError(event.reason === 'ACCOUNT_LOCKED'
        ? t('Tài khoản không thể tiếp tục đăng nhập. Hãy báo Giám thị.', 'Unable to sign in with this account. Please contact your proctor.')
        : t('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.', 'Your session has ended. Please sign in again.'))
      screenRef.current = 'sign-in'
      setScreen('sign-in')
    },
    [resetSessionState],
  )

  useEffect(() => {
    apiClient.setOnSessionRevoked(handleSessionRevoked)
    return () => {
      apiClient.setOnSessionRevoked(null)
    }
  }, [apiClient, handleSessionRevoked])

  useEffect(() => {
    if (screen === 'sign-in') {
      void window.kioskApi?.enterSignInMode?.()
    }
  }, [screen])

  const lockWithReason = useCallback(
    (reason: BlockReason, message: string) => {
      examTerminatedRef.current = true
      stopMicrophone()
      stopActiveExamAudio(false)
      setBlockReason(reason)
      setBlockDetail(message)
      screenRef.current = 'blocked'
      setScreen('blocked')
      setNotice('')
      updateSecurityWarning('', null)
      setError(message)
    },
    [stopActiveExamAudio, stopMicrophone, updateSecurityWarning],
  )

  const transitionToSubmitted = useCallback(
    async (
      ticketId: string,
      noticeText = 'Bài làm đã được xác nhận lưu an toàn trên máy chủ. Không hiển thị điểm tại kiosk.',
    ) => {
      if (ticketRef.current && ticketRef.current.id !== ticketId) return
      const unresolved = syncReport.current?.ticketId === ticketId &&
        syncReport.current.incidents.some(i => ['OPEN', 'FORWARDED', 'UPLOAD_REJECTED'].includes(i.status) || (i.status === 'LATE_ALLOWED' && i.questionId != null))
      await localWrites.current.drain()
      if (!await reconcileSubmission(ticketId, serverNow(), unresolved, ticketRef.current?.examConfigVersion,
        () => apiClient.getSubmissionStatus(ticketId), ticketRef.current?.studentId).catch(() => false)) {
        setWaitingSince(previous => previous ?? serverNow())
        setError('Còn dữ liệu chưa đối soát trên máy. Vui lòng báo Giám thị.')
        return
      }
      if (deferredRevision.current && ticketRef.current?.id === ticketId) {
        await persistParts(ticketRef.current, '', new Set(), undefined, deferredRevision.current).catch(() => undefined)
        deferredRevision.current = undefined
        deferredSections.current.clear()
      }
      if (pendingFinal.current?.ticketId === ticketId) {
        await clearFinal(ticketId, pendingFinal.current.revision).catch(() => undefined)
        pendingFinal.current = null
      }
      setSavedFinal(undefined)
      setWaitingSince(null)
      examTerminatedRef.current = true
      screenRef.current = 'submitted'
      setScreen('submitted')
      stopMicrophone()
      stopActiveExamAudio(true)
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      setPendingTurnDraftsCount(0)
      await window.kioskApi?.authorizeExitAfterSubmit().catch(() => undefined)
      apiClient.clearSession()
      setError('')
      updateSecurityWarning('', null)
      setNotice(noticeText)
    },
    [apiClient, stopActiveExamAudio, stopMicrophone, updateSecurityWarning],
  )

  const handleByodConflict = useCallback(
    (_code: ByodConflictCode, message: string) => {
      byodConflictRef.current = true
      lockWithReason('BYOD_CONFLICT', message)
    },
    [lockWithReason],
  )

  const flushPendingAntiCheatLogs = useCallback(
    async (ticketId: string) => {
      if (sessionRevokedRef.current || !apiClient.getKioskSessionToken()) return
      await flushPendingAntiCheatLogsQueue({
        apiClient,
        ticketId,
        onByodConflict: (conflict) => handleByodConflict(conflict, describeByodConflict(conflict)),
        onTicketLocked: (dto, lockErr) => {
          lockWithReason(
            'SERVER_LOCKED',
            dto?.details ||
              (lockErr ? errorMessage(lockErr) : null) ||
              'Phiên thi đã bị khóa từ máy chủ do vi phạm quy chế thi.',
          )
        },
        onBlurCountSync: (serverBlurCount) => {
          if (!enableFocusMonitoringRef.current) return
          if (serverBlurCount > blurCountRef.current) {
            blurCountRef.current = serverBlurCount
            setBlurCount(serverBlurCount)
          }
        },
      })
    },
    [apiClient, handleByodConflict, lockWithReason],
  )

  const appendAntiCheatLog = useCallback(
    async (eventType: string, details: string, severity: AntiCheatSeverity = 'HIGH') => {
      const currentTicket = ticketRef.current
      const storedUser = apiClient.getStoredUser()
      if (!currentTicket || !storedUser) return
      if (isTerminalTicketStatus(currentTicket.status)) return
      if (eventType !== 'WINDOW_BLUR' && !examTerminatedRef.current && screenRef.current === 'exam') {
        const trimmedDetails = details.trim()
        const formattedDetails = /[.!?]$/.test(trimmedDetails)
          ? trimmedDetails
          : `${trimmedDetails}.`
        const hasCriticalBlurWarning =
          securityWarningSourceRef.current === 'blur' && blurCountRef.current >= 1
        if (!hasCriticalBlurWarning) {
          micLowNoticeActiveRef.current = false
          void formattedDetails
          updateSecurityWarning(
            'Hệ thống phát hiện dấu hiệu môi trường chưa phù hợp. Giám thị đã nhận được cảnh báo.',
            'event',
          )
        }
      }
      const payload = {
        ticketId: currentTicket.id,
        shiftId: currentTicket.shiftId,
        studentId: storedUser.id,
        clientEventId: crypto.randomUUID(),
        eventType,
        severity,
        details: details.slice(0, 1900),
      } as const
      try {
        const dto = await retryOnce(() => apiClient.logAntiCheat(payload))
        if (dto) {
          const lockThreshold = resolveBlurThreshold(dto.lockThreshold ?? blurLockThresholdRef.current)
          blurLockThresholdRef.current = lockThreshold
          const serverBlurCount =
            typeof dto.lockThreshold === 'number' && typeof dto.remainingStrikes === 'number'
              ? Math.max(0, dto.lockThreshold - dto.remainingStrikes)
              : dto.eventType === 'WINDOW_BLUR' && typeof dto.violationCount === 'number'
                ? Math.max(0, dto.violationCount)
                : null
          if (serverBlurCount !== null && serverBlurCount > blurCountRef.current) {
            blurCountRef.current = serverBlurCount
            setBlurCount(serverBlurCount)
          }
          if (dto.isLocked) {
            lockWithReason(
              'SERVER_LOCKED',
              dto.eventType === 'WINDOW_BLUR'
                ? 'Vé thi đã bị khóa do rời cửa sổ làm bài quá số lần cho phép. Hãy báo Giám thị phòng thi.'
                : dto.details || 'Phiên thi đã bị khóa từ máy chủ do vi phạm quy chế thi.',
            )
            return
          }
          if (eventType === 'WINDOW_BLUR' && !examTerminatedRef.current && screenRef.current === 'exam') {
            const effectiveBlurCount = Math.max(blurCountRef.current, serverBlurCount ?? 0)
            if (effectiveBlurCount > 0 && effectiveBlurCount < lockThreshold) {
              micLowNoticeActiveRef.current = false
              updateSecurityWarning(formatBlurWarningMessage(effectiveBlurCount, lockThreshold), 'blur')
            }
          }
        }
      } catch (logError) {
        if (sessionRevokedRef.current) return
        const conflict = classifyByodConflict(logError)
        if (conflict) {
          handleByodConflict(conflict, describeByodConflict(conflict))
          return
        }
        if (isTicketLockedError(logError)) {
          lockWithReason('SERVER_LOCKED', errorMessage(logError))
          return
        }
        const isPermanentClientRejection =
          logError instanceof ApiProblemError && [400, 403, 404, 409, 422].includes(logError.status)
        if (!isPermanentClientRejection) {
          await savePendingAntiCheatLog(payload).catch(() => undefined)
        }
      }
    },
    [apiClient, handleByodConflict, lockWithReason, updateSecurityWarning],
  )

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true)
      const currentTicket = ticketRef.current
      if (currentTicket && !isTerminalTicketStatus(currentTicket.status)) {
        void flushPendingAntiCheatLogs(currentTicket.id).catch(() => undefined)
      }
    }
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [flushPendingAntiCheatLogs])

  useEffect(() => {
    if (screen !== 'sign-in' || !runtimeReady || !isOnline) {
      setApiHealth(isOnline ? 'checking' : 'offline')
      return
    }
    setApiHealth('checking')
    let cancelled = false
    const checkApiHealth = window.kioskApi?.checkApiHealth
    if (!checkApiHealth) {
      setApiHealth('offline')
      return
    }
    let checkInFlight = false
    const refreshApiHealth = async () => {
      if (checkInFlight) return
      checkInFlight = true
      try {
        const response = await checkApiHealth()
        if (!cancelled) setApiHealth(response.online ? 'online' : 'offline')
      } catch {
        if (!cancelled) setApiHealth('offline')
      } finally {
        checkInFlight = false
      }
    }
    void refreshApiHealth()
    const intervalId = window.setInterval(() => void refreshApiHealth(), API_HEALTH_RETRY_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [isOnline, runtimeInfo.apiBaseUrl, runtimeReady, screen])

  const getActiveScreen = useCallback((): ScreenId => screenRef.current, [])

  const registerBlur = useCallback(
    async (eventType: string): Promise<void> => {
      if (!enableFocusMonitoringRef.current || examTerminatedRef.current || getActiveScreen() !== 'exam') return
      const now = Date.now()
      if (now - lastBlurAtRef.current < 750) return
      lastBlurAtRef.current = now
      blurCountRef.current += 1
      const nextCount = blurCountRef.current
      const lockThreshold = resolveBlurThreshold(blurLockThresholdRef.current)
      setBlurCount(nextCount)
      setFocusShieldActive(true)
      if (nextCount >= lockThreshold) {
        // Immediately halt recording/actions so slow or offline anti-cheat logging never opens a bypass window.
        examTerminatedRef.current = true
        stopMicrophone()
        updateSecurityWarning(
          `Đang khóa vé thi do rời cửa sổ làm bài lần thứ ${nextCount}…`,
          'blur',
        )
      } else {
        micLowNoticeActiveRef.current = false
        updateSecurityWarning(formatBlurWarningMessage(nextCount, lockThreshold), 'blur')
      }
      await appendAntiCheatLog(eventType, `Mất tiêu điểm lần ${nextCount}`, 'HIGH')
      const postLogScreen = getActiveScreen()
      if (postLogScreen === 'blocked' || postLogScreen === 'submitted' || sessionRevokedRef.current) {
        return
      }
      if (nextCount >= lockThreshold) {
        lockWithReason(
          'ANTI_CHEAT',
          `Vé thi đã bị khóa do rời cửa sổ làm bài lần thứ ${nextCount}. Hãy báo Giám thị phòng thi.`,
        )
      }
    },
    [appendAntiCheatLog, getActiveScreen, lockWithReason, stopMicrophone, updateSecurityWarning],
  )

  useAntiCheatMonitor({
    active: screen === 'pre-check' || screen === 'lobby' || screen === 'exam',
    reportSecurityEvents: screen === 'lobby' || screen === 'exam',
    enforceEnvironment: screen === 'exam',
    altTabTestMode: runtimeInfo.altTabTestMode,
    platform: runtimeInfo.platform,
    allowMultipleDisplays,
    enableKeyboardLockdown,
    enableFocusMonitoring,
    onWindowBlur: registerBlur,
    onSecurityEvent: appendAntiCheatLog,
    onSecuritySnapshot: setSecuritySnapshot,
    onFocusRestored: () => setFocusShieldActive(false),
    onCriticalEnvironmentViolation: (message) => {
      if (examTerminatedRef.current || screenRef.current !== 'exam') return
      lockWithReason('ANTI_CHEAT', message)
    },
    onAgentDisconnect: (_message) => {
      if (examTerminatedRef.current || screenRef.current !== 'exam') return
      // Keep the detailed agent diagnostic in the anti-cheat event. Students get an actionable summary.
      lockWithReason('ANTI_CHEAT', 'Không thể xác minh an toàn máy thi. Vui lòng báo Giám thị để kiểm tra.')
    },
  })

  useKioskHeartbeat({
    apiClient,
    ticketId: ticket?.id ?? null,
    enabled: (screen === 'lobby' || screen === 'exam') && ticket?.status === 'IN_PROGRESS',
    getAudioLevelDb: () => {
      const question = ticketRef.current?.questions[questionIndex]
      if (question?.gradingMode === 'TEXT_RUBRIC' || question?.archetypeCode === 'TEXT_WRITING') return null
      return recording ? liveAudioLevelRef.current : null
    },
    onServerSync: (response: KioskHeartbeatResponse) => {
      setAllowMultipleDisplays(response.allowMultipleDisplays === true)
      const nextFocusMonitoring = response.enableFocusMonitoring !== false
      if (enableFocusMonitoringRef.current !== nextFocusMonitoring) {
        enableFocusMonitoringRef.current = nextFocusMonitoring
        setEnableFocusMonitoring(nextFocusMonitoring)
        if (!nextFocusMonitoring) setFocusShieldActive(false)
        void window.kioskApi?.enterAuthenticatedMode?.({
          enableKeyboardLockdown: enableKeyboardLockdownRef.current,
          enableFocusMonitoring: nextFocusMonitoring,
        })
      }
      applyServerTime(response.serverUtcNow)
      const currentTicket = ticketRef.current
      if (
        currentTicket && !deferredSections.current.size && !sectionTransitionInFlightRef.current && !waitingSince &&
        (response.sectionStates ||
          response.activeSectionId !== undefined ||
          response.examDeadlineUtc ||
          response.slotStates ||
          response.activeSlotId !== undefined)
      ) {
        const mergedTicket = mergeSectionRuntime(currentTicket, response)
        setTicket(mergedTicket)
        const currentQuestion = mergedTicket.questions[questionIndex]
        const strictSlotScope = isStrictSlotTimersSection(mergedTicket)
        const currentQuestionMatchesActiveScope = strictSlotScope && mergedTicket.activeSlotId
          ? currentQuestion?.structureSlotId === mergedTicket.activeSlotId
          : !mergedTicket.activeSectionId || currentQuestion?.sectionId === mergedTicket.activeSectionId
        if (!currentQuestionMatchesActiveScope) {
          setQuestionIndex(firstQuestionIndexForActiveScope(mergedTicket, completedMainIdsRef.current))
          setActiveQuestionItemId(null)
          setActiveFollowUp(null)
          setNotice('')
        }
      }
      const hasCriticalBlurWarning =
        securityWarningSourceRef.current === 'blur' && blurCountRef.current >= 1
      const activeQuestion = currentTicket?.questions[questionIndex]
      const writingActive = activeQuestion?.gradingMode === 'TEXT_RUBRIC' || activeQuestion?.archetypeCode === 'TEXT_WRITING'
      if (response.notice && !response.shouldTerminateExam && !response.isLocked) {
        const { hasMicLow, nonMicNotice } = splitHeartbeatNotice(response.notice)
        if (writingActive && hasMicLow && !nonMicNotice) {
          lowMicStreakRef.current = 0
          micLowNoticeActiveRef.current = false
          if (securityWarningSourceRef.current === 'heartbeat-mic') updateSecurityWarning('', null)
          return
        }
        if (hasMicLow && !nonMicNotice) {
          lowMicStreakRef.current += 1
          if (
            lowMicStreakRef.current >= 2 &&
            !hasCriticalBlurWarning &&
            (!securityWarningRef.current || micLowNoticeActiveRef.current)
          ) {
            micLowNoticeActiveRef.current = true
            updateSecurityWarning(response.notice, 'heartbeat-mic')
          }
        } else if (hasMicLow && nonMicNotice) {
          lowMicStreakRef.current += 1
          micLowNoticeActiveRef.current = false
          if (!hasCriticalBlurWarning) {
            updateSecurityWarning(
              lowMicStreakRef.current >= 2 ? response.notice : nonMicNotice,
              'heartbeat-other',
            )
          }
        } else {
          lowMicStreakRef.current = 0
          micLowNoticeActiveRef.current = false
          if (!hasCriticalBlurWarning) {
            updateSecurityWarning(nonMicNotice, 'heartbeat-other')
          }
        }
      } else {
        lowMicStreakRef.current = 0
        if (
          micLowNoticeActiveRef.current ||
          securityWarningSourceRef.current === 'heartbeat-mic' ||
          securityWarningSourceRef.current === 'heartbeat-other'
        ) {
          micLowNoticeActiveRef.current = false
          updateSecurityWarning('', null)
        }
      }
      if (!response.isLocked && !response.isSuspended && !isTerminalTicketStatus(response.ticketStatus)) {
        void flushPendingAntiCheatLogs(response.ticketId).catch(() => undefined)
      }
    },
    onTerminate: (response: KioskHeartbeatResponse) => {
      if (response.isSuspended === true) {
        stopMicrophone()
        lockWithReason(
          'SERVER_LOCKED',
          response.notice ??
            'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.',
        )
        return
      }
      if (submittedStatuses.has(response.ticketStatus) && !response.isLocked) {
        void transitionToSubmitted(response.ticketId)
        return
      }
      if (response.ticketStatus === 'AUDITED') {
        stopMicrophone()
        lockWithReason(
          'SERVER_LOCKED',
          response.notice ??
            'Vé thi đã bị đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.',
        )
        return
      }
      if (response.deviceUnlockRequired) {
        stopMicrophone()
        lockWithReason(
          'BYOD_CONFLICT',
          response.notice ?? 'Thiết bị cần được Cán bộ Khảo thí mở khóa trước khi tiếp tục.',
        )
        return
      }
      if (response.remainingShiftSeconds === 0 && !response.isLocked) {
        const shiftStatusLower = response.shiftStatus.toLowerCase()
        if (shiftStatusLower !== 'completed' && shiftStatusLower !== 'cancelled') {
          if (!submitInFlightRef.current) {
            autoSubmitTriggeredRef.current = true
            lastAutoSubmitAttemptRef.current = serverNow()
            void submitExamRef.current(true)
          }
          return
        }
      }
      stopMicrophone()
      const lockDetailMessage =
        response.notice ??
        (!response.isLocked && response.shouldTerminateExam
          ? 'Ca thi đã kết thúc hoặc bị đóng sớm từ Cán bộ Khảo thí. Vui lòng liên hệ Giám thị phòng thi.'
          : 'Phiên thi đã được khóa hoặc ca thi đã kết thúc từ máy chủ.')
      lockWithReason('SERVER_LOCKED', lockDetailMessage)
    },
    onByodConflict: handleByodConflict,
    onUpgradeRequired: (upgradeError) => {
      stopMicrophone()
      lockWithReason('SERVER_LOCKED', describeKioskUpgradeRequired(upgradeError, runtimeInfo.kioskVersion))
    },
  })

  const refreshSecuritySnapshot = useCallback(async (fresh = false) => {
    setScanningEnvironment(true)
    try {
      const snapshot = await window.kioskApi?.getSecuritySnapshot(fresh)
      if (snapshot) {
        setSecuritySnapshot(snapshot)
        syncClientDeviceId(snapshot.deviceId)
      }
    } finally {
      setScanningEnvironment(false)
    }
  }, [syncClientDeviceId])

  useEffect(() => {
    if (screen !== 'pre-check') return

    void refreshSecuritySnapshot()
    void refreshAudioDevices().catch((deviceError: unknown) => {
      setError(errorMessage(deviceError))
    })

    const securityScanInterval = window.setInterval(() => {
      void refreshSecuritySnapshot()
    }, 10_000)

    return () => window.clearInterval(securityScanInterval)
  }, [refreshAudioDevices, refreshSecuritySnapshot, screen])

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return
    const handleDeviceChange = () => {
      void refreshAudioDevices().catch((deviceError: unknown) => setError(errorMessage(deviceError)))
    }
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange)
  }, [refreshAudioDevices])

  useEffect(() => {
    if (screen !== 'exam' && screen !== 'lobby' && screen !== 'pre-check') return
    let lastSecond = -1
    const intervalId = window.setInterval(() => {
      const now = serverNow()
      const second = Math.floor(now / 1000)
      if (second !== lastSecond) {
        lastSecond = second
        setClockNow(now)
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen])

  useEffect(() => {
    if (screen !== 'pre-check' || ticket?.directCheckInVerificationStatus !== 'PENDING') return
    let cancelled = false
    const refreshVerification = async () => {
      try {
        const refreshed = await apiClient.getCurrentTicket()
        if (cancelled) return
        setTicket(refreshed)
        if (refreshed.directCheckInVerificationStatus === 'CONFIRMED') {
          setNotice('Giám thị đã xác nhận đối chiếu trực tiếp. Bạn có thể hoàn tất kiểm tra và vào phòng chờ.')
        }
      } catch {
        // The existing connectivity indicator reports outages; polling remains silent while retrying.
      }
    }
    void refreshVerification()
    const intervalId = window.setInterval(() => void refreshVerification(), 3_000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [apiClient, screen, ticket?.directCheckInVerificationStatus])

  useEffect(() => {
    if (screen !== 'exam' || !ticket || !transcriptReviewPending) return
    const intervalId = window.setInterval(() => {
      setTranscriptBufferRemaining((current) => Math.max(0, current - 1))
    }, 1000)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket, transcriptReviewPending])

  useEffect(() => {
    if (screen !== 'exam' || !ticket || !transcriptReviewPending || transcriptBufferRemaining > 0) return
    if (submitInFlightRef.current || completeQuestionPromiseRef.current) return
    if (pendingTranscriptAudioRef.current) {
      const editCheck = evaluateTranscriptEdit(
        initialTranscriptRef.current,
        transcriptDraftRef.current,
      )
      if (editCheck.isExceeded) {
        const reverted = lastValidTranscriptRef.current || initialTranscriptRef.current
        transcriptDraftRef.current = reverted
        setTranscriptDraft(reverted)
      }
      void completeQuestion(true)
    }
  }, [screen, ticket, transcriptReviewPending, transcriptBufferRemaining])

  useEffect(() => () => stopMicrophone(), [stopMicrophone])

  useEffect(() => {
    submitExamRef.current = submitExam
    completeActiveSlotRef.current = completeActiveSlot
    completeActiveSectionRef.current = completeActiveSection
    flushPendingTurnDraftsRef.current = flushPendingTurnDrafts
    syncTicketStateFromServerRef.current = syncTicketStateFromServer
  })

  useEffect(() => {
    if (screen !== 'exam' || !ticket) return
    const deadline = getExamDeadlineMs(ticket)
    if (deadline === null) return
    const intervalId = window.setInterval(() => {
      const now = serverNow()
      setClockNow(now)
      if (
        now >= deadline &&
        !autoSubmitTriggeredRef.current && !waitingSince &&
        !sectionTransitionInFlightRef.current &&
        !busyRef.current &&
        !submitInFlightRef.current &&
        !completeQuestionPromiseRef.current &&
        now - lastAutoSubmitAttemptRef.current >= 2000
      ) {
        autoSubmitTriggeredRef.current = true
        lastAutoSubmitAttemptRef.current = now
        void submitExamRef.current(true)
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket, waitingSince])

  useEffect(() => {
    if (screen !== 'exam' || !ticket || waitingSince || !hasSectionRuntime(ticket)) return
    const activeSection = getActiveSectionState(ticket)
    if (!activeSection || activeSection.status !== 'IN_PROGRESS') return
    const intervalId = window.setInterval(() => {
      const remaining = getSectionRemainingSeconds(ticketRef.current ?? ticket, serverNow())
      if (
        remaining === 0 &&
        sectionTimeoutTriggeredRef.current !== activeSection.sectionId &&
        !sectionTransitionInFlightRef.current &&
        !submitInFlightRef.current
      ) {
        sectionTimeoutTriggeredRef.current = activeSection.sectionId
        void completeActiveSectionRef.current('SECTION_TIMEOUT', true)
      }
    }, 1000)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket, waitingSince])

  useEffect(() => {
    if (screen !== 'exam' || waitingSince || !ticket?.activeSlotId || !isStrictSlotTimersSection(ticket)) return
    const slot = ticket.slotStates?.find(item => item.slotId === ticket.activeSlotId)
    const slotDeadline = slot?.deadlineUtc ?? ticket.activeSlotDeadlineUtc
    if (!slotDeadline) return
    const intervalId = window.setInterval(() => {
      const now = serverNow()
      if (Date.parse(slotDeadline) <= now && now < (getExamDeadlineMs(ticket) ?? Infinity) &&
          !submitInFlightRef.current && !sectionTransitionInFlightRef.current) {
        window.clearInterval(intervalId)
        void completeActiveSlotRef.current('SLOT_TIMEOUT', true)
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket, waitingSince])

  async function uploadAndSubmitTurn(
    currentTicket: StudentWorkstationTicket,
    questionId: string,
    followUpIndex: number,
    parentSubmissionId: string | null,
    followUpPrompt: string | null,
    audio: Blob,
    rawVoiceTranscript: string | null,
    finalTranscript: string,
    isManuallyEdited: boolean,
    timeSpentSeconds: number,
    timestampsWhisper: string | null = null,
    questionItemId: string | null = null,
  ) {
    try {
      const existingDrafts = await loadTicketTurnDrafts(currentTicket.id)
      const draftKey = buildTurnDraftKey(currentTicket.id, questionId, followUpIndex, questionItemId)
      const existingDraft = existingDrafts.find((item) => item.metadata.draftKey === draftKey)
      const response = await executeTurnUploadAndSubmit({
        apiClient,
        ticket: currentTicket,
        questionId,
        questionItemId,
        followUpIndex,
        parentSubmissionId,
        followUpPrompt,
        audio,
        rawVoiceTranscript,
        finalTranscript,
        timestampsWhisper: timestampsWhisper ?? existingDraft?.metadata.timestampsWhisper ?? null,
        isManuallyEdited,
        timeSpentSeconds,
        nowMs: serverNow(),
        resume: existingDraft?.metadata,
      })
      const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
      setPendingTurnDraftsCount(remainingDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
      return response
    } catch (turnError) {
      try {
        const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
        setPendingTurnDraftsCount(remainingDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
      } catch {
        setPendingTurnDraftsCount((current) => Math.max(current, 1))
      }
      throw turnError
    }
  }

  const deferredSections = useRef(new Set<string>())
  const manualTimes = useRef(new Map<string, string>())
  const partReplay = useRef(new KeyedQueue())
  const deferredRevision = useRef<string | undefined>(undefined)
  const recoveryTick = useRef<() => Promise<void>>(async () => {})
  const recoveryRunning = useRef(false)
  const [syncProblem, setSyncProblem] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)
  const unreadableDraft = useRef<{ ticketId: string; incident: RecoveryIncident } | null>(null)

  async function readWritingForRecovery(ticketId: string) {
    try {
      const drafts = await loadTicketWritingDrafts(ticketId)
      if (unreadableDraft.current?.ticketId === ticketId) unreadableDraft.current = null
      return drafts
    } catch (error) {
      // A failed read must neither silence monitoring nor report a clean queue.
      if (ticketRef.current?.id === ticketId && !examTerminatedRef.current) {
        if (unreadableDraft.current?.ticketId !== ticketId) {
          unreadableDraft.current = { ticketId, incident: {
            id: crypto.randomUUID(), kind: 'STORAGE_ERROR', detectedAt: new Date(serverNow()).toISOString(),
          } }
        }
        const minimum = Math.max(1, pendingCount, syncReport.current?.ticketId === ticketId ? syncReport.current.pendingCount : 0)
        setPendingCount(minimum)
        if (navigator.onLine) {
          await apiClient.reportRecovery(ticketId, minimum, unreadableDraft.current.incident).catch(() => undefined)
        }
      }
      throw error
    }
  }
  const incidents = useRef(new Map<string, RecoveryIncident>())

  async function readPendingRecovery(ticketId: string) {
    const [drafts, essays] = await Promise.all([loadTicketTurnDrafts(ticketId), readWritingForRecovery(ticketId)])
    return pendingRecoveryData(drafts, essays, deferredSections.current.size,
      lastSyncedWritingHashByKeyRef.current, lastSyncedWritingVersionByKeyRef.current)
  }

  function reportPending(source: StudentWorkstationTicket, issue?: Omit<RecoveryIncident, 'id' | 'detectedAt'> & { detectedAt?: string }) {
    return reportQueue.current.run(source.id, async () => {
      if (ticketRef.current?.id !== source.id || examTerminatedRef.current) return
      const { audio, writing, pending } = await readPendingRecovery(source.id)
      setPendingCount(pending)
      if (issue) {
        const key = JSON.stringify([source.id, issue.kind, issue.questionId, issue.questionItemId, issue.captureId])
        if (!incidents.current.has(key)) incidents.current.set(key, {
          ...issue, id: crypto.randomUUID(), detectedAt: issue.detectedAt ?? new Date(serverNow()).toISOString(),
        })
      }
      if (!navigator.onLine) return
      const sealKey = await window.kioskApi?.beginSealClock?.(source.id).catch(() => undefined)
      const report = await apiClient.reportRecovery(source.id, pending, undefined, sealKey)
      if (report?.ticketId !== source.id || !Array.isArray(report.incidents) || ticketRef.current?.id !== source.id) return
      syncReport.current = report
      if (report.postShift) {
        // Re-register only sealed, queued answers. Closed shifts never create new seals.
        const candidates = [
          ...audio.filter(d => ownsRecording(source, d.metadata)).map(({ metadata: m }) => ({
            questionId: m.questionId, questionItemId: m.questionItemId, followUpIndex: m.followUpIndex,
            captureId: m.sha256, seal: m.seal,
          })),
          ...writing.filter(w => w.sealedAt).map(w => ({
            questionId: w.questionId, questionItemId: w.questionItemId, followUpIndex: 0,
            captureId: w.contentHash, seal: w.seal,
          })),
        ]
        for (const candidate of candidates) {
          if (ticketRef.current?.id !== source.id) return
          if (!candidate.captureId || !candidate.seal) continue
          const known = deliveryDecision(syncReport.current, source.id, candidate.questionId,
            candidate.questionItemId, candidate.followUpIndex, candidate.captureId)
          if (known?.postShiftVerified || known?.status === 'REJECTED' || known?.status === 'RESOLVED') continue
          try {
            const updated = await apiClient.reportRecovery(source.id, pending, {
              ...candidate, id: crypto.randomUUID(), kind: 'SYNC_TIMEOUT', detectedAt: new Date(serverNow()).toISOString(),
            })
            if (ticketRef.current?.id !== source.id || updated.ticketId !== source.id) return
            syncReport.current = updated
          } catch (error) {
            if (!(error instanceof ApiProblemError && [400, 409, 422].includes(error.status))) throw error
          }
        }
        setRecordingRecoveryReport(syncReport.current)
        return
      }
      const now = serverNow()
      const late = (questionId: string) => {
        const sectionId = source.questions.find(q => q.questionId === questionId)?.sectionId
        const end = source.sectionStates?.find(s => s.sectionId === sectionId)?.deadlineUtc
        return needsLateApproval(Math.min(end ? Date.parse(end) : Infinity, getExamDeadlineMs(source) ?? Infinity), now)
      }
      type Proof = Omit<RecoveryIncident, 'id' | 'detectedAt'> & { id?: string; detectedAt?: string }
      const proofs: Proof[] = await invalidExpiredTakes(source.id)
      for (const { metadata: m } of audio) {
        const started = m.deliveryStartedAt ?? (waitingSince ? new Date(waitingSince).toISOString() : undefined)
        const kind = m.seal || isTimedRoleplay(source.questions.find(q => q.questionId === m.questionId))
          ? writingIssue(started, now, shiftEnd(source), late(m.questionId))
          : deliveryIssue(started, now, late(m.questionId))
        if (m.sha256 && kind && !deliveryDecision(report, source.id, m.questionId, m.questionItemId, m.followUpIndex, m.sha256))
          proofs.push({ kind, questionId: m.questionId, followUpIndex: m.followUpIndex,
            questionItemId: m.questionItemId, captureId: m.sha256, detectedAt: started })
      }
      for (const w of writing) {
        const kind = writingIssue(w.sealedAt, now, shiftEnd(source), late(w.questionId))
        if (kind && !deliveryDecision(report, source.id, w.questionId, w.questionItemId, 0, w.contentHash))
          proofs.push({ kind, questionId: w.questionId, questionItemId: w.questionItemId,
            captureId: w.contentHash, detectedAt: w.sealedAt })
      }
      if (!pending && waitingSince && needsLateApproval(Date.parse(shiftEnd(source)), now) &&
          !report.incidents.some(i => i.kind === 'SYNC_TIMEOUT')) proofs.push({ kind: 'SYNC_TIMEOUT' })
      for (const proof of proofs) {
        const key = JSON.stringify([source.id, proof.kind, proof.questionId, proof.questionItemId, proof.captureId, proof.followUpIndex])
        if (!incidents.current.has(key)) incidents.current.set(key, {
          ...proof, id: proof.id ?? crypto.randomUUID(), detectedAt: proof.detectedAt ?? new Date(now).toISOString(),
        })
      }
      for (const [key, incident] of incidents.current) {
        if (ticketRef.current?.id !== source.id) return
        if (!report.incidents.some(i => i.kind === incident.kind && i.questionId == incident.questionId &&
            i.questionItemId == incident.questionItemId && i.captureId == incident.captureId && (incident.kind === 'NO_VALID_RECORDING' || (i.followUpIndex ?? 0) === (incident.followUpIndex ?? 0)))) {
          try {
            syncReport.current = await apiClient.reportRecovery(source.id, pending, incident)
          } catch (reportError) {
            if (!isPermanentIncidentRejection(reportError)) throw reportError
          }
        }
        incidents.current.delete(key)
      }
      if (ticketRef.current?.id === source.id) setRecordingRecoveryReport(syncReport.current)
    })
  }

  // A later part must never upload before the server accepts the previous handoff.
  async function replayParts(source: StudentWorkstationTicket) {
    return partReplay.current.run(source.id, async () => {
      let updated = source
      const revision = deferredRevision.current
      const current = () => ticketRef.current?.id === source.id && deferredRevision.current === revision && !examTerminatedRef.current
      for (const sectionId of [...deferredSections.current]) {
        if (!current()) throw new Error('STALE_SECTION_JOURNAL')
        const offlineCompletedAtUtc = manualTimes.current.get(sectionId)
        // Timeouts and manual transitions share the same receipt barrier.
        await flushActiveWritingDraftBeforeTransition(updated, false, 'section', sectionId)
        await flushPendingTurnDrafts(updated, false, false, sectionId)
        const remaining = await loadTicketTurnDrafts(source.id)
        if (remaining.some(({metadata: m}) => !isUnconfirmedTake(m) &&
          (m.sectionId ?? source.questions.find(q => q.questionId === m.questionId)?.sectionId) === sectionId))
          throw new Error('Vẫn còn bản ghi đang chờ đồng bộ.')
        if (!current()) throw new Error('STALE_SECTION_JOURNAL')
        const response = await apiClient.completeSection(source.id, sectionId, {
          reason: offlineCompletedAtUtc ? 'MANUAL_NEXT' : 'SECTION_TIMEOUT',
          confirmUnanswered: true, offlineCompletedAtUtc,
        })
        if (!current()) throw new Error('STALE_SECTION_JOURNAL')
        updated = mergeSectionRuntime(ticketRef.current ?? updated, response)
        if (deferredSections.current.size === 1) {
          await persistParts(source, apiClient.getDeviceId() ?? '', new Set(), undefined, revision)
          if (!current()) throw new Error('STALE_SECTION_JOURNAL')
          deferredRevision.current = undefined
        }
        deferredSections.current.delete(sectionId)
        manualTimes.current.delete(sectionId)
      }
      return updated
    })
  }

  recoveryTick.current = async () => {
    const source = ticketRef.current
    if (!source || screenRef.current !== 'exam' || examTerminatedRef.current ||
        recoveryRunning.current || submitInFlightRef.current || sectionTransitionInFlightRef.current) return
    recoveryRunning.current = true
    try {
      await reportPending(source)
      if (!navigator.onLine || ticketRef.current?.id !== source.id || conversation.signal.aborted) return
      if (syncReport.current?.ticketId === source.id && syncReport.current.postShift) {
        await Promise.all([flushPendingTurnDrafts(source, true, true), drainSealedWriting(source)])
        return
      }
      const hadHandoffs = deferredSections.current.size > 0
      if (hadHandoffs) {
        const updated = await replayParts(source)
        if (ticketRef.current?.id !== source.id || sectionTransitionInFlightRef.current || deferredSections.current.size) return
        ticketRef.current = updated
        setTicket(updated)
        if (updated.activeSectionId !== source.activeSectionId) {
          setQuestionIndex(firstQuestionIndexForActiveScope(updated, completedMainIdsRef.current))
          setActiveQuestionItemId(null)
        }
      }
      if (!submitInFlightRef.current && !sectionTransitionInFlightRef.current && !completeQuestionPromiseRef.current) {
        const latest = ticketRef.current
        if (latest?.id !== source.id || conversation.signal.aborted) return
        await Promise.all([flushPendingTurnDrafts(latest, true, true), drainSealedWriting(latest)])
        if (hadHandoffs) await reportPending(latest)
      }
      setSyncProblem(false)
    } catch (problem) {
      setSyncProblem(true)
      if (!runtimeInfo.isPackaged) console.warn('Exam sync deferred', problem instanceof ApiProblemError ? problem.status : 'local/network')
    } finally { recoveryRunning.current = false }
  }

  useEffect(() => {
    if (screen !== 'exam' || !ticket || !isOnline) return
    const run = () => void recoveryTick.current()
    run()
    const timer = window.setInterval(run, apiConnected ? 15000 : 5000)
    return () => window.clearInterval(timer)
  }, [screen, ticket?.id, ticket?.activeSectionId, isOnline, apiConnected])

  useEffect(() => {
    setExitCheck('waiting')
    if (screen !== 'exam' || !ticket?.id || !waitingSince || !savedFinal) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void verifyExit(savedFinal).then(() => {
        if (!cancelled) setExitCheck('safe')
      }).catch(() => {
        if (!cancelled) setExitCheck('failed')
      })
    }, Math.max(0, waitingSince + finalRetryMs - serverNow()))
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [screen, ticket?.id, waitingSince, savedFinal])

  useEffect(() => {
    if (screen !== 'exam' || !waitingSince || !isOnline) return
    const timer = window.setInterval(() => {
      if (submitInFlightRef.current || sectionTransitionInFlightRef.current) return
      void submitExamRef.current(true)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [waitingSince, screen, isOnline])

  // Recover verified AI compensation without resetting the active answer/editor or applying it twice.
  async function refreshFollowUpClock(source: StudentWorkstationTicket, submissionId?: string, questionId?: string, recoverIndex?: number) {
    const state = await apiClient.getTicketState(source.id).catch(() => null)
    const live = ticketRef.current
    if (conversation.signal.aborted || !state || !live || state.ticketId !== source.id || live.id !== source.id ||
        live.activeSectionId !== source.activeSectionId || live.activeSlotId !== source.activeSlotId ||
        (state.activeSectionId ?? null) !== (live.activeSectionId ?? null) ||
        (state.activeSlotId ?? null) !== (live.activeSlotId ?? null) ||
        submitInFlightRef.current || sectionTransitionInFlightRef.current || deferredSections.current.size ||
        screenRef.current !== 'exam' || examTerminatedRef.current) return
    if (submissionId && questionId) {
      const row = state.followUps.find(turn => turn.submissionId === submissionId && turn.questionId === questionId)
      if (!row || (state.resumeState && state.resumeState !== 'ACTIVE')) return
      if (row.roleplayFinished) {
        finishedRoleplays.current.add(source.id + ':' + questionId)
        pendingFollowUps.current.delete(questionId)
        conversation.mark(questionId, Number.MAX_SAFE_INTEGER, 'complete', live)
      } else if (recoverIndex !== undefined && row.followUpIndex === recoverIndex &&
        row.followUpGenerationStatus === 'SKIPPED_SYSTEM_ERROR' && row.retryAttempts !== undefined &&
        !state.followUps.some(turn => turn.questionId === questionId && turn.followUpIndex > recoverIndex)) {
        // Recover the server counter after an incomplete response. Never assume zero retries.
        conversation.mark(questionId, recoverIndex, 'review', live, undefined, { submissionId, retryAttempts: row.retryAttempts })
      }
    }
    // The normal heartbeat remains authoritative if the refresh failed or a newer update has already arrived.
    if (live.examDeadlineUtc && (!state.examDeadlineUtc || Date.parse(state.examDeadlineUtc) < Date.parse(live.examDeadlineUtc))) return
    applyServerTime(state.serverUtcNow)
    const refreshed = mergeSectionRuntime(live, {
      examDeadlineUtc: state.examDeadlineUtc,
      sectionStates: state.sectionStates,
      slotStates: state.slotStates,
      activeSlotDeadlineUtc: state.activeSlotDeadlineUtc,
      activeSlotRemainingSeconds: state.activeSlotRemainingSeconds,
    })
    ticketRef.current = refreshed
    setTicket(refreshed)
  }

  async function fetchQueuedFollowUp(source: StudentWorkstationTicket, key: string, questionId: string, submissionId: string, hasTranscript: boolean, index: number, retryAttempt?: 1 | 2) {
    const question = source.questions.find(q => q.questionId === questionId)
    const roleplay = !!question && presentationKind(question) === 'AI_ROLEPLAY'
    const timed = isTimedRoleplay(question)
    const audioOnly = timed && question?.roleplayResponseMode === 'AUDIO_ONLY'
    const budget = () => getFollowUpWaitBudgetMs(ticketRef.current ?? source, serverNow(), hasTranscript, audioOnly)
    let deadline = Date.now() + budget()
    const visible = () => timed ? activeQuestionRef.current === questionId : currentTurn.current === key
    const current = () => !conversation.signal.aborted && ticketRef.current?.id === source.id && ticketRef.current.activeSectionId === source.activeSectionId
      && ticketRef.current.activeSlotId === source.activeSlotId
      && !finishedRoleplays.current.has(source.id + ':' + questionId)
      && !sectionTransitionInFlightRef.current
      && !submitInFlightRef.current && !examTerminatedRef.current
    let requested = false
    let checkedTurn = false
    const checkAt = Date.now() + 30_000
    while (current() && budget() > 0 && (timed || requested || canRequestFollowUpForActiveScope(source, serverNow()))) {
      if (roleplay && screenRef.current === 'exam' && (!navigator.onLine || !connectedRef.current)) {
        await new Promise(resolve => window.setTimeout(resolve, FOLLOW_UP_POLL_INTERVAL_MS))
        // Retry the same accepted submission, never submit a second recording.
        deadline = Date.now() + budget()
        continue
      }
      if (!budget()) break
      if (timed && Date.now() >= checkAt && !checkedTurn) {
        checkedTurn = true
        await refreshFollowUpClock(source, submissionId, questionId)
        if (!current() || !budget()) return
      }
      if (Date.now() >= deadline) {
        if (!timed) break
        // Poll the same idempotent turn until a terminal state, Finish or the real deadline.
        deadline = Date.now() + budget()
      }
      let result
      try {
        requested = true
        result = await apiClient.requestNextFollowUp(source.id, submissionId,
          AbortSignal.any([conversation.signal, AbortSignal.timeout(Math.max(1, deadline - Date.now()))]), retryAttempt)
      } catch (error) {
        if (!current()) return
        if (!roleplay || !isTransientFollowUpFailure(error)) throw error
        await new Promise(resolve => window.setTimeout(resolve, FOLLOW_UP_POLL_INTERVAL_MS))
        continue
      }
      if (!current()) return
      if (!budget()) break
      if (result.isProcessing) {
        // Poll the accepted turn. Only a deliberate click can spend another retry.
        retryAttempt = undefined
        await new Promise(resolve => window.setTimeout(resolve, FOLLOW_UP_POLL_INTERVAL_MS))
        continue
      }
      if (timed && (result.questionId !== questionId || result.parentSubmissionId !== submissionId ||
          (result.hasMoreFollowUp && result.followUpIndex !== index + 1))) throw new Error('Wrong reply scope')
      if (result.hasMoreFollowUp && (result.followUpPrompt || audioOnly)) {
        const next = { questionId, parentSubmissionId: result.parentSubmissionId, prompt: audioOnly ? '' : (result.followUpPrompt ?? ''),
          roleplayPlaybackState: result.roleplayPlaybackState,
          followUpIndex: result.followUpIndex, maxFollowUpQuestions: result.maxFollowUpQuestions }
        pendingFollowUps.current.set(questionId, next)
        conversation.mark(questionId, result.followUpIndex, timed ? 'ready' : 'answering', source)
        if (visible()) setActiveFollowUp({ ...next, autoPlay: screenRef.current === 'exam' })
        if (!timed || !visible()) setNotice(timed ? t('Có phản hồi mới trong hội thoại.', 'Your conversation has a new reply.') : 'Câu hỏi phụ đã sẵn sàng.')
      } else {
        pendingFollowUps.current.delete(questionId)
        const failed = timed && result.outcome === 'SYSTEM_ERROR'
          ? { submissionId, retryAttempts: result.retryAttempts } : undefined
        conversation.mark(questionId, index, timed || result.outcome === 'SYSTEM_ERROR' ? 'review' : 'complete', source, undefined, failed)
        if (visible()) setActiveFollowUp(null)
      }
      if (roleplay) void refreshFollowUpClock(source, submissionId, questionId,
        timed && !result.hasMoreFollowUp && result.retryAttempts === undefined ? index : undefined)
      return
    }
    if (roleplay && current()) {
      pendingFollowUps.current.delete(questionId)
      if (visible()) setActiveFollowUp(null)
      conversation.mark(questionId, index, 'unavailable', source)
    }
  }

  function requestReply(source: StudentWorkstationTicket, key: string, questionId: string, submissionId: string, hasTranscript: boolean, index: number, retryAttempt?: 1 | 2) {
    // A resumed session may need the same submission before the aborted request has settled.
    const owner = conversation.signal
    const pending = fetchingReplies.current.get(submissionId)
    if (owner.aborted || (pending && !pending.aborted) || finishedRoleplays.current.has(source.id + ':' + questionId)) return
    fetchingReplies.current.set(submissionId, owner)
    conversation.mark(questionId, index, 'thinking', source)
    void fetchQueuedFollowUp(source, key, questionId, submissionId, hasTranscript, index, retryAttempt)
      .catch(() => {
        if (conversation.signal.aborted || ticketRef.current?.id !== source.id ||
            ticketRef.current.activeSectionId !== source.activeSectionId || ticketRef.current.activeSlotId !== source.activeSlotId ||
            finishedRoleplays.current.has(source.id + ':' + questionId)) return
        pendingFollowUps.current.delete(questionId)
        if (currentTurn.current === key) setActiveFollowUp(null)
        conversation.mark(questionId, index, 'unavailable', source)
        if (isTimedRoleplay(source.questions.find(q => q.questionId === questionId))) {
          void refreshFollowUpClock(source, submissionId, questionId, index)
        }
      }).finally(() => {
        if (fetchingReplies.current.get(submissionId) === owner) fetchingReplies.current.delete(submissionId)
      })
  }

  function retryConversation() {
    const source = ticketRef.current
    const q = source?.questions[questionIndex]
    const failed = conversation.failedReply
    if (!source || !q || !failed || !isTimedRoleplay(q) || q.roleplayFinished ||
        source.id !== ticket?.id || source.activeSectionId !== ticket.activeSectionId ||
        source.activeSlotId !== ticket.activeSlotId || activeQuestionRef.current !== q.questionId ||
        screenRef.current !== 'exam' || recordingRef.current || conversation.signal.aborted ||
        submitInFlightRef.current || sectionTransitionInFlightRef.current || examTerminatedRef.current ||
        !connectedRef.current || !navigator.onLine || !getFollowUpWaitBudgetMs(source, serverNow(), false)) return
    if (failed.retryAttempts !== 0 && failed.retryAttempts !== 1) return
    requestReply(source, buildTurnDraftKey(source.id, q.questionId, failed.index), q.questionId,
      failed.submissionId, false, failed.index, failed.retryAttempts === 0 ? 1 : 2)
  }

  async function reportUploadFailure(source: StudentWorkstationTicket, question: string, item: string | null | undefined,
    turn: number, hash: string | null, error: unknown) {
    if (!(error instanceof ApiProblemError) || ![400, 409, 422].includes(error.status) ||
        isSubmissionAlreadyExistsError(error) || classifyByodConflict(error) || isTicketLockedError(error)) return
    const approved = deliveryDecision(syncReport.current, source.id, question, item, turn, hash)
    if (syncReport.current?.postShift || approved?.status !== 'LATE_ALLOWED') return
    const { id, kind, questionId, questionItemId, captureId, detectedAt } = approved
    const result = await apiClient.reportRecovery(source.id, (await readPendingRecovery(source.id)).pending,
      { id, kind, questionId, questionItemId, captureId, detectedAt, followUpIndex: turn, evidenceCode: 'UPLOAD_REJECTED' })
    if (ticketRef.current?.id === result.ticketId) syncReport.current = result
  }

  async function flushPendingTurnDrafts(
    currentTicket: StudentWorkstationTicket,
    requestFollowUp = false,
    queuedOnly = false,
    onlySectionId?: string,
  ): Promise<void> {
    if (!onlySectionId && deferredSections.current.size) return
    await audioUploads.current.run(currentTicket.id, () => flushPendingTurnDraftsQueue({
      apiClient,
      ticket: currentTicket,
      requestFollowUp,
      nowMs: serverNow(),
      onDraftsCountChange: setPendingTurnDraftsCount,
      queuedOnly,
      postShift: syncReport.current?.ticketId === currentTicket.id && syncReport.current.postShift,
      onlySectionId,
      canSend: ({ metadata: m }) => {
        if (!ownsRecording(currentTicket, m) || (m.deviceId && m.deviceId !== apiClient.getDeviceId())) {
          throw new Error('Invalid recording scope')
        }
        const decision = deliveryDecision(syncReport.current, currentTicket.id, m.questionId, m.questionItemId, m.followUpIndex, m.sha256)
        if (syncReport.current?.postShift) return !!m.seal && !!decision?.postShiftVerified && decision.status === 'LATE_ALLOWED'
        return !decision || ['LATE_ALLOWED', 'RESOLVED'].includes(decision.status)
      },
      onRejected: ({ metadata: m }, error) => reportUploadFailure(currentTicket, m.questionId, m.questionItemId,
        m.followUpIndex, m.sha256, error),
      onAccepted: ({ metadata }, result) => {
        if (!metadata.queued || ticketRef.current?.id !== currentTicket.id) return
        const { questionId, questionItemId, draftKey } = metadata
        const question = currentTicket.questions.find(q => q.questionId === questionId)
        if (!question) return
        if (metadata.followUpIndex === 0) {
          if (questionItemId && !submittedQuestionItemIdsRef.current.includes(questionItemId)) {
            submittedQuestionItemIdsRef.current = [...submittedQuestionItemIdsRef.current, questionItemId]
            setSubmittedQuestionItemIds(submittedQuestionItemIdsRef.current)
            setSubmittedItemAnswers(old => ({ ...old, [questionItemId]: metadata.transcriptWhisper }))
          }
          if (!completedMainIdsRef.current.includes(questionId) &&
              (!question.items?.length || question.items.every(item => submittedQuestionItemIdsRef.current.includes(item.id)))) {
            completedMainIdsRef.current = [...completedMainIdsRef.current, questionId]
            setCompletedMainIds(completedMainIdsRef.current)
          }
        }
        setTakes(old => ({ ...old, [draftKey]: { count: metadata.reviewCount ?? 1, isFinalized: true } }))
        if (conversation.signal.aborted || metadata.sectionId !== ticketRef.current.activeSectionId || !requestFollowUp) return
        if (finishedRoleplays.current.has(currentTicket.id + ':' + questionId)) return
        if (result.canRequestFollowUp && resolveQuestionPolicy(question, currentTicket).hasFollowUp) {
          requestReply(currentTicket, draftKey, questionId, result.submissionId, Boolean(metadata.transcriptWhisper?.trim()), metadata.followUpIndex)
        } else {
          const failed = result.followUpGenerationStatus === 'SKIPPED_SYSTEM_ERROR'
            ? { submissionId: result.submissionId, retryAttempts: result.retryAttempts } : undefined
          conversation.mark(questionId, metadata.followUpIndex, isTimedRoleplay(question) ? 'review' : 'complete', currentTicket, undefined, failed)
          if (metadata.followUpIndex > 0) {
            pendingFollowUps.current.delete(questionId)
            if (currentTurn.current === draftKey) setActiveFollowUp(null)
          }
        }
      },
      onTakeAccepted: (key, count, audio) => {
        if (ticketRef.current?.id !== currentTicket.id) return
        setTakes(current => {
          const previous = current[key]
          if (previous?.isFinalized || (previous?.count ?? 0) >= count) return current
          return { ...current, [key]: { count, selectedTakeNumber: count,
            takes: [...(previous?.takes ?? []), { takeNumber: count, audio }] } }
        })
      },
      onByodConflict: (conflict) => handleByodConflict(conflict, describeByodConflict(conflict)),
      onTicketLocked: (lockError) => lockWithReason('SERVER_LOCKED', errorMessage(lockError)),
      onSectionLocked: async () => {
        if (!queuedOnly && !deferredSections.current.size && ticketRef.current?.id === currentTicket.id) {
          await syncTicketStateFromServer(currentTicket)
        }
      },
    }))
    if (currentTicket.questions.some(isTimedRoleplay) && navigator.onLine) {
      await flushRoleplayDecisions(apiClient, currentTicket)
    }
  }

  const [retryVersion, setRetryVersion] = useState(false)
  const [versionError, setVersionError] = useState('')
  async function handleLogin(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!runtimeReady) {
      setError('Hệ thống Kiosk đang khởi tạo định danh thiết bị. Vui lòng chờ trong giây lát.')
      return
    }
    if (!username.trim() || !password) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu.')
      return
    }
    if (runtimeInfo.deviceId && isValidKioskDeviceId(runtimeInfo.deviceId)) {
      apiClient.setDeviceId(runtimeInfo.deviceId)
    }
    sessionRevokedRef.current = false
    byodConflictRef.current = false
    examTerminatedRef.current = false
    setBusy(true)
    setError('')
    setNotice('')
    updateSecurityWarning('', null)
    try {
      const response = await apiClient.login(username.trim(), password)
      if (!isStudentRole(response.user.role)) {
        apiClient.clearSession()
        throw new Error('Tài khoản này không có vai trò sinh viên cho kiosk phòng thi.')
      }
      setStudentName(response.user.fullName)
      setStudentCode(response.user.studentCode?.trim() || username.trim())
      setMustChangePassword(response.mustChangePassword)
      if (response.mustChangePassword) {
        screenRef.current = 'sign-in'
        setScreen('sign-in')
        setNotice('Tài khoản cần đổi mật khẩu trước khi vào phòng thi.')
        return
      }
      setPassword('')
      setNewPassword('')
      await continueAfterAuthentication()
    } catch (loginError) {
      if (sessionRevokedRef.current) return
      const conflict = classifyByodConflict(loginError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      apiClient.clearSession()
      await window.kioskApi?.enterSignInMode?.().catch(() => undefined)
      if (isKioskUpgradeRequiredError(loginError)) {
        setPassword('')
        setVersionError(describeKioskUpgradeRequired(loginError, runtimeInfo.kioskVersion))
      } else setError(errorMessage(loginError))
    } finally {
      setBusy(false)
    }
  }

  async function handleChangePassword(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (newPassword.length < 8) {
      setError('Mật khẩu mới phải có ít nhất 8 ký tự.')
      return
    }
    sessionRevokedRef.current = false
    byodConflictRef.current = false
    examTerminatedRef.current = false
    setBusy(true)
    setError('')
    try {
      const response = await apiClient.changePassword(password, newPassword)
      setMustChangePassword(response.mustChangePassword)
      setPassword('')
      setNewPassword('')
      try {
        await continueAfterAuthentication()
      } catch (ticketError) {
        if (sessionRevokedRef.current) return
        screenRef.current = 'waiting-ticket'
        setScreen('waiting-ticket')
        setError(errorMessage(ticketError))
      }
    } catch (passwordError) {
      if (sessionRevokedRef.current) return
      if (passwordError instanceof ApiProblemError && passwordError.status === 401) {
        handleCancelChangePassword()
        await window.kioskApi?.enterSignInMode?.().catch(() => undefined)
      }
      setError(isKioskUpgradeRequiredError(passwordError)
        ? describeKioskUpgradeRequired(passwordError, runtimeInfo.kioskVersion)
        : errorMessage(passwordError))
    } finally {
      setBusy(false)
    }
  }

  function handleCancelChangePassword(): void {
    sessionRevokedRef.current = false
    byodConflictRef.current = false
    examTerminatedRef.current = false
    resetSessionState()
    setError('')
    setNotice('')
    screenRef.current = 'sign-in'
    setScreen('sign-in')
  }

  async function continueAfterAuthentication(): Promise<void> {
    try {
      setRetryVersion(false)
      const nextScreen = await loadTicket()
      screenRef.current = nextScreen
      setScreen(nextScreen)
    } catch (ticketError) {
      if (isKioskUpgradeRequiredError(ticketError)) {
        apiClient.clearSession()
        await window.kioskApi?.enterSignInMode?.()
        setPassword('')
        setVersionError(describeKioskUpgradeRequired(ticketError, runtimeInfo.kioskVersion))
        screenRef.current = 'sign-in'
        setScreen('sign-in')
        return
      }
      if (ticketError instanceof VersionUnavailable || ticketError instanceof TypeError ||
          (ticketError instanceof ApiProblemError && (ticketError.status >= 500 || ticketError.status === 0 ||
            ticketError.message.includes('KIOSK_VERSION_UNAVAILABLE') || ticketError.problem.detail?.includes('KIOSK_VERSION_UNAVAILABLE')))) {
        setRetryVersion(true)
        setVersionError(new VersionUnavailable().message)
        screenRef.current = 'sign-in'
        setScreen('sign-in')
        return
      }
      const conflict = classifyByodConflict(ticketError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      if (ticketError instanceof ApiProblemError && ticketError.status === 404) {
        setNotice('Đăng nhập thành công. Tài khoản chưa được cấp vé thi cho ca hiện tại; hãy thử lại sau khi Khảo thí phân bổ vé.')
        screenRef.current = 'waiting-ticket'
        setScreen('waiting-ticket')
        return
      }
      throw ticketError
    }
  }

  async function retryTicketLoad(): Promise<void> {
    sessionRevokedRef.current = false
    byodConflictRef.current = false
    examTerminatedRef.current = false
    setBusy(true)
    setError('')
    setNotice('')
    setVersionError('')
    updateSecurityWarning('', null)
    try {
      await continueAfterAuthentication()
    } catch (ticketError) {
      if (sessionRevokedRef.current) return
      setError(errorMessage(ticketError))
    } finally {
      setBusy(false)
    }
  }

  function hydrateTicketProgressFromQuestions(
    targetTicket: StudentWorkstationTicket,
    followUps: readonly WorkstationFollowUpItem[],
    serverSubmittedItemIds: readonly string[] = [],
  ): { mergedSubmittedItemIds: string[]; doneMainIds: string[] } {
    const mergedSubmittedItemSet = new Set<string>([
      ...(targetTicket.submittedQuestionItemIds ?? []),
      ...serverSubmittedItemIds,
    ])
    const finalizedAnswers: Record<string, string> = {}

    for (const question of targetTicket.questions) {
      for (const item of question.items ?? []) {
        if (isWritingDraftFinalized(item.savedWritingDraft)) {
          mergedSubmittedItemSet.add(item.id)
          if (typeof item.savedWritingDraft?.writtenAnswerText === 'string') {
            finalizedAnswers[item.id] = item.savedWritingDraft.writtenAnswerText
          }
        }
      }
    }

    const mergedSubmittedItemIds = Array.from(mergedSubmittedItemSet)
    submittedQuestionItemIdsRef.current = mergedSubmittedItemIds
    setSubmittedQuestionItemIds(mergedSubmittedItemIds)
    setSubmittedItemAnswers((current) =>
      Object.keys(finalizedAnswers).length > 0 ? { ...current, ...finalizedAnswers } : current,
    )

    const doneMainIds = resolveCompletedMainQuestionIds(
      targetTicket.questions,
      followUps,
      mergedSubmittedItemIds,
    )
    completedMainIdsRef.current = doneMainIds
    setCompletedMainIds(doneMainIds)

    return { mergedSubmittedItemIds, doneMainIds }
  }

  async function loadTicket(): Promise<'pre-check' | 'submitted' | 'blocked'> {
    const loadedTicket = await apiClient.verifyEntry()
    await activateTicketStorage(loadedTicket)
    const environmentPolicy = await apiClient
      .getKioskEnvironmentPolicy(loadedTicket.shiftId)
      .catch(() => ({
        shiftId: loadedTicket.shiftId,
        allowMultipleDisplays: false,
        enableKeyboardLockdown: true,
        enableFocusMonitoring: true,
      }))
    setAllowMultipleDisplays(environmentPolicy.allowMultipleDisplays)
    enableKeyboardLockdownRef.current = environmentPolicy.enableKeyboardLockdown
    setEnableKeyboardLockdown(environmentPolicy.enableKeyboardLockdown)
    enableFocusMonitoringRef.current = environmentPolicy.enableFocusMonitoring
    setEnableFocusMonitoring(environmentPolicy.enableFocusMonitoring)
    if (!environmentPolicy.enableFocusMonitoring) {
      blurCountRef.current = 0
      lastBlurAtRef.current = 0
      setBlurCount(0)
      setFocusShieldActive(false)
    }
    await window.kioskApi?.enterAuthenticatedMode?.({
      enableKeyboardLockdown: enableKeyboardLockdownRef.current,
      enableFocusMonitoring: enableFocusMonitoringRef.current,
    })
    void pruneSubmissionReceipts(Date.parse(loadedTicket.serverTimeUtc), {
      studentId: loadedTicket.studentId,
      getStatus: id => apiClient.getSubmissionStatus(id),
    }).catch(() => undefined)
    setSavedFinal(undefined)
    setWaitingSince(null)
    pendingFinal.current = null
    syncReport.current = undefined
    manualTimes.current.clear()
    incidents.current.clear()
    deferredSections.current.clear()
    deferredRevision.current = undefined
    const existingWriting = await readWritingForRecovery(loadedTicket.id)
    setSealedWriting(new Set(existingWriting.filter(w => w.sealedAt).map(w =>
      buildWritingDraftKey(w.ticketId, w.questionId, w.questionItemId))))
    setTicket(loadedTicket)
    const serverTime = Date.parse(loadedTicket.serverTimeUtc)
    if (!Number.isFinite(serverTime)) throw new Error('Thời gian máy chủ trong vé thi không hợp lệ.')
    serverClockRef.current.sync(serverTime)
    setClockNow(serverTime)
    try {
      await recordingEvidenceRepository.listSummaries(loadedTicket.id, apiClient.getDeviceId() ?? '')
      setRecordingEvidenceNotice('')
    } catch {
      setRecordingEvidenceNotice('Chưa thể kiểm tra bằng chứng ghi âm đã lưu trên máy. Dữ liệu hiện có chưa bị thay đổi; hãy báo Giám thị.')
    }
    setSubmittedItemAnswers({})
    hydrateTicketProgressFromQuestions(
      loadedTicket,
      loadedTicket.followUps ?? [],
      loadedTicket.submittedQuestionItemIds ?? [],
    )
    lastSyncedWritingHashByKeyRef.current.clear()
    lastSyncedWritingVersionByKeyRef.current.clear()
    for (const local of existingWriting) {
      writingTime.current.restore(buildWritingDraftKey(loadedTicket.id, local.questionId, local.questionItemId), local.timeSpentSeconds)
      const question = loadedTicket.questions.find(q => q.questionId === local.questionId)
      const saved = local.questionItemId
        ? question?.items?.find(item => item.id === local.questionItemId)?.savedWritingDraft
        : question?.savedWritingDraft
      if (saved?.draftVersion !== local.draftVersion || saved.writtenAnswerText !== local.writtenAnswerText) continue
      const key = buildWritingDraftKey(loadedTicket.id, local.questionId, local.questionItemId)
      lastSyncedWritingHashByKeyRef.current.set(key, local.contentHash)
      lastSyncedWritingVersionByKeyRef.current.set(key, saved.draftVersion)
    }
    latestWritingTextByKeyRef.current.clear()
    setFinalizingWriting(false)
    setQuestionIndex(0)
    setActiveFollowUp(null)
    setGeneratingFollowUp(false)
    setInitialTranscript('')
    initialTranscriptRef.current = ''
    setTranscriptDraft('')
    transcriptDraftRef.current = ''
    setTranscriptReviewPending(false)
    setTranscriptBufferRemaining(0)
    pendingTranscriptAudioRef.current = null
    pendingTimestampsRef.current = null
    autoSubmitTriggeredRef.current = false
    lastAutoSubmitAttemptRef.current = 0
    sectionTimeoutTriggeredRef.current = null

    const initialBlurCount = environmentPolicy.enableFocusMonitoring && typeof loadedTicket.violationCount === 'number'
      ? loadedTicket.violationCount : 0
    if (typeof loadedTicket.lockThreshold === 'number' && loadedTicket.lockThreshold > 1) {
      blurLockThresholdRef.current = loadedTicket.lockThreshold
    }
    blurCountRef.current = initialBlurCount
    lastBlurAtRef.current = 0
    setBlurCount(initialBlurCount)
    updateSecurityWarning('', null)

    if (
      (loadedTicket.deviceUnlockCount ?? 0) > 0 &&
      loadedTicket.status !== 'LOCKED' &&
      !loadedTicket.isKioskLocked &&
      initialBlurCount === 0 &&
      !loadedTicket.deviceId
    ) {
      await clearTicketAntiCheatLogs(loadedTicket.id).catch(() => undefined)
    }

    const isFreshScheduledAttempt =
      loadedTicket.status === 'SCHEDULED' &&
      !loadedTicket.deviceId &&
      !loadedTicket.examStartedAt
    let localDrafts = [] as Awaited<ReturnType<typeof loadTicketTurnDrafts>>
    if (isFreshScheduledAttempt) {
      if ((await loadTicketTurnDrafts(loadedTicket.id)).length || existingWriting.length) {
        throw new Error('Unreconciled local data · Còn dữ liệu chưa đối soát trên máy.')
      }
      setPendingTurnDraftsCount(0)
    } else {
      try {
        localDrafts = await loadTicketTurnDrafts(loadedTicket.id)
        const archived = await loadTicketTurnDrafts(loadedTicket.id, true)
        if (localDrafts.some(d => !ownsRecording(loadedTicket, d.metadata)) ||
            (localDrafts.length && loadedTicket.deviceId && loadedTicket.deviceId !== apiClient.getDeviceId())) {
          throw new Error('Invalid recording scope')
        }
        const restored: Record<string, RecordedTake> = {}
        for (const { metadata, audio } of localDrafts) {
          const { draftKey, reviewCount } = metadata
          if (metadata.queued) {
            restored[draftKey] = { count: reviewCount ?? 1, syncing: true, isFinalized: true }
            continue
          }
          if (!reviewCount) continue
          const options = archived.filter(d => ownsRecording(loadedTicket, d.metadata) &&
            d.metadata.draftKey.startsWith(draftKey + ':take:') && (d.metadata.reviewCount ?? Infinity) <= reviewCount)
            .map(d => ({ takeNumber: d.metadata.reviewCount!, audio: d.audio }))
          restored[draftKey] = { count: reviewCount, audio, reviewing: true,
            selectedTakeNumber: metadata.selectedTakeNumber ?? reviewCount, takes: options }
        }
        for (const { metadata, audio } of archived) {
          if (metadata.reviewCount || !ownsRecording(loadedTicket, metadata) || metadata.sectionId !== loadedTicket.activeSectionId) continue
          const [key, number] = metadata.draftKey.split(':take:')
          const state = loadedTicket.questions.find(q => q.questionId === metadata.questionId)
            ?.recordingStates?.find(r => r.questionItemId === (metadata.questionItemId ?? null))
          if (!state || state.isFinalized || !state.takes?.some(t => t.takeNumber === Number(number))) continue
          const take = restored[key] ??= { count: state.recordingCount, selectedTakeNumber: state.selectedTakeNumber }
          ;(take.takes ??= []).push({ takeNumber: Number(number), audio })
        }
        setTakes(restored)
        setPendingTurnDraftsCount(localDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
      } catch (draftError) {
        setTakes({})
        setPendingTurnDraftsCount((current) => Math.max(current, 1))
        throw draftError
      }
    }

    if (
      loadedTicket.isSuspended === true ||
      isDisciplinaryOrAuditedStatus(loadedTicket.status) ||
      (loadedTicket.isKioskLocked === true && !submittedStatuses.has(loadedTicket.status))
    ) {
      if (
        (loadedTicket.status === 'AUDITED' || loadedTicket.status === 'LOCKED') &&
        !loadedTicket.isSuspended &&
        (localDrafts.length > 0 || existingWriting.length > 0 || Boolean(loadedTicket.examStartedAt))
      ) {
        void reconcileSubmission(
          loadedTicket.id,
          serverNow(),
          false,
          loadedTicket.examConfigVersion,
          () => apiClient.getSubmissionStatus(loadedTicket.id),
          loadedTicket.studentId,
        )
          .then((reconciled) => {
            if (reconciled) setPendingTurnDraftsCount(0)
          })
          .catch(() => undefined)
      }
      lockWithReason(
        'SERVER_LOCKED',
        loadedTicket.isSuspended || loadedTicket.status === 'AUDITED'
          ? 'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.'
          : 'Vé thi đã bị khóa từ hệ thống. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.',
      )
      return 'blocked'
    }

    if (submittedStatuses.has(loadedTicket.status)) {
      examTerminatedRef.current = true
      if (!await reconcileSubmission(loadedTicket.id, serverNow(), false, loadedTicket.examConfigVersion,
        () => apiClient.getSubmissionStatus(loadedTicket.id), loadedTicket.studentId)) {
        lockWithReason('SERVER_LOCKED', 'Còn dữ liệu chưa đối soát trên máy. Vui lòng báo Giám thị.')
        return 'blocked'
      }
      await clearReconciledFinal(loadedTicket)
      setPendingTurnDraftsCount(0)
      await window.kioskApi?.authorizeExitAfterSubmit()
      apiClient.clearSession()
      return 'submitted'
    }

    examTerminatedRef.current = false
    if (localDrafts.length > 0) {
      setNotice(`Đã khôi phục ${localDrafts.length} lượt trả lời đang làm.`)
    }

    prepareDeviceChecks(loadedTicket)
    return 'pre-check'
  }

  async function syncTicketStateFromServer(currentTicket: StudentWorkstationTicket): Promise<'lobby' | 'submitted' | 'blocked'> {
    const state = await apiClient.getTicketState(currentTicket.id)
    applyServerTime(state.serverUtcNow)

    if (typeof state.windowBlurLockThreshold === 'number' && state.windowBlurLockThreshold > 1) {
      blurLockThresholdRef.current = state.windowBlurLockThreshold
    }
    blurCountRef.current = enableFocusMonitoringRef.current ? state.violationCount : 0
    setBlurCount(blurCountRef.current)

    if (state.isSuspended === true) {
      lockWithReason(
        'SERVER_LOCKED',
        'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này.',
      )
      return 'blocked'
    }

    if (state.isKioskLocked || isTerminalTicketStatus(state.status)) {
      if (submittedStatuses.has(state.status)) {
        examTerminatedRef.current = true
        if (!await reconcileSubmission(currentTicket.id, serverNow(), false, currentTicket.examConfigVersion,
          () => apiClient.getSubmissionStatus(currentTicket.id), currentTicket.studentId)) {
          lockWithReason('SERVER_LOCKED', 'Còn dữ liệu chưa đối soát trên máy. Vui lòng báo Giám thị.')
          return 'blocked'
        }
        await clearReconciledFinal(currentTicket)
        setPendingTurnDraftsCount(0)
        await window.kioskApi?.authorizeExitAfterSubmit()
        apiClient.clearSession()
        return 'submitted'
      }
      if (
        (state.status === 'AUDITED' || state.status === 'LOCKED') &&
        !state.isSuspended &&
        Boolean(currentTicket.examStartedAt)
      ) {
        void reconcileSubmission(
          currentTicket.id,
          serverNow(),
          false,
          currentTicket.examConfigVersion,
          () => apiClient.getSubmissionStatus(currentTicket.id),
          currentTicket.studentId,
        )
          .then((reconciled) => {
            if (reconciled) setPendingTurnDraftsCount(0)
          })
          .catch(() => undefined)
      }
      lockWithReason(
        'SERVER_LOCKED',
        state.status === 'AUDITED'
          ? 'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này.'
          : 'Vé thi đã bị khóa trên máy chủ. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này.',
      )
      return 'blocked'
    }

    examTerminatedRef.current = false
    // The pre-check ticket can predate device binding. Use the server's post-check-in state.
    if (state.ticketId !== currentTicket.id || (state.deviceId && state.deviceId !== apiClient.getDeviceId())) {
      throw new Error('Invalid recording scope')
    }
    const mergedTicket = { ...mergeSectionRuntime(currentTicket, state), deviceId: state.deviceId, followUps: state.followUps }
    ticketRef.current = mergedTicket
    setTicket(mergedTicket)

    const { mergedSubmittedItemIds, doneMainIds } = hydrateTicketProgressFromQuestions(
      mergedTicket,
      state.followUps,
      state.submittedQuestionItemIds ?? [],
    )

    pendingFollowUps.current = resolvePendingFollowUpsFromState(state, mergedTicket)
    const scoped = mergedTicket.questions.filter(q => isTimedRoleplay(q) &&
      (!mergedTicket.activeSectionId || q.sectionId === mergedTicket.activeSectionId) &&
      (!mergedTicket.activeSlotId || q.structureSlotId === mergedTicket.activeSlotId))
    const local = scoped.length ? await loadTicketTurnDrafts(mergedTicket.id) : []
    let openDialogue: string | undefined
    for (const question of scoped) {
      const id = question.questionId
      const last = state.followUps.filter(row => row.questionId === id).sort((a, b) => b.followUpIndex - a.followUpIndex)[0]
      const draft = local.find(d => d.metadata.queued && d.metadata.questionId === id)
      if (question.roleplayFinished || last?.roleplayFinished || await roleplayDecision(mergedTicket.id, id)) {
        finishedRoleplays.current.add(mergedTicket.id + ':' + id)
        pendingFollowUps.current.delete(id)
        conversation.mark(id, last?.followUpIndex ?? 0, 'complete', mergedTicket)
        continue
      }
      if (draft || last) openDialogue ??= id
      if (draft && (!last || draft.metadata.followUpIndex > last.followUpIndex)) {
        pendingFollowUps.current.delete(id)
        conversation.mark(id, draft.metadata.followUpIndex, 'sending', mergedTicket, Date.parse(draft.metadata.createdAt))
      } else if (last && !pendingFollowUps.current.has(id)) {
        if (last.followUpGenerationStatus?.startsWith('SKIPPED_')) {
          const failed = last.followUpGenerationStatus === 'SKIPPED_SYSTEM_ERROR'
            ? { submissionId: last.submissionId, retryAttempts: last.retryAttempts } : undefined
          conversation.mark(id, last.followUpIndex, 'review', mergedTicket, undefined, failed)
        } else {
          const submitted = Date.parse(last.turnSubmittedAtUtc ?? '')
          if (Number.isFinite(submitted)) conversation.mark(id, last.followUpIndex, 'thinking', mergedTicket,
            Date.now() - Math.max(0, serverNow() - submitted))
          requestReply(mergedTicket, buildTurnDraftKey(mergedTicket.id, id, last.followUpIndex), id, last.submissionId, false, last.followUpIndex)
        }
      }
    }
    const pendingFollowUp = openDialogue ? pendingFollowUps.current.get(openDialogue) : pendingFollowUps.current.values().next().value
    if (pendingFollowUp) {
      const qIdx = mergedTicket.questions.findIndex((q) => q.questionId === pendingFollowUp.questionId)
      const targetIndex = qIdx >= 0 ? qIdx : 0
      setQuestionIndex(targetIndex)
      setActiveQuestionItemId(
        resolveFirstUnsubmittedQuestionItemId(mergedTicket.questions[targetIndex], mergedSubmittedItemIds),
      )
      setActiveFollowUp(pendingFollowUp)
      for (const restored of pendingFollowUps.current.values()) {
        conversation.mark(restored.questionId, restored.followUpIndex, scoped.some(q => q.questionId === restored.questionId) ? 'ready' : 'answering', mergedTicket)
      }
      setNotice('Đã khôi phục câu hỏi phụ đang dang dở từ máy chủ. Bạn có thể tiếp tục trả lời.')
    } else {
      setActiveFollowUp(null)
      const targetIndex = openDialogue ? mergedTicket.questions.findIndex(q => q.questionId === openDialogue)
        : firstQuestionIndexForActiveScope(mergedTicket, doneMainIds)
      setQuestionIndex(targetIndex)
      setActiveQuestionItemId(
        resolveFirstUnsubmittedQuestionItemId(mergedTicket.questions[targetIndex], mergedSubmittedItemIds),
      )
      if (doneMainIds.length > 0) {
        setNotice(`Đã khôi phục tiến độ ${doneMainIds.length}/${currentTicket.questions.length} câu hỏi từ máy chủ.`)
      }
    }

    return 'lobby'
  }

  async function startMicrophoneTest(): Promise<void> {
    const testScreen = screenRef.current
    if (testingMic || recordingRef.current || recordingStartInFlightRef.current ||
        !['pre-check', 'lobby', 'exam'].includes(testScreen)) return
    if (!supportsRequiredRecordingFormat()) {
      setMicrophoneReady(false)
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Vui lòng liên hệ Giám thị để đổi máy thi.')
      return
    }
    const runId = ++micTestRunIdRef.current
    setMicrophoneReady(false)
    stopLiveLevelMonitor()
    setTestingMic(true)
    setError('')
    setMicTestSeconds(0)
    setMicLevel(0)
    let acquiredStream: MediaStream | null = null
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
      await refreshAudioDevices().catch(() => undefined)
      if (micTestRunIdRef.current !== runId || screenRef.current !== testScreen) {
        if (micTestRunIdRef.current === runId) setTestingMic(false)
        acquiredStream.getTracks().forEach((track) => {
          track.onended = null
          track.stop()
        })
        return
      }
      streamRef.current?.getTracks().forEach((track) => {
        track.onended = null
        track.stop()
      })
      streamRef.current = acquiredStream

      const audioContext = new AudioContext()
      liveAudioContextRef.current = audioContext
      const analyser = audioContext.createAnalyser()
      analyser.fftSize = 2048
      audioContext.createMediaStreamSource(acquiredStream).connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      const startedAt = performance.now()
      const hasEnoughMicrophoneSignal = createMicrophoneSignalTracker()
      const testStream = acquiredStream
      const finishMicrophoneTest = (isReady: boolean) => {
        analyserFrameRef.current = null
        setMicrophoneReady(isReady)
        setTestingMic(false)
        if (isReady) {
          attachTrackDisconnectWatcher(testStream)
          setNotice('Micro đã sẵn sàng · Đã thu được âm thanh.')
        } else {
          setError('Chưa thu đủ khoảng 2 giây âm thanh. Hãy nói rõ vào microphone và thử lại.')
        }
        if (liveAudioContextRef.current === audioContext) {
          liveAudioContextRef.current = null
        }
        void audioContext.close().catch(() => undefined)
      }
      const tick = () => {
        if (micTestRunIdRef.current !== runId || screenRef.current !== testScreen) {
          if (micTestRunIdRef.current === runId) setTestingMic(false)
          analyserFrameRef.current = null
          if (liveAudioContextRef.current === audioContext) {
            liveAudioContextRef.current = null
          }
          void audioContext.close().catch(() => undefined)
          return
        }
        if (!hasLiveAudioTrack(testStream)) {
          analyserFrameRef.current = null
          if (liveAudioContextRef.current === audioContext) {
            liveAudioContextRef.current = null
          }
          void audioContext.close().catch(() => undefined)
          if (streamRef.current === testStream) {
            streamRef.current = null
          }
          setMicrophoneReady(false)
          setTestingMic(false)
          setError('Microphone bị ngắt kết nối trong quá trình kiểm tra.')
          return
        }
        const elapsed = Math.min(MIC_TEST_TIMEOUT_SECONDS, Math.floor((performance.now() - startedAt) / 1000))
        analyser.getByteTimeDomainData(samples)
        let sum = 0
        for (const sample of samples) {
          const normalized = (sample - 128) / 128
          sum += normalized * normalized
        }
        const rms = Math.sqrt(sum / samples.length)
        const decibel = rms > 0 ? Math.max(0, Math.min(100, Math.round(20 * Math.log10(rms) + 100))) : 0
        setMicTestSeconds(elapsed)
        setMicLevel(decibel)
        if (rms > 0 && rms < 0.012) noiseFloor.current = noiseFloor.current * 0.9 + rms * 0.1
        if (hasEnoughMicrophoneSignal(decibel, performance.now())) {
          finishMicrophoneTest(true)
        } else if (elapsed < MIC_TEST_TIMEOUT_SECONDS) {
          analyserFrameRef.current = requestAnimationFrame(tick)
        } else {
          finishMicrophoneTest(false)
        }
      }
      if (analyserFrameRef.current !== null) {
        cancelAnimationFrame(analyserFrameRef.current)
        analyserFrameRef.current = null
      }
      tick()
    } catch (microphoneError) {
      if (micTestRunIdRef.current === runId && liveAudioContextRef.current) {
        void liveAudioContextRef.current.close().catch(() => undefined)
        liveAudioContextRef.current = null
      }
      if (acquiredStream) {
        acquiredStream.getTracks().forEach((track) => {
          track.onended = null
          track.stop()
        })
        if (streamRef.current === acquiredStream) {
          streamRef.current = null
        }
      }
      if (micTestRunIdRef.current === runId) {
        setTestingMic(false)
        setError(errorMessage(microphoneError))
      }
    }
  }

  async function startSpeakerTest(): Promise<void> {
    const runId = ++speakerTestRunIdRef.current
    stopSpeakerTest()
    setSpeakerTestSeconds(0)
    setError('')
    setTestingSpeaker(true)

    try {
      const audioContext = new AudioContext()
      speakerAudioContextRef.current = audioContext
      await audioContext.resume()

      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(440, audioContext.currentTime)
      oscillator.frequency.setValueAtTime(660, audioContext.currentTime + 1.25)
      oscillator.frequency.setValueAtTime(520, audioContext.currentTime + 2.5)
      oscillator.frequency.setValueAtTime(740, audioContext.currentTime + 3.75)
      gain.gain.setValueAtTime(0.08, audioContext.currentTime)
      gain.gain.setValueAtTime(0.08, audioContext.currentTime + SPEAKER_TEST_DURATION_SECONDS - 0.15)
      gain.gain.linearRampToValueAtTime(0, audioContext.currentTime + SPEAKER_TEST_DURATION_SECONDS)
      oscillator.connect(gain)
      gain.connect(audioContext.destination)

      const startedAt = performance.now()
      speakerTimerRef.current = window.setInterval(() => {
        if (speakerTestRunIdRef.current !== runId || screenRef.current !== 'sign-in') {
          stopSpeakerTest()
          return
        }
        const elapsed = Math.min(
          SPEAKER_TEST_DURATION_SECONDS,
          Math.floor((performance.now() - startedAt) / 1000),
        )
        setSpeakerTestSeconds(elapsed)
      }, 200)

      oscillator.onended = () => {
        if (speakerTestRunIdRef.current !== runId) return
        stopSpeakerTest()
        setSpeakerTestSeconds(SPEAKER_TEST_DURATION_SECONDS)
        setNotice('Đã phát xong âm thanh thử 5 giây.')
      }
      oscillator.start()
      oscillator.stop(audioContext.currentTime + SPEAKER_TEST_DURATION_SECONDS)
    } catch (speakerError) {
      if (speakerTestRunIdRef.current === runId) {
        stopSpeakerTest()
        setError(`Không thể phát âm thanh thử: ${errorMessage(speakerError)}`)
      }
    }
  }

  async function handleUploadCheckInPhoto(photo: Blob) {
    if (!ticket) throw new Error('Không tìm thấy vé thi để lưu ảnh.')
    if (!canCheckInAt(ticket, serverNow())) throw new Error('Chưa đến giờ điểm danh.')
    let response
    try {
      response = await apiClient.uploadCheckInPhoto(ticket, photo)
    } catch (uploadError) {
      const conflict = classifyByodConflict(uploadError)
      if (conflict && screenRef.current === 'pre-check' && ticketRef.current?.id === ticket.id) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        throw new Error(describeByodConflict(conflict))
      }
      if (isKioskUpgradeRequiredError(uploadError)) {
        throw new Error(describeKioskUpgradeRequired(uploadError, runtimeInfo.kioskVersion))
      }
      throw uploadError
    }
    setTicket((current) => current
      ? {
          ...current,
          hasCheckInPhoto: true,
          checkInPhotoCapturedAtUtc: response.capturedAtUtc,
        }
      : current)
    return response
  }

  async function handleCameraUnavailable(details: string): Promise<void> {
    if (!ticket || !canCheckInAt(ticket, serverNow())) throw new Error('Chưa đến giờ điểm danh.')
    await appendAntiCheatLog('CAMERA_UNAVAILABLE_AT_CHECKIN', details, 'LOW')
    if (!ticket) throw new Error('Không tìm thấy vé thi để yêu cầu đối chiếu trực tiếp.')
    const response = await apiClient.requestDirectCheckInVerification(ticket.id, details)
    setTicket((current) => current
      ? {
          ...current,
          directCheckInVerificationStatus: response.status,
          directCheckInVerificationRequestedAtUtc: response.requestedAtUtc,
          directCheckInVerificationConfirmedAtUtc: response.confirmedAtUtc,
        }
      : current)
    setNotice('Đã gửi yêu cầu. Vui lòng chờ Giám thị xác nhận đối chiếu trực tiếp.')
  }

  const resumeOffer = useRef<string | null>(null)
  const resumeAccepted = useRef<string | null>(null)
  const acceptResume = useCallback((id: string) => {
    resumeOffer.current = id
    if (resumeAccepted.current !== id) return false
    resumeAccepted.current = null
    return true
  }, [])
  const [resumeSnapshot, setResumeSnapshot] = useState<RecoveryReport>()
  const [resumeView, setResumeView] = useState<ResumeView>()
  useEffect(() => {
    onResumeRequired.current = id => {
      const source = ticketRef.current
      if (!source || source.id !== id || examTerminatedRef.current ||
          (screenRef.current !== 'exam' && screenRef.current !== 'lobby')) return
      const wasExam = screenRef.current === 'exam'
      screenRef.current = 'pre-check'
      setScreen('pre-check')
      setResumeView('waiting')
      stopMicrophone()
      stopActiveExamAudio(false)
      conversation.interrupt()
      pendingFollowUps.current.clear()
      setActiveFollowUp(null)
      followUpAbortControllerRef.current?.abort()
      followUpAbortControllerRef.current = null
      followUpScopeRef.current = null
      setGeneratingFollowUp(false)
      const key = wasExam && openEssay
      const text = key ? latestWritingTextByKeyRef.current.get(key) : undefined
      const saved = text === undefined ? Promise.resolve() : saveWritingLocalDraft(text)
      const current = () => screenRef.current === 'pre-check' && ticketRef.current?.id === id &&
        !examTerminatedRef.current && !sessionRevokedRef.current && !byodConflictRef.current
      void (async () => {
        await saved
        while (current()) {
          try {
            const state = await apiClient.getTicketState(id)
            if (!current()) return
            if (state.ticketId !== id || state.isSuspended || state.resumeState === 'BLOCKED') {
              setResumeView('blocked')
              return
            }
            if (submittedStatuses.has(state.status)) {
              await transitionToSubmitted(id)
              return
            }
            applyServerTime(state.serverUtcNow)
            const { pending } = await readPendingRecovery(id)
            // The proctor already opened the incident. Never create a second interruption.
            const report = await awaitResume(apiClient, id, pending, undefined, current, setResumeView, undefined, acceptResume, setResumeSnapshot)
            if (!current() || !report) return
            syncReport.current = report
            setRecordingRecoveryReport(report)
            const refreshed = await apiClient.getCurrentTicket()
            if (!current()) return
            if (refreshed.id !== id || refreshed.isSuspended || refreshed.resumeState === 'BLOCKED') {
              setResumeView('blocked')
              return
            }
            if (!['ACTIVE', 'SYNC_ONLY', 'SEALED_SYNC'].includes(refreshed.resumeState ?? '')) {
              throw new Error('Chưa xác nhận được quyền thi tiếp.')
            }
            ticketRef.current = refreshed
            setTicket(refreshed)
            setError('')
            prepareDeviceChecks(refreshed)
            return
          } catch (error) {
            if (!current()) return
            if (error instanceof ApiProblemError && error.status >= 400 && error.status < 500) throw error
            setResumeView('offline')
            await new Promise(resolve => window.setTimeout(resolve, 3000))
          }
        }
      })().catch(error => {
        if (!current()) return
        lockWithReason('SERVER_LOCKED', errorMessage(error))
      })
    }
  })
  const resumeCheckIn = useRef<string | undefined>(undefined)
  function prepareDeviceChecks(current: StudentWorkstationTicket) {
    const sameDevice = current.examStartedAt && current.deviceId && current.deviceId === apiClient.getDeviceId()
    resumeCheckIn.current = sameDevice ? current.id : undefined
    setResumeView(sameDevice ? 'restoring' : undefined)
    return Boolean(sameDevice)
  }
  useEffect(() => {
    if (screen !== 'pre-check' || busy || !ticket || resumeView !== 'restoring' ||
        resumeCheckIn.current !== ticket.id) return
    resumeCheckIn.current = undefined
    void handleCheckIn()
  })
  const autoEnter = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (screen !== 'lobby' || !ticket || busy || !microphoneReady || autoEnter.current !== ticket.id) return
    autoEnter.current = undefined
    void startExam()
  }, [screen, ticket, busy, microphoneReady])

  async function handleCheckIn(): Promise<void> {
    if (ticket && !canCheckInAt(ticket, serverNow())) {
      setError('Chưa đến giờ điểm danh.')
      return
    }
    const sameDeviceResume = !!ticket?.examStartedAt && !!ticket.deviceId &&
      ticket.deviceId === apiClient.getDeviceId() && resumeView === 'restoring'
    if (!ticket || (!microphoneReady && !sameDeviceResume)) {
      setError('Cần hoàn tất kiểm tra micro trước khi vào phòng chờ.')
      return
    }
    if (
      !sameDeviceResume && ticket.requireCheckInPhoto &&
      !ticket.hasCheckInPhoto &&
      ticket.directCheckInVerificationStatus !== 'CONFIRMED'
    ) {
      setError('Cần có ảnh điểm danh hoặc xác nhận đối chiếu trực tiếp của Giám thị trước khi vào phòng chờ.')
      return
    }
    byodConflictRef.current = false
    setBusy(true)
    setError('')
    try {
      const latestSnapshot = securitySnapshot ?? (await window.kioskApi?.getSecuritySnapshot().catch(() => null))
      if (latestSnapshot) {
        setSecuritySnapshot(latestSnapshot)
        syncClientDeviceId(latestSnapshot.deviceId)
      } else {
        syncClientDeviceId(runtimeInfo.deviceId)
      }

      const device = apiClient.getDeviceId() ?? ''
      const sealed = ticket.examStartedAt ? await readFinal(ticket, device) : undefined
      let requestSealedSync = Boolean(sealed)
      if (!requestSealedSync && ticket.examStartedAt && serverNow() >= (getExamDeadlineMs(ticket) ?? Infinity)) {
        const [audio, writing] = await Promise.all([loadTicketTurnDrafts(ticket.id), readWritingForRecovery(ticket.id)])
        requestSealedSync = !!device && device === ticket.deviceId && (
          audio.some(({ metadata }) => ownsRecording(ticket, metadata) && !!metadata.seal && !isUnconfirmedTake(metadata)) ||
          writing.some(draft => !!draft.seal) ||
          await hasSealedExpiredTake(ticket, device, m => recordingDeadline(ticket, m.sectionId, m.structureSlotId)))
      }
      if (ticketRef.current?.id !== ticket.id || screenRef.current !== 'pre-check') return
      // A live resume or a retry of the read after /resume already has a session.
      // Checking in again would move an ACTIVE exam back to HOLD.
      const checkedIn = ticket.examStartedAt && syncReport.current?.ticketId === ticket.id && apiClient.getKioskSessionToken()
        ? undefined
        : await apiClient.checkIn(ticket.id, requestSealedSync, Boolean(sealed))
      const isCurrent = () => ticketRef.current?.id === ticket.id && screenRef.current === 'pre-check' &&
        !sessionRevokedRef.current && !examTerminatedRef.current
      const postCheckInTicket = await apiClient.getCurrentTicket()
      if (!isCurrent() || postCheckInTicket.id !== ticket.id) return
      const needsResume =
        postCheckInTicket.resumeState === 'HOLD' ||
        postCheckInTicket.resumeState === 'RESUME_READY' ||
        postCheckInTicket.resumeState === 'BLOCKED'
      let interrupted
      let workingTicket = postCheckInTicket
      if (!needsResume && ticket.examStartedAt && postCheckInTicket.resumeState === 'ACTIVE') {
        interrupted = latestInterruption(await recordingEvidenceRepository.listSummaries(ticket.id, device))
        if (!isCurrent()) return
      }
      if (needsResume) {
        const [summaries, { pending }] = await Promise.all([
          recordingEvidenceRepository.listSummaries(ticket.id, device),
          readPendingRecovery(ticket.id),
        ])
        interrupted = latestInterruption(summaries)
        // An officer approval already has an incident. Only a HOLD needs device evidence.
        const incident: RecoveryIncident | undefined = postCheckInTicket.resumeState === 'HOLD' ? {
          id: crypto.randomUUID(), kind: 'SESSION_INTERRUPTED',
          evidenceCode: await window.kioskApi?.interruptionEvidence?.(ticket.id, 'read').catch(() => 'UNKNOWN' as const),
          captureId: interrupted?.metadata.captureId, questionId: interrupted?.metadata.questionId,
          questionItemId: interrupted?.metadata.questionItemId,
          detectedAt: interrupted?.lastChunkAtUtc ?? new Date(serverNow()).toISOString(),
        } : undefined
        const response = await awaitResume(apiClient, ticket.id, pending, incident,
          isCurrent, setResumeView, undefined, acceptResume, setResumeSnapshot)
        if (!response || !isCurrent()) return
        syncReport.current = response
        setRecordingRecoveryReport(response)
        const refreshedTicket = await apiClient.getCurrentTicket()
        if (!isCurrent() || refreshedTicket.id !== ticket.id) return
        if (refreshedTicket.resumeState !== 'ACTIVE' && refreshedTicket.resumeState !== 'SYNC_ONLY' && refreshedTicket.resumeState !== 'SEALED_SYNC') {
          throw new Error('Không thể khôi phục phiên thi này. Vui lòng báo Giám thị.')
        }
        workingTicket = refreshedTicket
      }
      const updatedTicket: StudentWorkstationTicket = needsResume || !checkedIn ? workingTicket : {
        ...workingTicket,
        status: checkedIn.status,
        examSetId: checkedIn.examSetId ?? workingTicket.examSetId,
        examCode: checkedIn.examCode ?? workingTicket.examCode,
        activeSectionId: checkedIn.activeSectionId ?? workingTicket.activeSectionId,
        examDeadlineUtc: checkedIn.examDeadlineUtc ?? workingTicket.examDeadlineUtc,
        sectionStates:
          checkedIn.sectionStates && checkedIn.sectionStates.length > 0
            ? checkedIn.sectionStates
            : workingTicket.sectionStates,
        activeSlotId: checkedIn.activeSlotId ?? workingTicket.activeSlotId,
        activeSlotDeadlineUtc: checkedIn.activeSlotDeadlineUtc ?? workingTicket.activeSlotDeadlineUtc,
        activeSlotRemainingSeconds:
          checkedIn.activeSlotRemainingSeconds ?? workingTicket.activeSlotRemainingSeconds,
        slotStates:
          checkedIn.slotStates && checkedIn.slotStates.length > 0
            ? checkedIn.slotStates
            : workingTicket.slotStates,
        mediaPreCache:
          checkedIn.mediaPreCache && checkedIn.mediaPreCache.length > 0
            ? checkedIn.mediaPreCache
            : workingTicket.mediaPreCache,
      }
      ticketRef.current = updatedTicket
      setTicket(updatedTicket)
      if (checkedIn?.autoSubmittedOnTimeout) {
        await transitionToSubmitted(updatedTicket.id)
        return
      }
      if (submittedStatuses.has(updatedTicket.status)) {
        await transitionToSubmitted(updatedTicket.id)
        return
      }

      await flushPendingAntiCheatLogs(updatedTicket.id).catch(() => undefined)
      if (byodConflictRef.current || sessionRevokedRef.current) return

      // Never drain a later section while an earlier handoff is still on disk.
      if (updatedTicket.resumeState === 'SYNC_ONLY' || updatedTicket.resumeState === 'SEALED_SYNC' ||
          (updatedTicket.examStartedAt && hasSectionRuntime(updatedTicket))) {
        const restored = await restoreParts(updatedTicket, device, serverNow())
        if (!isCurrent()) return
        deferredSections.current = restored.pending
        deferredRevision.current = restored.revision
        manualTimes.current = restored.manualTimes
      }
      if (updatedTicket.resumeState === 'SYNC_ONLY' || updatedTicket.resumeState === 'SEALED_SYNC') {
        ticketRef.current = updatedTicket
        setTicket(updatedTicket)
        if (sealed) {
          pendingFinal.current = { ...sealed, ticketId: ticket.id }
          setSavedFinal(sealed.revision)
        }
        setWaitingSince(serverNow())
        screenRef.current = 'exam'
        setScreen('exam')
        setResumeView(undefined)
        await submitExam(true, updatedTicket)
        return
      }

      let flushByodConflict = false
      if ((!needsResume || sealed) && updatedTicket.questions.length > 0) {
        // Replay any pending encrypted turn drafts from previous offline session first (recovering follow-ups too).
        await flushPendingTurnDrafts(updatedTicket, true, false).catch((flushError: unknown) => {
          const conflict = classifyByodConflict(flushError)
          if (conflict) {
            flushByodConflict = true
            handleByodConflict(conflict, describeByodConflict(conflict))
            return
          }
          setNotice('Một số câu trả lời đang chờ gửi. Bài làm vẫn được giữ trên máy và hệ thống sẽ tự thử lại.')
        })
      }
      if (flushByodConflict || byodConflictRef.current || sessionRevokedRef.current) return

      const targetScreen = await syncTicketStateFromServer(updatedTicket)
      if (targetScreen === 'lobby' && (needsResume || sealed || (ticket.examStartedAt && updatedTicket.resumeState === 'ACTIVE'))) {
        if (sameDeviceResume && !sealed && !hasLiveAudioTrack(streamRef.current) &&
            serverNow() < (getExamDeadlineMs(updatedTicket) ?? Infinity)) {
          // Reacquire the recording stream without repeating the student's microphone test.
          const stream = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
          if (!isCurrent() || !hasLiveAudioTrack(stream)) {
            stream.getTracks().forEach(track => track.stop())
            if (!isCurrent()) return
            throw new Error('Không thể kết nối micro. Vui lòng báo Giám thị.')
          }
          streamRef.current = stream
          setMicrophoneReady(true)
        }
        autoEnter.current = updatedTicket.id
        if (sealed) {
          pendingFinal.current = { ...sealed, ticketId: ticket.id }
          setWaitingSince(serverNow())
        }
        if (interrupted && !interrupted.metadata.followUpIndex) {
          const index = updatedTicket.questions.findIndex(q => q.questionId === interrupted.metadata.questionId &&
            q.sectionId === updatedTicket.activeSectionId)
          if (index >= 0) {
            setQuestionIndex(index)
            setActiveQuestionItemId(interrupted.metadata.questionItemId)
            setActiveFollowUp(null)
          }
        }
      }
      setResumeView(undefined)
      if (byodConflictRef.current || sessionRevokedRef.current) return
      const normalizedUpdatedShiftStatus = normalizeShiftStatus(updatedTicket.shiftStatus)
      const isUpdatedShiftTerminated =
        normalizedUpdatedShiftStatus === 'completed' || normalizedUpdatedShiftStatus === 'cancelled'
      if (
        targetScreen === 'lobby' &&
        !isUpdatedShiftTerminated &&
        (updatedTicket.questions.length === 0 ||
          normalizedUpdatedShiftStatus !== 'in_progress' ||
          updatedTicket.isExamPublished === false)
      ) {
        setNotice('Đã hoàn tất kiểm tra thiết bị. Vui lòng chờ Giám thị điểm danh để bắt đầu bài thi.')
      }
      screenRef.current = targetScreen
      setScreen(targetScreen)
    } catch (checkInError) {
      setResumeView(sameDeviceResume ? 'retry' : undefined)
      if (sessionRevokedRef.current) return
      const conflict = classifyByodConflict(checkInError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      setError(isKioskUpgradeRequiredError(checkInError)
        ? describeKioskUpgradeRequired(checkInError, runtimeInfo.kioskVersion)
        : errorMessage(checkInError))
    } finally {
      setBusy(false)
    }
  }

  const refreshLobbyTicket = useCallback(async () => {
    const currentTicket = ticketRef.current
    if (!currentTicket || refreshingLobbyRef.current || screenRef.current !== 'lobby') return
    refreshingLobbyRef.current = true
    setRefreshingLobbyTicket(true)
    try {
      const refreshedTicket = await apiClient.getCurrentTicket()
      if (sessionRevokedRef.current || examTerminatedRef.current || screenRef.current !== 'lobby') {
        return
      }
      if (refreshedTicket.id !== currentTicket.id) return
      applyServerTime(refreshedTicket.serverTimeUtc)
      setTicket(refreshedTicket)
      if (
        refreshedTicket.isSuspended === true ||
        isDisciplinaryOrAuditedStatus(refreshedTicket.status) ||
        (refreshedTicket.isKioskLocked === true && !submittedStatuses.has(refreshedTicket.status))
      ) {
        lockWithReason(
          'SERVER_LOCKED',
          refreshedTicket.isSuspended || refreshedTicket.status === 'AUDITED'
            ? 'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.'
            : 'Vé thi đã bị khóa từ hệ thống. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.',
        )
        return
      }
      if (submittedStatuses.has(refreshedTicket.status)) {
        await transitionToSubmitted(refreshedTicket.id)
        return
      }
      const refreshedShiftStatus = normalizeShiftStatus(refreshedTicket.shiftStatus)
      if (refreshedShiftStatus === 'completed' || refreshedShiftStatus === 'cancelled') {
        setNotice('')
        return
      }
      if (
        refreshedTicket.questions.length > 0 &&
        (refreshedTicket.examStartedAt || serverNow() >= Date.parse(refreshedTicket.startTime)) &&
        refreshedShiftStatus === 'in_progress' &&
        refreshedTicket.isExamPublished !== false
      ) {
        let flushByodConflict = false
        await flushPendingTurnDraftsRef.current(refreshedTicket, true, false).catch((flushError: unknown) => {
          const conflict = classifyByodConflict(flushError)
          if (conflict) {
            flushByodConflict = true
            handleByodConflict(conflict, describeByodConflict(conflict))
            return
          }
          setNotice('Một số câu trả lời đang chờ gửi. Bài làm vẫn được giữ trên máy và hệ thống sẽ tự thử lại.')
        })
        if (
          flushByodConflict ||
          byodConflictRef.current ||
          sessionRevokedRef.current ||
          examTerminatedRef.current ||
          screenRef.current !== 'lobby'
        ) {
          return
        }
        const targetScreen = await syncTicketStateFromServerRef.current(refreshedTicket)
        if (
          byodConflictRef.current ||
          sessionRevokedRef.current ||
          examTerminatedRef.current ||
          screenRef.current !== 'lobby'
        ) {
          return
        }
        if (targetScreen !== 'lobby') {
          screenRef.current = targetScreen
          setScreen(targetScreen)
        } else {
          setNotice('Bộ câu hỏi đã sẵn sàng. Bạn có thể bắt đầu làm bài.')
        }
      }
    } catch (refreshError) {
      if (sessionRevokedRef.current || screenRef.current !== 'lobby') return
      const conflict = classifyByodConflict(refreshError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
      }
    } finally {
      refreshingLobbyRef.current = false
      setRefreshingLobbyTicket(false)
    }
  }, [apiClient, handleByodConflict, lockWithReason, transitionToSubmitted])

  useEffect(() => {
    const normalizedShiftStatus = normalizeShiftStatus(ticket?.shiftStatus)
    if (
      screen !== 'lobby' ||
      !ticket || attendanceExpired(ticket, Date.parse(ticket.serverTimeUtc)) ||
      normalizedShiftStatus === 'completed' ||
      normalizedShiftStatus === 'cancelled' ||
      (ticket.status === 'IN_PROGRESS' &&
        ticket.questions.length > 0 &&
        normalizedShiftStatus === 'in_progress' &&
        ticket.isExamPublished !== false)
    ) {
      return
    }
    const timerId = window.setInterval(() => {
      void refreshLobbyTicket()
    }, 5_000)
    return () => window.clearInterval(timerId)
  }, [refreshLobbyTicket, screen, ticket])

  function attachTrackDisconnectWatcher(stream: MediaStream): void {
    watchMicrophone(stream, () => streamRef.current, () => {
      stopMicrophone()
      setNotice('')
      void refreshAudioDevices().catch(() => undefined)
      if (screenRef.current === 'pre-check') {
        setError('Microphone bị ngắt kết nối đột ngột! Vui lòng kiểm tra lại thiết bị thu âm.')
      }
      if (screenRef.current === 'exam' && ticketRef.current && !isTerminalTicketStatus(ticketRef.current.status)) {
        void appendAntiCheatLog('DEVICE_DISCONNECTION', 'Microphone bị ngắt kết nối trong giờ thi.', 'HIGH')
      }
    })
  }

  const [recoveryEpoch, setRecoveryEpoch] = useState(0)
  const [captureReview, setCaptureReview] = useState<Awaited<ReturnType<typeof checkRecordingRecovery>>>()
  const scopeForRecovery = recordingScopeKeyRef.current
  const recoveryQuestion = ticket?.questions[questionIndex]
  const recoveryCount = recoveryQuestion ? recordingPolicy(recoveryQuestion, activeQuestionItemId,
    activeFollowUp?.followUpIndex ?? 0, false, activeTake).count : 0
  const recoveryLimit = isTimedRoleplay(recoveryQuestion) ? 1 : 1 + (recoveryQuestion?.maxReRecordings ?? 0)
  const reviewEnabled = screen === 'exam' && !busy && !recording && !transcriptReviewPending && !activeTake?.isFinalized &&
    recoveryCount < recoveryLimit && (Boolean(activeFollowUp) || !(activeQuestionItemId ?
      submittedQuestionItemIdsRef.current.includes(activeQuestionItemId) :
      completedMainIdsRef.current.includes(recoveryQuestion?.questionId ?? '')))
  useEffect(() => {
    let current = true
    setCaptureReview(undefined)
    if (!ticket || !reviewEnabled || !recoveryQuestion) return
    void checkRecordingRecovery(ticket.id, apiClient.getDeviceId() ?? '', scopeForRecovery, recoveryCount, recoveryLimit)
      .then(review => { if (current) setCaptureReview(review) })
      .catch(() => { if (current) setError(RECORDING_EVIDENCE_FAILURE_MESSAGE) })
    return () => { current = false }
  }, [ticket?.id, scopeForRecovery, reviewEnabled, recoveryCount, recoveryLimit, recoveryEpoch])
  const [recordingRecoveryReport, setRecordingRecoveryReport] = useState<RecoveryReport>()
  const review = reviewEnabled && captureReview?.scope === scopeForRecovery && captureReview.count === recoveryCount
    ? captureReview : undefined
  const candidate = review?.candidate
  const interruptedRecordingReplacement = replacementForInterruption(recordingRecoveryReport, candidate)
  const recoveryCandidate = reviewEnabled && candidate && recordingAnswerScopeKey(candidate.metadata) === scopeForRecovery &&
    candidate.metadata.priorCount === recoveryCount ? candidate : undefined
  // Only an explicitly stopped capture may be promoted. A prefix left by a crash
  // stays evidence-only, with replacement authority supplied by V3.
  const stoppedDialogue = isTimedRoleplay(recoveryQuestion) && recoveryCandidate?.state === 'STOPPED'
    ? recoveryCandidate : undefined
  useEffect(() => {
    if (!stoppedDialogue || conversation.waiting || conversation.phase === 'complete') return
    let current = true
    void decodeRecoveredAudio(stoppedDialogue, true).then(audio => {
      if (!current || !canRecoverNow()) return
      if (!audio) throw new Error('Unreadable recording')
      return completeQuestion(true, false, undefined, audio)
    }).catch(() => { if (current) setError(RECORDING_EVIDENCE_FAILURE_MESSAGE) })
    return () => { current = false }
  }, [stoppedDialogue?.metadata.captureId, conversation.waiting, conversation.phase])
  const canRecoverNow = () => {
    if (!ticket) return false
    const deadlineMs = recordingDeadline(ticket, ticket.activeSectionId, ticket.activeSlotId) ?? 0
    return screenRef.current === 'exam' && ticketRef.current?.id === ticket.id &&
      recordingScopeKeyRef.current === scopeForRecovery && !recordingRef.current && !examTerminatedRef.current &&
      !busyRef.current && !sectionTransitionInFlightRef.current && !submitInFlightRef.current &&
      serverNow() < deadlineMs && (!ticket.activeSectionId || getSectionRemainingSeconds(ticket, serverNow()) > 0)
  }

  async function beginQuestionRecording(replacesCaptureId?: string, replacementIncidentId?: string, delayed?: MediaStream): Promise<void> {
    if (!microphoneReady || testingMic) {
      document.getElementById('retest-microphone')?.focus()
      return
    }
    if (waitingSince || recordingStartInFlightRef.current || recordingRef.current) return
    if (!supportsRequiredRecordingFormat()) {
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Không thể bắt đầu ghi âm.')
      return
    }
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    const deviceId = apiClient.getDeviceId()
    if (!currentTicket || !question || !deviceId) return
    if (finishedRoleplays.current.has(currentTicket.id + ':' + question.questionId)) return
    recordingStartInFlightRef.current = true
    const epoch = recordingEpochRef.current
    const answerScopeKey = recordingScopeKeyRef.current
    const slotId = currentTicket.activeSlotId ?? null
    const isCurrent = () => recordingEpochRef.current === epoch &&
      !examTerminatedRef.current && screenRef.current === 'exam' &&
      !sectionTransitionInFlightRef.current && !submitInFlightRef.current &&
      recordingScopeKeyRef.current === answerScopeKey &&
      ticketRef.current?.id === currentTicket.id && (ticketRef.current?.activeSlotId ?? null) === slotId
    const captureId = crypto.randomUUID()
    try {
      try { await checkLocalStorage() } catch (error) {
        void reportPending(currentTicket, { kind: 'STORAGE_ERROR', questionId: question.questionId,
          questionItemId: activeQuestionItemId }).catch(() => undefined)
        throw error
      }
      const review = await checkRecordingRecovery(currentTicket.id, deviceId, answerScopeKey, recoveryCount, recoveryLimit)
      if (!isCurrent() || !canRecoverNow()) return
      const replacement = replacementForInterruption(syncReport.current, review.candidate)
      if (recoveryCount >= recoveryLimit || review.candidate?.metadata.captureId !== replacesCaptureId ||
          replacement !== replacementIncidentId || (!review.remaining && !replacement)) {
        setCaptureReview(review)
        if (!review.candidate) setError('Đã dùng hết lượt ghi âm.')
        return
      }
      const stream = delayed ?? streamRef.current
      if (!hasLiveAudioTrack(stream)) {
        setMicrophoneReady(false)
        return
      }
      const session = await startEvidenceAudioRecorder({
        stream,
        repository: recordingEvidenceRepository,
        metadata: {
          priorCount: recoveryCount, replacesCaptureId, replacementIncidentId,
          captureId, ticketId: currentTicket.id, studentId: currentTicket.studentId,
          shiftId: currentTicket.shiftId, deviceId, questionId: question.questionId,
          questionItemId: activeQuestionItemId, sectionId: question.sectionId ?? null,
          slotId, followUpIndex: activeFollowUp?.followUpIndex ?? 0,
          parentSubmissionId: activeFollowUp?.parentSubmissionId ?? null,
          followUpPrompt: activeFollowUp?.prompt ?? null,
          startedAtUtc: new Date(serverNow()).toISOString(), mimeType: REQUIRED_RECORDING_MIME_TYPE,
        },
        canStart: isCurrent,
        onFailure: () => { if (isCurrent()) setError(RECORDING_EVIDENCE_FAILURE_MESSAGE) },
        onStopped: () => {
          setRecoveryEpoch(value => value + 1)
          if (recordingSessionRef.current?.captureId !== captureId) return
          recordingRef.current = false
          setRecording(false)
          stopLiveLevelMonitor()
        },
      })
      if (!isCurrent()) { session.interrupt(); return }
      recordingSessionRef.current = session
      recordingStartedAtRef.current = performance.now()
      recordingPeakLevelRef.current = null
      startLiveLevelMonitor(stream)
      recordingRef.current = true
      conversation.mark(question.questionId, activeFollowUp?.followUpIndex ?? 0, 'answering')
      setRecording(true)
      setQuestionStartedAt(serverNow())
    } catch (recordError) {
      if (isCurrent()) {
        recordingSessionRef.current = null
        recordingRef.current = false
        setRecording(false)
        stopLiveLevelMonitor()
        setError(errorMessage(recordError))
      }
    } finally {
      recordingStartInFlightRef.current = false
    }
  }

  // Stop just before the server deadline even during the three-second silence window.
  // Use the same in-flight promise that Section, Slot and exam close already await.
  useEffect(() => {
    const question = ticket?.questions[questionIndex]
    if (!recording || !ticket || !question || !isTimedRoleplay(question)) return
    const deadline = recordingDeadline(ticket, question.sectionId, question.structureSlotId)
    const session = recordingSessionRef.current
    if (!session || !deadline) return
    const timer = window.setTimeout(() => {
      if (recordingSessionRef.current !== session || !recordingRef.current ||
          sectionTransitionInFlightRef.current || submitInFlightRef.current || examTerminatedRef.current) return
      void completeQuestion(false)
    }, Math.max(0, deadline - serverNow() - 100))
    return () => window.clearTimeout(timer)
  }, [recording, ticket, questionIndex, activeFollowUp, activeQuestionItemId])

  async function stopQuestionRecording(expectedScopeKey = recordingScopeKeyRef.current): Promise<Blob> {
    stopLiveLevelMonitor()
    const session = recordingSessionRef.current
    if (!session) return new Blob([], { type: REQUIRED_RECORDING_MIME_TYPE })
    try {
      if (session.answerScopeKey !== expectedScopeKey) {
        session.interrupt()
        throw new Error('Bản ghi thuộc câu khác; chỉ giữ làm bằng chứng. Hãy báo Giám thị.')
      }
      const question = ticket?.questions[questionIndex]
      if (ticket && question && isTimedRoleplay(question)) {
        window.kioskApi?.markRoleplayStop?.(ticket.id, question.questionId, activeQuestionItemId,
          activeFollowUp?.followUpIndex ?? 0, activeFollowUp?.parentSubmissionId ?? null)
      }
      return await session.stop()
    } finally {
      if (recordingSessionRef.current === session) {
        recordingSessionRef.current = null
        recordingRef.current = false
        setRecording(false)
      }
    }
  }

  async function startExam(): Promise<void> {
    if (returningFromLobbyRef.current) return
    if (!ticket || !microphoneReady) return
    if (ticket.status === 'SCHEDULED' || (!ticket.examStartedAt && !(serverNow() >= Date.parse(ticket.startTime)))) {
      setError('Vui lòng chờ đến giờ thi.')
      return
    }
    try { await checkLocalStorage() } catch (error) {
      setError(errorMessage(error) + ' · Check storage / Kiểm tra dung lượng máy.')
      return
    }
    if (ticketRef.current?.id !== ticket.id || screenRef.current !== 'lobby') return
    if (!supportsRequiredRecordingFormat()) {
      setMicrophoneReady(false)
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Vui lòng liên hệ Giám thị để đổi máy thi.')
      return
    }
    if (
      ticket.questions.length === 0 ||
      normalizeShiftStatus(ticket.shiftStatus) !== 'in_progress' ||
      ticket.isExamPublished === false
    ) {
      setError('Ca thi chưa mở hoặc chưa công bố bộ câu hỏi.')
      return
    }
    const endAt = Date.parse(shiftEnd(ticket))
    const now = serverNow()
    if (!pendingFinal.current && (!Number.isFinite(endAt) || now >= endAt)) {
      setError('Ca thi đã hết thời gian theo máy chủ.')
      return
    }
    setError('')
    setNotice('')
    if (!ticket.examStartedAt) {
      setBusy(true)
      try {
        const isCurrentLobby = () =>
          ticketRef.current?.id === ticket.id && !examTerminatedRef.current && screenRef.current === 'lobby'
        if (pendingStart?.ticketId !== ticket.id && window.kioskApi?.getSecuritySnapshot) {
          const freshSnapshot = await window.kioskApi.getSecuritySnapshot(true).catch(() => null)
          if (!isCurrentLobby()) return
          if (freshSnapshot) {
            setSecuritySnapshot(freshSnapshot)
            syncClientDeviceId(freshSnapshot.deviceId)
          }
          if (runtimeInfo.isKioskMode && !runtimeInfo.altTabTestMode) {
            const agent = freshSnapshot?.windowsAgent ?? null
            const effectiveDisplays = Math.max(runtimeInfo.displayCount, freshSnapshot?.displayCount ?? 1)
            if (effectiveDisplays > 1 && !allowMultipleDisplays) {
              setError(`Đang kết nối ${effectiveDisplays} màn hình (yêu cầu chỉ dùng 1 màn hình). Vui lòng ngắt màn hình phụ trước khi bắt đầu làm bài.`)
              return
            }
            if (runtimeInfo.platform === 'win32' && !agent) {
              setError('Không thể xác minh an toàn máy thi. Vui lòng báo Giám thị để kiểm tra hoặc thử lại.')
              return
            }
            if (agent?.remoteControlDetected && agent.remoteControlProcesses.length > 0) {
              setError(`Đang chạy phần mềm điều khiển từ xa: ${agent.remoteControlProcesses.join(', ')}. Vui lòng đóng trước khi bắt đầu làm bài.`)
              return
            }
            if (agent?.vmDetected && agent.vmIndicators.length > 0) {
              setError(t('Hãy dùng máy tính thật để làm bài. Nếu cần trợ giúp, hãy báo Giám thị.', 'Please use a physical computer or ask your proctor for help.'))
              return
            }
            if (agent && agent.disallowedProcesses.length > 0) {
              setError(`Đang mở ứng dụng không được phép: ${agent.disallowedProcesses.join(', ')}. Vui lòng đóng trước khi bắt đầu làm bài.`)
              return
            }
            if (agent?.keyboardLockdownRequested && !agent.keyboardLockdownActive) {
              setError(t('Chưa thể kiểm tra bàn phím. Hãy báo Giám thị.', 'Keyboard check failed. Please contact your proctor.'))
              return
            }
          }
        }
        const started = pendingStart?.ticketId === ticket.id
          ? pendingStart
          : await apiClient.startExam(ticket.id)
        if (!isCurrentLobby()) return
        if (started.ticketId !== ticket.id) throw new Error('Vé thi đã thay đổi. Vui lòng đăng nhập lại.')
        setPendingStart(started)
        if (started.autoSubmittedOnTimeout) {
          await transitionToSubmitted(ticket.id)
          return
        }
        // The lobby ticket contains redacted prompts. Retry only the read, never start a second timer.
        let refreshedTicket: StudentWorkstationTicket
        for (let attempt = 0; ; attempt++) {
          if (!isCurrentLobby()) return
          try {
            refreshedTicket = await apiClient.getCurrentTicket()
            if (!isCurrentLobby()) return
            if (refreshedTicket.id !== ticket.id) throw new Error('Vé thi đã thay đổi. Vui lòng đăng nhập lại.')
            if (refreshedTicket.isSuspended || isDisciplinaryOrAuditedStatus(refreshedTicket.status)) {
              lockWithReason('SERVER_LOCKED', 'Vé thi đã bị khóa. Hãy báo Giám thị phòng thi.')
              return
            }
            if (submittedStatuses.has(refreshedTicket.status)) {
              await transitionToSubmitted(ticket.id)
              return
            }
            if (refreshedTicket.isKioskLocked || refreshedTicket.status === 'LOCKED') {
              lockWithReason('SERVER_LOCKED', 'Vé thi đã bị khóa. Hãy báo Giám thị phòng thi.')
              return
            }
            if (refreshedTicket.examStartedAt && refreshedTicket.questions.length > 0) break
          } catch (error) {
            if (error instanceof ApiProblemError && error.status >= 400 && error.status < 500) throw error
            if (attempt >= 2) throw error
          }
          if (attempt >= 2) throw new Error('Chưa tải được đề. Hãy thử lại hoặc báo Giám thị.')
          setNotice('Đã bắt đầu bài thi. Kết nối đang được khôi phục. Đồng hồ thi vẫn chạy.')
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
        }
        setPendingStart(null)
        applyServerTime(refreshedTicket.serverTimeUtc)
        const startedTicket: StudentWorkstationTicket = {
          ...refreshedTicket,
          examDeadlineUtc: refreshedTicket.examDeadlineUtc ?? started.examDeadlineUtc,
        }
        ticketRef.current = startedTicket
        setTicket(startedTicket)
        const { mergedSubmittedItemIds, doneMainIds } = hydrateTicketProgressFromQuestions(
          startedTicket,
          startedTicket.followUps ?? [],
          startedTicket.submittedQuestionItemIds ?? [],
        )
        const targetIndex = firstQuestionIndexForActiveScope(startedTicket, doneMainIds)
        setQuestionIndex(targetIndex)
        setActiveQuestionItemId(
          resolveFirstUnsubmittedQuestionItemId(
            startedTicket.questions[targetIndex],
            mergedSubmittedItemIds,
          ),
        )
        setNotice('')
      } catch (startError) {
        if (ticketRef.current?.id !== ticket.id || examTerminatedRef.current || screenRef.current !== 'lobby') return
        setNotice('')
        const conflict = classifyByodConflict(startError)
        if (conflict) {
          handleByodConflict(conflict, describeByodConflict(conflict))
        } else if (isTicketLockedError(startError)) {
          lockWithReason('SERVER_LOCKED', errorMessage(startError))
        } else if (isKioskUpgradeRequiredError(startError)) {
          lockWithReason('SERVER_LOCKED', describeKioskUpgradeRequired(startError, runtimeInfo.kioskVersion))
        } else {
          setError(errorMessage(startError))
        }
        return
      } finally {
        setBusy(false)
      }
    }
    updateSecurityWarning('', null)
    if (!hasLiveAudioTrack(streamRef.current)) setMicrophoneReady(false)
    const current = ticketRef.current
    if (!current || current.id !== ticket.id || screenRef.current !== 'lobby') return
    if (hasSectionRuntime(current)) {
      try {
        const restored = await restoreParts(current, apiClient.getDeviceId() ?? '', serverNow())
        if (ticketRef.current?.id !== current.id || screenRef.current !== 'lobby') return
        const intent = await readFinal(current, apiClient.getDeviceId() ?? '')
        if (ticketRef.current?.id !== current.id || screenRef.current !== 'lobby') return
        if (intent) {
          pendingFinal.current = { ...intent, ticketId: current.id }
          setWaitingSince(serverNow())
        }
        deferredSections.current = restored.pending
        deferredRevision.current = restored.revision
        manualTimes.current = restored.manualTimes
        if (restored.pending.size) {
          await reportPending(current)
          const updated = await replayParts(current)
          if (ticketRef.current?.id !== current.id || screenRef.current !== 'lobby') return
          ticketRef.current = updated
          setTicket(updated)
          setQuestionIndex(firstQuestionIndexForActiveScope(updated, completedMainIdsRef.current))
          setActiveQuestionItemId(null)
        }
      } catch {
        setError(t('Không thể đối soát phần thi trên máy. Hãy báo Giám thị.', 'Unable to reconcile local parts. Notify your proctor.'))
        return
      }
    }
    examTerminatedRef.current = false
    autoSubmitTriggeredRef.current = false
    submitInFlightRef.current = false
    setClockNow(now)
    screenRef.current = 'exam'
    setScreen('exam')
  }

  async function finishConversation() {
    const source = ticketRef.current
    const question = source?.questions[questionIndex]
    if (!source || !question || !isTimedRoleplay(question) || recordingRef.current || recordingStartInFlightRef.current ||
        screenRef.current !== 'exam' || submitInFlightRef.current || sectionTransitionInFlightRef.current ||
        completeQuestionPromiseRef.current || examTerminatedRef.current) return
    const id = question.questionId
    const key = source.id + ':' + id
    if (finishedRoleplays.current.has(key)) return
    await roleplayDecision(source.id, id, 'sealed')
    finishedRoleplays.current.add(key)
    if (ticketRef.current?.id !== source.id || activeQuestionRef.current !== id || screenRef.current !== 'exam') return
    pendingFollowUps.current.delete(id)
    setActiveFollowUp(null)
    conversation.mark(id, Number.MAX_SAFE_INTEGER, 'complete', source)
    const updated = { ...ticketRef.current, questions: ticketRef.current.questions.map(q =>
      q.questionId === id ? { ...q, roleplayFinished: true } : q) }
    ticketRef.current = updated
    setTicket(updated)
    if (navigator.onLine) void flushPendingTurnDrafts(updated, true, true).catch(() => setSyncProblem(true))
  }

  function handleToggleRecording(): void {
    const activeQuestion = ticketRef.current?.questions[questionIndex]
    if (
      examTerminatedRef.current ||
      screenRef.current !== 'exam' ||
      switchingQuestion.current ||
      (!recording && Boolean(recoveryCandidate)) ||
      (!recording && activeQuestion && recordingPolicy(activeQuestion, activeQuestionItemId,
        activeFollowUp?.followUpIndex ?? 0, !activeFollowUp && (activeQuestionItemId
          ? submittedQuestionItemIdsRef.current.includes(activeQuestionItemId)
          : completedMainIdsRef.current.includes(activeQuestion.questionId)), activeTake).remaining === 0) ||
      busy ||
      transcribing ||
      generatingFollowUp ||
      transcriptReviewPending ||
      submitInFlightRef.current ||
      completeQuestionPromiseRef.current ||
      sectionTransitionInFlightRef.current ||
      recordingStartInFlightRef.current
    ) {
      return
    }
    if (recording) {
      void completeQuestion(false)
    } else {
      setError('')
      setNotice('')
      void beginQuestionRecording().catch((recordError) => {
        setError(errorMessage(recordError))
      })
    }
  }

  function handleTranscriptChange(nextValue: string): void {
    transcriptDraftRef.current = nextValue
    setTranscriptDraft(nextValue)
    if (transcriptReviewPending) {
      const evaluation = evaluateTranscriptEdit(initialTranscriptRef.current, nextValue)
      if (!evaluation.isExceeded) {
        lastValidTranscriptRef.current = nextValue
      }
    }
  }

  function handleRestoreOriginalTranscript(): void {
    const original = initialTranscriptRef.current
    transcriptDraftRef.current = original
    setTranscriptDraft(original)
    lastValidTranscriptRef.current = original
  }

  async function selectSectionQuestion(questionId: string, itemId?: string): Promise<void> {
    if (conversation.locked) return
    const source = ticketRef.current
    if (!source?.activeSectionId || isStrictSlotTimersSection(source) || switchingQuestion.current ||
        screenRef.current !== 'exam' || busyRef.current || sectionTransitionInFlightRef.current ||
        submitInFlightRef.current || recordingStartInFlightRef.current || recordingRef.current ||
        transcribing || generatingFollowUp || completeQuestionPromiseRef.current ||
        getSectionRemainingSeconds(source, serverNow()) <= 0) return
    const index = source.questions.findIndex(q => q.questionId === questionId && q.sectionId === source.activeSectionId)
    const target = source.questions[index]
    const previous = source.questions[questionIndex]
    if (!target || !previous || (itemId && !target.items?.some(item => item.id === itemId))) return
    if (index === questionIndex && (!itemId || itemId === activeQuestionItemId)) return
    switchingQuestion.current = true
    try {
      if (pendingTranscriptAudioRef.current || transcriptReviewPending) {
        if (!await completeQuestion(false)) return
      }
      if (isWritingQuestion(previous)) {
        const key = buildWritingDraftKey(source.id, previous.questionId, activeQuestionItemId)
        if (!completedMainIdsRef.current.includes(previous.questionId) &&
            !(activeQuestionItemId && submittedQuestionItemIdsRef.current.includes(activeQuestionItemId))) {
          setBusy(true)
          const text = latestWritingTextByKeyRef.current.get(key)
          if (text !== undefined) await saveWritingLocalDraft(text)
        }
      }
      if (ticketRef.current?.id !== source.id || ticketRef.current.activeSectionId !== source.activeSectionId ||
          sectionTransitionInFlightRef.current || submitInFlightRef.current || screenRef.current !== 'exam') return
      stopActiveExamAudio()
      setQuestionIndex(index)
      setActiveQuestionItemId(itemId ?? resolveFirstUnsubmittedQuestionItemId(target, submittedQuestionItemIdsRef.current))
      setActiveFollowUp(pendingFollowUps.current.get(questionId) ?? null)
      pendingTimestampsRef.current = null
      initialTranscriptRef.current = transcriptDraftRef.current = lastValidTranscriptRef.current = ''
      setInitialTranscript('')
      setTranscriptDraft('')
      setTranscriptBufferRemaining(0)
      setQuestionStartedAt(null)
      setNotice('')
      setError('')
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      switchingQuestion.current = false
      if (!sectionTransitionInFlightRef.current && !submitInFlightRef.current) setBusy(false)
    }
  }

  function handleSelectQuestionItem(questionItemId: string): void {
    if (ticket?.activeSectionId && !isStrictSlotTimersSection(ticket)) {
      void selectSectionQuestion(ticket.questions[questionIndex].questionId, questionItemId)
      return
    }
    if (
      busyRef.current ||
      recordingStartInFlightRef.current ||
      recordingRef.current ||
      transcribing ||
      generatingFollowUp ||
      transcriptReviewPending ||
      submittedQuestionItemIdsRef.current.includes(questionItemId)
    ) return
    const itemExists = ticket?.questions[questionIndex]?.items?.some((item) => item.id === questionItemId)
    if (!itemExists || questionItemId === activeQuestionItemId) return
    pendingTranscriptAudioRef.current = null
    pendingTimestampsRef.current = null
    initialTranscriptRef.current = ''
    transcriptDraftRef.current = ''
    lastValidTranscriptRef.current = ''
    setInitialTranscript('')
    setTranscriptDraft('')
    setTranscriptBufferRemaining(0)
    setActiveQuestionItemId(questionItemId)
    setNotice('')
  }

  async function chooseTake(takeNumber: number, finalize: boolean) {
    if (!ticket || busyRef.current || recordingRef.current || sectionTransitionInFlightRef.current || submitInFlightRef.current) return
    const question = ticket.questions[questionIndex]
    const policy = recordingPolicy(question, activeQuestionItemId, activeFollowUp?.followUpIndex ?? 0, false, activeTake)
    if (!policy.canChoose || !policy.takes.some(t => t.takeNumber === takeNumber)) return
    busyRef.current = true
    setBusy(true)
    setError('')
    try {
      let audio = activeTake?.takes?.find(t => t.takeNumber === takeNumber)?.audio
      let submissionId: string | undefined
      if (policy.reviewing) {
        if (finalize || serverNow() >= (recordingDeadline(ticket, question.sectionId, question.structureSlotId) ?? Infinity)) return
        const draft = await chooseLocalTake(ticket, activeTakeKey, takeNumber, false, serverNow())
        audio = draft.audio
      } else if (policy.legacySelection) {
        submissionId = await apiClient.selectRecording(ticket.id, {
          questionId: question.questionId, questionItemId: activeQuestionItemId,
          expectedRecordingCount: policy.count, takeNumber, finalize,
        })
      }
      if (ticketRef.current?.id !== ticket.id || ticketRef.current.activeSectionId !== ticket.activeSectionId) return
      setTakes(current => ({ ...current, [activeTakeKey]: {
        ...activeTake, audio, count: policy.count, selectedTakeNumber: takeNumber, isFinalized: finalize,
        takes: finalize ? [{ takeNumber, audio }] : activeTake?.takes,
      } }))
      if (finalize && submissionId) {

        await completeQuestion(false, false, submissionId)
      }
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function completeQuestion(isAutoBufferFinalize = false, sendReview = false, confirmedId?: string, recovery?: RecoveredAudio): Promise<{
    questionId: string
    followUpIndex: number
    rawVoiceTranscript: string
    finalTranscript: string
  } | null> {
    if (completeQuestionPromiseRef.current) {
      return completeQuestionPromiseRef.current
    }
    if (examTerminatedRef.current || !ticket) return null
    const question = ticket.questions[questionIndex]
    if (!question) return null
    const answerScopeSlotId = ticket.activeSlotId ?? null
    const answerScopeIsCurrent = () =>
      !conversation.signal.aborted &&
      ticketRef.current?.id === ticket.id &&
      ticketRef.current.activeSectionId === ticket.activeSectionId &&
      (ticketRef.current.activeSlotId ?? null) === answerScopeSlotId
    if (question.gradingMode === 'TEXT_RUBRIC' || question.archetypeCode === 'TEXT_WRITING') {
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      initialTranscriptRef.current = ''
      transcriptDraftRef.current = ''
      lastValidTranscriptRef.current = ''
      setInitialTranscript('')
      setTranscriptDraft('')
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      return null
    }
    if (transcriptReviewPending && !pendingTranscriptAudioRef.current) {
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      return null
    }

    const run = (async () => {
      setBusy(true)
      setError('')
      try {
        let audio = sendReview ? activeTake?.audio : pendingTranscriptAudioRef.current
        if (sendReview && (!activeTake?.reviewing || !audio || recordingRef.current)) return null
        let rawVoiceTranscript = initialTranscriptRef.current
        let finalTranscript = transcriptDraftRef.current.trim()
        let timestampsWhisper = pendingTimestampsRef.current
        const questionPolicy = resolveQuestionPolicy(question, ticket)
        const policy = recordingPolicy(question, activeQuestionItemId, activeFollowUp?.followUpIndex ?? 0, false, activeTake)
        const isVoiceOnly = questionPolicy.inputMode === 'VoiceOnly' || policy.reviewBeforeSending
        // A transcript timer must never choose a recording on the student’s behalf.
        const capturedCount = sendReview ? undefined : policy.nextLocalCount
        const reviewCount = capturedCount
        const expectedRecordingCount = capturedCount || policy.reviewing ? 0 : policy.serverCount
        const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
        const currentFollowUpIndex = activeFollowUp ? activeFollowUp.followUpIndex : 0
        const currentParentId = activeFollowUp ? activeFollowUp.parentSubmissionId : null
        const currentPrompt = activeFollowUp ? activeFollowUp.prompt : null

        let answerResult: { submissionId: string; canRequestFollowUp?: boolean; recordingCount?: number }
        const selectable = policy.legacySelection
        if (confirmedId) {
          answerResult = { submissionId: confirmedId, canRequestFollowUp: questionPolicy.hasFollowUp }
        } else {
          if (!audio) {
            const captureDurationMs =
              recordingStartedAtRef.current === null ? 0 : performance.now() - recordingStartedAtRef.current
            const capturePeakLevel = recordingPeakLevelRef.current
            const captureId = recovery?.captureId ?? recordingSessionRef.current?.captureId
            audio = recovery?.audio ?? await stopQuestionRecording(recordingAnswerScopeKey({
              ticketId: ticket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
              sectionId: question.sectionId ?? null, slotId: answerScopeSlotId, followUpIndex: currentFollowUpIndex,
            }))
            recordingStartedAtRef.current = null
            recordingPeakLevelRef.current = null
            if (!isAutoBufferFinalize && !isTimedRoleplay(question)) {
              const singleWord = currentFollowUpIndex === 0 && Boolean(activeQuestionItemId) && presentationKind(question) === 'READ_ALOUD_CLOZE'
              const captureFailure = evaluateAudioCapture(
                recovery?.durationMs ?? captureDurationMs, recovery ? null : capturePeakLevel, singleWord,
              )
              if (captureFailure) {
                if (captureId) await markCaptureDisposition(captureId, 'INVALID')
                throw new Error(describeAudioGuardFailure(captureFailure, singleWord, language === 'en'))
              }
            }
            if (audio.size === 0) {
              if (submitInFlightRef.current) return null
              throw new Error('Không thu được dữ liệu âm thanh cho lượt trả lời này. Vui lòng kiểm tra micro.')
            }

            // Persist encrypted RECORDED draft BEFORE STT so network failures never lose recorded audio.
            const draftKey = buildTurnDraftKey(ticket.id, question.questionId, currentFollowUpIndex, activeQuestionItemId)
            const digestPair = await sha256HexAndBase64(audio)
            const nowIso = new Date(serverNow()).toISOString()
            let uploadAuthorization = null as Awaited<ReturnType<typeof apiClient.createQuestionAudioUploadAuthorization>> | null
            try {
              await saveTurnDraft({
                metadata: {
                  draftKey,
                  ticketId: ticket.id,
                  shiftId: ticket.shiftId,
                  studentId: ticket.studentId,
                  questionId: question.questionId,
                  questionItemId: activeQuestionItemId,
                  sectionId: question.sectionId ?? null,
                  structureSlotId: question.structureSlotId ?? null,
                  followUpIndex: currentFollowUpIndex,
                  parentSubmissionId: currentParentId,
                  followUpPrompt: currentPrompt,
                  initialVoiceTranscript: null,
                  transcriptWhisper: '',
                  timestampsWhisper: null,
                  timeSpentSeconds: elapsed,
                  isManuallyEdited: false,
                  objectKey: null,
                  sha256: digestPair.hex,
                  sha256Base64: digestPair.base64,
                  uploadAuthorization: null,
                  recordingLeaseToken: null,
                  deviceId: apiClient.getDeviceId() ?? undefined,
                  queued: isVoiceOnly && !capturedCount && !selectable,
                  expectedRecordingCount, reviewCount: capturedCount,
                  stage: 'RECORDED',
                  createdAt: nowIso,
                  updatedAt: nowIso,
                },
                audio,
              }, true, serverNow)
              if (captureId) await markCaptureDisposition(captureId, 'HANDED_OFF')
                .catch(() => setRecordingEvidenceNotice(RECORDING_EVIDENCE_FAILURE_MESSAGE))
              if (isVoiceOnly && !reviewCount && !selectable && answerScopeIsCurrent()) {
                setTakes(current => ({ ...current, [draftKey]: { count: 1, syncing: true, isFinalized: true } }))
              }
              if (reviewCount && isVoiceOnly && answerScopeIsCurrent()) {
                const preview = { count: reviewCount, audio, reviewing: true, selectedTakeNumber: reviewCount,
                  takes: [...(activeTake?.takes ?? []), { takeNumber: reviewCount, audio }] }
                setTakes(current => ({ ...current, [draftKey]: preview }))
              }
              const savedDrafts = await loadTicketTurnDrafts(ticket.id)
              setPendingTurnDraftsCount(savedDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
              if (reviewCount && isVoiceOnly) return null
            } catch (error) {
              setRecordingEvidenceNotice(RECORDING_EVIDENCE_FAILURE_MESSAGE)
              throw error
            }

            // Voice-only turns reuse the original local seal when turn-sync authorizes the upload.
            if (!isVoiceOnly) {
            uploadAuthorization = await apiClient.createQuestionAudioUploadAuthorization(
              ticket.id,
              question.questionId,
              currentFollowUpIndex,
              digestPair.base64,
              activeQuestionItemId,
              expectedRecordingCount,
            )
            await saveTurnDraft({
              metadata: {
                draftKey,
                ticketId: ticket.id,
                shiftId: ticket.shiftId,
                studentId: ticket.studentId,
                questionId: question.questionId,
                questionItemId: activeQuestionItemId,
                sectionId: question.sectionId ?? null,
                structureSlotId: question.structureSlotId ?? null,
                followUpIndex: currentFollowUpIndex,
                parentSubmissionId: currentParentId,
                followUpPrompt: currentPrompt,
                initialVoiceTranscript: null,
                transcriptWhisper: '',
                timestampsWhisper: null,
                timeSpentSeconds: elapsed,
                isManuallyEdited: false,
                objectKey: uploadAuthorization.objectKey,
                sha256: digestPair.hex,
                sha256Base64: digestPair.base64,
                uploadAuthorization,
                recordingLeaseToken: uploadAuthorization.recordingLeaseToken ?? null,
                deviceId: apiClient.getDeviceId() ?? undefined,
                expectedRecordingCount, reviewCount: capturedCount,
                stage: 'UPLOAD_AUTHORIZED',
                createdAt: nowIso,
                updatedAt: new Date(serverNow()).toISOString(),
              },
              audio,
            })

            }
            if (!isVoiceOnly && uploadAuthorization) {
              if (answerScopeIsCurrent()) setTranscribing(true)
              try {
                const hint = activeFollowUp
                  ? `${question.title} ${activeFollowUp.prompt}`
                  : `${question.title} ${question.content}`
                const effectiveHint = question.englishStt ? 'lang:en' : hint
                const transcription = await apiClient.transcribe(audio, effectiveHint, '')
                rawVoiceTranscript = transcription.text.trim()
                if (!isAutoBufferFinalize && isPromptEcho(rawVoiceTranscript, `${question.title} ${question.content}`)) {
                  await deleteTurnDraft(draftKey).catch(() => undefined)
                  setPendingTurnDraftsCount((current) => Math.max(0, current - 1))
                  throw new Error(describeAudioGuardFailure('PROMPT_ECHO'))
                }
                finalTranscript = rawVoiceTranscript
                timestampsWhisper = transcription.timestampsJson ?? null
                if (answerScopeIsCurrent()) pendingTimestampsRef.current = timestampsWhisper
              } finally {
                if (answerScopeIsCurrent()) setTranscribing(false)
              }

              await saveTurnDraft({
                metadata: {
                  draftKey,
                  ticketId: ticket.id,
                  shiftId: ticket.shiftId,
                  studentId: ticket.studentId,
                  questionId: question.questionId,
                  questionItemId: activeQuestionItemId,
                  sectionId: question.sectionId ?? null,
                  structureSlotId: question.structureSlotId ?? null,
                  followUpIndex: currentFollowUpIndex,
                  parentSubmissionId: currentParentId,
                  followUpPrompt: currentPrompt,
                  initialVoiceTranscript: rawVoiceTranscript,
                  transcriptWhisper: finalTranscript,
                  timestampsWhisper,
                  timeSpentSeconds: elapsed,
                  isManuallyEdited: false,
                  objectKey: uploadAuthorization.objectKey,
                  sha256: digestPair.hex,
                  sha256Base64: digestPair.base64,
                  uploadAuthorization,
                  recordingLeaseToken: uploadAuthorization.recordingLeaseToken ?? null,
                  deviceId: apiClient.getDeviceId() ?? undefined,
                  expectedRecordingCount, reviewCount: capturedCount,
                  stage: 'UPLOAD_AUTHORIZED',
                  createdAt: nowIso,
                  updatedAt: new Date(serverNow()).toISOString(),
                },
                audio,
              }).catch(() => undefined)
            } else {
              rawVoiceTranscript = ''
              finalTranscript = ''
              timestampsWhisper = null
              if (answerScopeIsCurrent()) pendingTimestampsRef.current = null
            }

            if (
              !isAutoBufferFinalize &&
              questionPolicy.inputMode === 'VoiceWithTranscriptEdit' &&
              !submitInFlightRef.current &&
              answerScopeIsCurrent()
            ) {
              pendingTranscriptAudioRef.current = audio
              const bufferSeconds = questionPolicy.transcriptBufferSeconds
              initialTranscriptRef.current = rawVoiceTranscript
              transcriptDraftRef.current = finalTranscript
              setInitialTranscript(rawVoiceTranscript)
              setTranscriptDraft(finalTranscript)
              lastValidTranscriptRef.current = finalTranscript
              setTranscriptReviewPending(true)
              setTranscriptBufferRemaining(bufferSeconds)
              setNotice(`Nội dung nhận diện đã sẵn sàng. Bạn có ${bufferSeconds} giây để kiểm tra thuật ngữ (tối đa 35%).`)
              return null
            }
          }

          if (sendReview) {
            const confirmedAt = serverNow()
            if (confirmedAt >= (recordingDeadline(ticket, question.sectionId, question.structureSlotId) ?? Infinity)) return null
            const chosen = await chooseLocalTake(ticket, activeTakeKey, policy.selectedTakeNumber, true, confirmedAt)
            audio = chosen.audio
            rawVoiceTranscript = chosen.metadata.initialVoiceTranscript ?? ''
            finalTranscript = chosen.metadata.transcriptWhisper
            timestampsWhisper = chosen.metadata.timestampsWhisper ?? null
            if (answerScopeIsCurrent()) {
              setTakes(old => ({ ...old, [activeTakeKey]: { count: policy.count, selectedTakeNumber: policy.selectedTakeNumber,
                syncing: true, isFinalized: true } }))
            }
          }
          let isManuallyEdited = false
          if (isVoiceOnly) {
            finalTranscript = rawVoiceTranscript
            isManuallyEdited = false
          } else {
            const editEval = evaluateTranscriptEdit(rawVoiceTranscript, finalTranscript)
            if (editEval.isExceeded) {
              if (isAutoBufferFinalize || submitInFlightRef.current) {
                finalTranscript = (lastValidTranscriptRef.current || rawVoiceTranscript).trim()
                isManuallyEdited = evaluateTranscriptEdit(rawVoiceTranscript, finalTranscript).isManuallyEdited
              } else {
                throw new Error(
                  `Mức độ chỉnh sửa (${editEval.percent.toFixed(1)}%) vượt quá giới hạn tối đa 35.0%. Vui lòng giảm chỉnh sửa hoặc khôi phục bản gốc.`,
                )
              }
            } else {
              isManuallyEdited = editEval.isManuallyEdited
            }
          }

          if (audio.size === 0) {
            if (submitInFlightRef.current) return null
            throw new Error('Không thu được dữ liệu âm thanh cho lượt trả lời này. Vui lòng kiểm tra micro.')
          }

          if (answerScopeIsCurrent()) setNotice('')
          if (reviewCount && !isVoiceOnly) {
            const draft = (await loadTicketTurnDrafts(ticket.id)).find(d => d.metadata.draftKey === activeTakeKey)
            if (!draft) throw new Error('Recording unavailable')
            await saveTurnDraft({ audio, metadata: { ...draft.metadata, reviewCount, expectedRecordingCount: 0,
              initialVoiceTranscript: rawVoiceTranscript, transcriptWhisper: finalTranscript, isManuallyEdited } })
            const preview = { count: reviewCount, audio, reviewing: true, selectedTakeNumber: reviewCount,
              takes: [...(activeTake?.takes ?? []), { takeNumber: reviewCount, audio }] }
            setTakes(current => ({ ...current, [activeTakeKey]: preview }))
            pendingTranscriptAudioRef.current = null
            setTranscriptReviewPending(false)
            setTranscriptBufferRemaining(0)
            return null
          }
          if ((isTimedRoleplay(question) || (ticket.activeSectionId && !isStrictSlotTimersSection(ticket))) && !selectable) {
            if (!sendReview) {
              const local = (await loadTicketTurnDrafts(ticket.id)).find(d => d.metadata.draftKey === activeTakeKey)
              if (!local) throw new Error('Recording unavailable')
              await saveTurnDraft({ audio, metadata: { ...local.metadata, queued: true, deliveryStartedAt: new Date(serverNow()).toISOString(),
                initialVoiceTranscript: rawVoiceTranscript, transcriptWhisper: finalTranscript,
                timestampsWhisper, isManuallyEdited } }, false)
            }
            if (answerScopeIsCurrent()) {
              conversation.mark(question.questionId, currentFollowUpIndex, 'sending')
              if (!sendReview) setTakes(old => ({ ...old, [activeTakeKey]: { count: policy.count || 1, syncing: true, isFinalized: true } }))
              pendingTranscriptAudioRef.current = null
              pendingTimestampsRef.current = null
              setTranscriptReviewPending(false)
              setTranscriptBufferRemaining(0)
              setPendingTurnDraftsCount((await loadTicketTurnDrafts(ticket.id)).filter(d => !isUnconfirmedTake(d.metadata)).length)
              const remaining = question.items?.filter(item => item.id !== activeQuestionItemId &&
                !submittedQuestionItemIdsRef.current.includes(item.id) &&
                !takes[buildTurnDraftKey(ticket.id, question.questionId, 0, item.id)]?.syncing) ?? []
              const order = question.items?.find(item => item.id === activeQuestionItemId)?.orderIndex ?? -1
              const next = remaining.find(item => item.orderIndex > order) ?? remaining[0]
              if (next && !currentFollowUpIndex) setActiveQuestionItemId(next.id)
            }
            if (isOnline) void flushPendingTurnDrafts(ticket, true, true).catch(() => {
              if (currentTurn.current === activeTakeKey) setNotice('Bài đã lưu trên máy, đang chờ đồng bộ.')
            })
            return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
          }
          answerResult = await uploadAndSubmitTurn(
            ticket,
            question.questionId,
            currentFollowUpIndex,
            currentParentId,
            currentPrompt,
            audio,
            rawVoiceTranscript,
            finalTranscript,
            isManuallyEdited,
            elapsed,
            timestampsWhisper,
            activeQuestionItemId,
          )

          if (answerScopeIsCurrent()) {
            const count = answerResult.recordingCount ?? policy.serverCount + 1
            const playback = question.allowRecordingPlayback === false ? undefined : audio
            const take = { count, audio: playback, selectedTakeNumber: sendReview ? policy.selectedTakeNumber : count, isFinalized: !selectable,
              takes: selectable ? [...(activeTake?.takes ?? []), { takeNumber: count, audio: playback }] : [] }
            setTakes(current => ({ ...current, [activeTakeKey]: take }))
            pendingTranscriptAudioRef.current = null
            pendingTimestampsRef.current = null
            setTranscriptReviewPending(false)
            setTranscriptBufferRemaining(0)
          }

        }

        const updatedSubmittedItemIds =
          currentFollowUpIndex === 0 &&
          activeQuestionItemId &&
          !submittedQuestionItemIdsRef.current.includes(activeQuestionItemId)
            ? [...submittedQuestionItemIdsRef.current, activeQuestionItemId]
            : submittedQuestionItemIdsRef.current
        if (updatedSubmittedItemIds !== submittedQuestionItemIdsRef.current) {
          submittedQuestionItemIdsRef.current = updatedSubmittedItemIds
          setSubmittedQuestionItemIds(updatedSubmittedItemIds)
          setTicket((current) =>
            current && current.id === ticket.id
              ? { ...current, submittedQuestionItemIds: updatedSubmittedItemIds }
              : current,
          )
        }
        if (currentFollowUpIndex === 0 && activeQuestionItemId) {
          setSubmittedItemAnswers((current) => ({ ...current, [activeQuestionItemId]: finalTranscript }))
        }

        const itemIndex = question.items?.findIndex((item) => item.id === activeQuestionItemId) ?? -1
        const remainingItems = (question.items ?? []).filter(item => !updatedSubmittedItemIds.includes(item.id))
          .sort((left, right) => left.orderIndex - right.orderIndex)
        const order = question.items?.[itemIndex]?.orderIndex ?? -1
        const nextUnsubmittedItem = remainingItems.find(item => item.orderIndex > order) ?? remainingItems[0]
        const questionFullyAnswered = !question.items?.length || !nextUnsubmittedItem
        const updatedCompletedMainIds =
          currentFollowUpIndex === 0 && questionFullyAnswered && !completedMainIdsRef.current.includes(question.questionId)
            ? [...completedMainIdsRef.current, question.questionId]
            : completedMainIdsRef.current
        if (updatedCompletedMainIds !== completedMainIdsRef.current) {
          completedMainIdsRef.current = updatedCompletedMainIds
          setCompletedMainIds(updatedCompletedMainIds)
        }

        if (submitInFlightRef.current) {
          return {
            questionId: question.questionId,
            followUpIndex: currentFollowUpIndex,
            rawVoiceTranscript,
            finalTranscript,
          }
        }

        if (selectable && !confirmedId) {
          return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
        }
        if (currentFollowUpIndex === 0 && nextUnsubmittedItem) {
          if (!answerScopeIsCurrent()) {
            return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
          }
          setActiveQuestionItemId(nextUnsubmittedItem.id)
          const completedOrder = itemIndex >= 0 ? (question.items?.[itemIndex]?.orderIndex ?? itemIndex + 1) : 1
          setNotice(`Đã lưu câu ${completedOrder}. Tiếp tục câu ${nextUnsubmittedItem.orderIndex}.`)
          return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
        }

        // Check AI Follow-Up if enabled and allowed
        const scopeHasFollowUpTime = canRequestFollowUpForActiveScope(ticket, serverNow())
        let followUpWasRequested = false
        let followUpFailed = false
        let needsReview = false
        if (
          answerScopeIsCurrent() &&
          !sectionTransitionInFlightRef.current && !submitInFlightRef.current &&
          answerResult.canRequestFollowUp &&
          questionPolicy.hasFollowUp &&
          scopeHasFollowUpTime
        ) {
          followUpWasRequested = true
          followUpFailed = true
          setGeneratingFollowUp(true)
          setNotice('Đang chuẩn bị câu hỏi phụ. Câu trả lời của bạn đã được ghi nhận.')
          followUpAbortControllerRef.current?.abort()
          const followUpAbortController = new AbortController()
          followUpAbortControllerRef.current = followUpAbortController
          followUpScopeRef.current = {
            slotId: ticket.activeSlotId ?? null,
            questionId: question.questionId,
          }
          const followUpWaitBudgetMs = getFollowUpWaitBudgetMs(ticket, serverNow(), Boolean(finalTranscript.trim()))
          const followUpWaitDeadlineMs = Date.now() + followUpWaitBudgetMs
          const followUpTimeoutId = window.setTimeout(
            () => followUpAbortController.abort(),
            followUpWaitBudgetMs,
          )
          try {
            const requestTurn = async () => {
              for (let retry = 0; ; retry++) {
                try {
                  return await apiClient.requestNextFollowUp(ticket.id, answerResult.submissionId, followUpAbortController.signal)
                } catch (error) {
                  if (presentationKind(question) !== 'AI_ROLEPLAY' || !isTransientFollowUpFailure(error) ||
                    retry >= 2 || Date.now() + FOLLOW_UP_POLL_INTERVAL_MS >= followUpWaitDeadlineMs) throw error
                  await new Promise(resolve => window.setTimeout(resolve, FOLLOW_UP_POLL_INTERVAL_MS))
                  if (!answerScopeIsCurrent() || followUpAbortController.signal.aborted || submitInFlightRef.current) throw error
                }
              }
            }
            let followUpResponse = await requestTurn()
            while (followUpResponse.isProcessing && Date.now() < followUpWaitDeadlineMs) {
              if (submitInFlightRef.current || !getFollowUpWaitBudgetMs(ticket, serverNow(), true)) break
              const remainingWaitMs = followUpWaitDeadlineMs - Date.now()
              if (remainingWaitMs <= 0) break
              await new Promise((resolve) => window.setTimeout(
                resolve,
                Math.min(FOLLOW_UP_POLL_INTERVAL_MS, remainingWaitMs),
              ))
              followUpResponse = await requestTurn()
            }
            if (followUpResponse.isProcessing) {
              followUpAbortController.abort()
              if (answerScopeIsCurrent()) {
                setNotice('Câu hỏi phụ chưa sẵn sàng.')
              }
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
            const currentFollowUpScope = followUpScopeRef.current
            const currentRuntimeTicket = ticketRef.current
            if (
              submitInFlightRef.current ||
              !getFollowUpWaitBudgetMs(ticket, serverNow(), true) ||
              !answerScopeIsCurrent() ||
              currentFollowUpScope?.questionId !== question.questionId ||
              currentFollowUpScope.slotId !== (currentRuntimeTicket?.activeSlotId ?? null)
            ) {
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
            if (presentationKind(question) === 'AI_ROLEPLAY') void refreshFollowUpClock(ticket)
            if (followUpResponse.hasMoreFollowUp && followUpResponse.followUpPrompt) {
              const generated: ActiveFollowUpState = {
                questionId: question.questionId,
                parentSubmissionId: followUpResponse.parentSubmissionId,
                followUpIndex: followUpResponse.followUpIndex,
                maxFollowUpQuestions: followUpResponse.maxFollowUpQuestions,
                prompt: followUpResponse.followUpPrompt,
              }
              pendingFollowUps.current.set(question.questionId, generated)
              followUpFailed = false
              conversation.mark(question.questionId, generated.followUpIndex, 'answering')
              setActiveFollowUp(generated)
              initialTranscriptRef.current = ''
              transcriptDraftRef.current = ''
              setInitialTranscript('')
              setTranscriptDraft('')
              lastValidTranscriptRef.current = ''
              setNotice(`Câu hỏi phụ ${followUpResponse.followUpIndex}/${followUpResponse.maxFollowUpQuestions} đã sẵn sàng.`)
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
            followUpFailed = false
            needsReview = followUpResponse.outcome === 'SYSTEM_ERROR'
            if (answerScopeIsCurrent()) {
              setNotice(followUpCompletionNotice(followUpResponse.outcome))
            }
          } catch (followUpError) {
            if (followUpError instanceof Error && followUpError.name === 'AbortError') {
              if (answerScopeIsCurrent()) {
                setNotice('Câu hỏi phụ chưa sẵn sàng.')
              }
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
            const conflict = classifyByodConflict(followUpError)
            if (conflict) {
              handleByodConflict(conflict, describeByodConflict(conflict))
              return null
            }
            if (isTicketLockedError(followUpError)) {
              lockWithReason('SERVER_LOCKED', errorMessage(followUpError))
              return null
            }
            // Graceful degradation: proceed to next main question if follow-up service degraded.
            if (answerScopeIsCurrent()) {
              setNotice('Dịch vụ câu hỏi phụ đang tạm thời gián đoạn.')
            }
          } finally {
            window.clearTimeout(followUpTimeoutId)
            if (followUpAbortControllerRef.current === followUpAbortController) {
              if (followUpFailed && answerScopeIsCurrent() && presentationKind(question) === 'AI_ROLEPLAY') {
                pendingFollowUps.current.delete(question.questionId)
                setActiveFollowUp(null)
                conversation.mark(question.questionId, currentFollowUpIndex, 'unavailable')
              }
              followUpAbortControllerRef.current = null
              followUpScopeRef.current = null
              setGeneratingFollowUp(false)
            }
          }
          if (followUpAbortController.signal.aborted) {
            return {
              questionId: question.questionId,
              followUpIndex: currentFollowUpIndex,
              rawVoiceTranscript,
              finalTranscript,
            }
          }
        }

        if (!answerScopeIsCurrent()) {
          return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
        }
        pendingFollowUps.current.delete(question.questionId)
        conversation.mark(question.questionId, currentFollowUpIndex, needsReview ? 'review' : followUpFailed ? 'unavailable' : 'complete')
        setActiveFollowUp(null)
        if (ticket.activeSectionId && !isStrictSlotTimersSection(ticket)) {
          initialTranscriptRef.current = transcriptDraftRef.current = lastValidTranscriptRef.current = ''
          setInitialTranscript('')
          setTranscriptDraft('')
          return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
        }
        setActiveQuestionItemId(null)
        const activeSectionHasStrictSlotTimers = isStrictSlotTimersSection(ticket)
        const nextUnansweredIndex = ticket.questions.findIndex(
          (q) => !updatedCompletedMainIds.includes(q.questionId)
            && (!activeSectionHasStrictSlotTimers || !ticket.activeSlotId || q.structureSlotId === ticket.activeSlotId)
            && (!ticket.activeSectionId || q.sectionId === ticket.activeSectionId),
        )
        if (nextUnansweredIndex < 0) {
          initialTranscriptRef.current = ''
          transcriptDraftRef.current = ''
          setInitialTranscript('')
          setTranscriptDraft('')
          if (!followUpWasRequested) setNotice(activeSectionHasStrictSlotTimers && ticket.activeSlotId
            ? 'Câu trả lời đã được lưu. Bạn có thể sang Bài tiếp theo.'
            : ticket.activeSectionId
              ? 'Đã hoàn thành các câu hỏi trong Phần hiện tại. Bạn có thể hoàn thành Phần để tiếp tục.'
              : 'Đã hoàn thành toàn bộ câu hỏi. Nhấn "Nộp bài và khóa kiosk" để kết thúc.')
          return {
            questionId: question.questionId,
            followUpIndex: currentFollowUpIndex,
            rawVoiceTranscript,
            finalTranscript,
          }
        }

        setQuestionIndex(nextUnansweredIndex)
        initialTranscriptRef.current = ''
        transcriptDraftRef.current = ''
        setInitialTranscript('')
        setTranscriptDraft('')
        lastValidTranscriptRef.current = ''
        setNotice('')
        return {
          questionId: question.questionId,
          followUpIndex: currentFollowUpIndex,
          rawVoiceTranscript,
          finalTranscript,
        }
      } catch (questionError) {
        if (sessionRevokedRef.current) return null
        if (isSubmissionAlreadyExistsError(questionError)) {
          try {
            const replayFollowUpIndex = activeFollowUp?.followUpIndex ?? 0
            const latestState = await apiClient.getTicketState(ticket.id)
            if (latestState.ticketId === ticket.id) {
              const draftKey = buildTurnDraftKey(
                ticket.id,
                question.questionId,
                replayFollowUpIndex,
                activeQuestionItemId,
              )
              const local = (await loadTicketTurnDrafts(ticket.id)).find(d => d.metadata.draftKey === draftKey)
              if (!local?.metadata.sha256 || (await sha256HexAndBase64(local.audio)).hex !== local.metadata.sha256) throw questionError
              const receipt = latestState.followUps.find(s => s.questionId === question.questionId &&
                s.followUpIndex === replayFollowUpIndex && (s.questionItemId ?? null) === (activeQuestionItemId ?? null) &&
                s.audioHashSha256?.toLowerCase() === local.metadata.sha256)
              if (!receipt) throw questionError
              await recordAnswerReceipt(ticket.id, draftKey, local.metadata.sha256, receipt.submissionId, local.audio)
              await deleteTurnDraft(draftKey, local.metadata.sha256)
              const remainingDrafts = await loadTicketTurnDrafts(ticket.id)
              setPendingTurnDraftsCount(remainingDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
              if (answerScopeIsCurrent()) {
                setTakes(old => ({ ...old, [draftKey]: { count: local.metadata.reviewCount ?? 1,
                  selectedTakeNumber: local.metadata.selectedTakeNumber, isFinalized: true } }))
                pendingTranscriptAudioRef.current = null
                pendingTimestampsRef.current = null
                setTranscriptReviewPending(false)
                setTranscriptBufferRemaining(0)
              }
              if (replayFollowUpIndex === 0) {
                let submittedItems = submittedQuestionItemIdsRef.current
                if (activeQuestionItemId && !submittedQuestionItemIdsRef.current.includes(activeQuestionItemId)) {
                  submittedItems = [...submittedQuestionItemIdsRef.current, activeQuestionItemId]
                  submittedQuestionItemIdsRef.current = submittedItems
                  setSubmittedQuestionItemIds(submittedItems)
                }
                const questionFullyAnswered =
                  !question.items?.length || question.items.every((item) => submittedItems.includes(item.id))
                if (questionFullyAnswered && !completedMainIdsRef.current.includes(question.questionId)) {
                  const completed = [...completedMainIdsRef.current, question.questionId]
                  completedMainIdsRef.current = completed
                  setCompletedMainIds(completed)
                }
              }
              if (answerScopeIsCurrent()) {
                setError('')
                setNotice('')
              }
              return null
            }
          } catch {
            // Keep the original conflict when server state cannot confirm this exact answer.
          }
        }
        const conflict = classifyByodConflict(questionError)
        if (conflict) {
          handleByodConflict(conflict, describeByodConflict(conflict))
          return null
        }
        if (isTicketLockedError(questionError)) {
          lockWithReason('SERVER_LOCKED', errorMessage(questionError))
          return null
        }
        if (isTicketNotInProgressError(questionError)) {
          try {
            const latestState = await apiClient.getTicketState(ticket.id)
            if (latestState.isSuspended === true) {
              lockWithReason('SERVER_LOCKED', errorMessage(questionError))
              return null
            }
            if (submittedStatuses.has(latestState.status)) {
              await transitionToSubmitted(ticket.id)
              return null
            }
            if (latestState.isKioskLocked || isDisciplinaryOrAuditedStatus(latestState.status)) {
              lockWithReason('SERVER_LOCKED', errorMessage(questionError))
              return null
            }
          } catch {
            // Fall through to surface original error message
          }
        }
        if (!submitInFlightRef.current && answerScopeIsCurrent()) {
          const studentMessage = toStudentMessage(errorMessage(questionError))
          setError(studentMessage || 'Chưa thể lưu câu trả lời. Hãy thử lại hoặc báo Giám thị.')
        }
        return null
      } finally {
        if (!submitInFlightRef.current && answerScopeIsCurrent()) {
          setBusy(false)
        }
      }
    })()

    completeQuestionPromiseRef.current = run
    try {
      return await run
    } finally {
      if (completeQuestionPromiseRef.current === run) {
        completeQuestionPromiseRef.current = null
      }
    }
  }

  function revokeTrackedObjectUrl(objectUrl: string): void {
    activeObjectUrlsRef.current.delete(objectUrl)
    URL.revokeObjectURL(objectUrl)
  }

  function playTrackedObjectUrl(objectUrl: string): Promise<void> {
    activeObjectUrlsRef.current.add(objectUrl)
    return new Promise<void>((resolve, reject) => {
      const audio = new Audio(objectUrl)
      let settled = false
      const cleanup = () => {
        audio.onended = null
        audio.onerror = null
        if (activePlaybackCleanupRef.current === stopEarly) {
          activePlaybackCleanupRef.current = null
        }
      }
      const stopEarly = () => {
        if (settled) return
        settled = true
        cleanup()
        try {
          audio.pause()
          audio.src = ''
        } catch {
          // Ignore pause/reset error during teardown.
        }
        resolve()
      }
      activePlaybackCleanupRef.current = stopEarly
      audio.onended = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      audio.onerror = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error('Không phát được dữ liệu âm thanh đã tải.'))
      }
      void audio.play().catch((playErr: unknown) => {
        if (settled) return
        settled = true
        cleanup()
        reject(playErr instanceof Error ? playErr : new Error('Không phát được dữ liệu âm thanh đã tải.'))
      })
    })
  }

  async function prepareExamMedia(objectKey: string): Promise<string | undefined> {
    const currentTicket = ticketRef.current
    if (!currentTicket) {
      setError('Không xác định được vé thi hiện tại.')
      return undefined
    }
    if (slotAudioInFlightRef.current || itemAudioInFlightRef.current) return undefined

    const startTicketId = currentTicket.id
    const startGen = slotPlaybackGenRef.current
    const abortController = new AbortController()
    slotAudioAbortControllerRef.current = abortController
    slotAudioInFlightRef.current = true

    const activeQuestion = currentTicket.questions[questionIndex]
    const targetSlotId =
      activeQuestion?.structureSlotId ??
      currentTicket.activeSlotId ??
      currentTicket.slotStates?.find((slot) => slot.status === 'IN_PROGRESS')?.slotId ??
      null
    const activeSlotState = targetSlotId
      ? currentTicket.slotStates?.find((slot) => slot.slotId === targetSlotId)
      : undefined
    const effectiveMaxAudioPlays = resolveEffectiveSlotMaxAudioPlays(activeSlotState, activeQuestion)
    const effectiveRemainingAudioPlays =
      effectiveMaxAudioPlays !== null
        ? (activeSlotState?.remainingAudioPlays ??
            Math.max(0, effectiveMaxAudioPlays - (activeSlotState?.audioPlayCount ?? 0)))
        : null
    const requiresConsume = shouldConsumeSlotAudioPlay(effectiveMaxAudioPlays)

    let objectUrl: string | null = null
    try {
      if (
        requiresConsume &&
        typeof effectiveRemainingAudioPlays === 'number' &&
        effectiveRemainingAudioPlays <= 0
      ) {
        throw new Error('Đã hết lượt nghe âm thanh cho bài này.')
      }

      try {
        objectUrl = await createCachedMediaObjectUrl(startTicketId, objectKey)
      } catch {
        try {
          if (!navigator.onLine) throw new TypeError('Offline')
          const refreshed = await apiClient.refreshMediaUrls(startTicketId)
          const item = refreshed.mediaPreCache.find((media) => media.objectKey === objectKey)
          if (!item) throw new Error('Không tìm thấy âm thanh của câu hỏi.')
          await ensurePrivateMediaCached(startTicketId, [item])
          objectUrl = await createCachedMediaObjectUrl(startTicketId, objectKey)
        } catch {
          throw new Error('Chưa tải được âm thanh. Hãy kiểm tra kết nối, thử lại hoặc báo Giám thị. Lượt nghe chưa bị trừ.')
        }
      }

      const isStaleNow = () =>
        abortController.signal.aborted ||
        slotPlaybackGenRef.current !== startGen ||
        examTerminatedRef.current ||
        screenRef.current !== 'exam' ||
        ticketRef.current?.id !== startTicketId ||
        ticketRef.current.activeSlotId !== currentTicket.activeSlotId

      if (isStaleNow()) {
        URL.revokeObjectURL(objectUrl)
        objectUrl = null
        return undefined
      }

      const readyUrl = objectUrl
      objectUrl = null
      return readyUrl
    } catch (mediaError) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
      throw mediaError
    } finally {
      if (slotAudioAbortControllerRef.current === abortController) {
        slotAudioAbortControllerRef.current = null
      }
      if (slotPlaybackGenRef.current === startGen) {
        slotAudioInFlightRef.current = false
      }
    }
  }

  async function commitExamMediaPlay(objectKey: string): Promise<void> {
    const currentTicket = ticketRef.current
    if (!currentTicket) {
      throw new Error('Không xác định được vé thi hiện tại.')
    }
    const activeQuestion = currentTicket.questions[questionIndex]
    const targetSlotId =
      activeQuestion?.structureSlotId ??
      currentTicket.activeSlotId ??
      currentTicket.slotStates?.find((slot) => slot.status === 'IN_PROGRESS')?.slotId ??
      null
    const activeSlotState = targetSlotId
      ? currentTicket.slotStates?.find((slot) => slot.slotId === targetSlotId)
      : undefined
    const effectiveMaxAudioPlays = resolveEffectiveSlotMaxAudioPlays(activeSlotState, activeQuestion)
    if (!shouldConsumeSlotAudioPlay(effectiveMaxAudioPlays)) {
      return
    }
    if (effectiveMaxAudioPlays != null &&
        (activeSlotState?.remainingAudioPlays ?? effectiveMaxAudioPlays - (activeSlotState?.audioPlayCount ?? 0)) <= 0) {
      throw new Error(t('Đã hết lượt nghe.', 'No plays remaining.'))
    }
    if (!targetSlotId) {
      throw new Error('Không xác định được Slot đang làm.')
    }
    if (slotAudioInFlightRef.current) {
      throw new Error('Đang xác nhận lượt nghe âm thanh.')
    }

    const startTicketId = currentTicket.id
    const startGen = slotPlaybackGenRef.current
    const startActiveSlotId = currentTicket.activeSlotId
    const abortController = new AbortController()
    slotAudioAbortControllerRef.current = abortController
    slotAudioInFlightRef.current = true

    const isStaleNow = () =>
      abortController.signal.aborted ||
      slotPlaybackGenRef.current !== startGen ||
      examTerminatedRef.current ||
      screenRef.current !== 'exam' ||
      ticketRef.current?.id !== startTicketId ||
      ticketRef.current.activeSlotId !== startActiveSlotId

    try {
      const shared = activeQuestion?.audioObjectKey === objectKey ||
        activeQuestion?.items?.some(item => (item.promptTtsAudioKey ?? item.id) === objectKey)
      const current = () => !isStaleNow() && !submitInFlightRef.current && !sectionTransitionInFlightRef.current &&
        !!ticketRef.current && mayPlayOffline(ticketRef.current, activeQuestion, targetSlotId, serverNow())
      const local = shared && audioQuota && effectiveMaxAudioPlays != null
        ? await audioQuota.consume(targetSlotId, effectiveMaxAudioPlays, activeSlotState?.audioPlayCount, current)
        : null
      if (local && connectedRef.current) void audioQuota?.sync().catch(() => undefined)
      if (isStaleNow() || (local && !current())) throw new DOMException('Playback scope changed', 'AbortError')
      if (!local && !navigator.onLine) throw new TypeError('Offline')
      const counter = local ?? await apiClient.consumeSlotAudioPlay(
        startTicketId,
        targetSlotId,
        undefined,
        abortController.signal,
      )
      if (isStaleNow()) throw new DOMException('Playback scope changed', 'AbortError')
      setTicket((current) =>
        current && current.id === startTicketId
          ? {
              ...current,
              slotStates: current.slotStates?.map((slot) =>
                slot.slotId === counter.slotId
                  ? {
                      ...slot,
                      audioPlayCount: counter.audioPlayCount,
                      remainingAudioPlays: counter.remainingAudioPlays,
                      maxAudioPlays: counter.maxAudioPlays,
                      lastAudioPlayedAt: counter.lastAudioPlayedAt,
                    }
                  : slot,
              ),
            }
          : current,
      )
    } catch (commitError) {
      if (isAudioPlayLimitExceededError(commitError) && targetSlotId) {
        setTicket((current) =>
          current && current.id === startTicketId
            ? {
                ...current,
                slotStates: current.slotStates?.map((slot) =>
                  slot.slotId === targetSlotId
                    ? {
                        ...slot,
                        audioPlayCount: effectiveMaxAudioPlays ?? slot.audioPlayCount,
                        remainingAudioPlays: 0,
                      }
                    : slot,
                ),
              }
            : current,
        )
      }
      throw commitError
    } finally {
      if (slotAudioAbortControllerRef.current === abortController) {
        slotAudioAbortControllerRef.current = null
      }
      if (slotPlaybackGenRef.current === startGen) {
        slotAudioInFlightRef.current = false
      }
    }
  }

  async function playItemPromptAudio(item: KioskQuestionItem): Promise<void> {
    const currentTicket = ticketRef.current
    if (!currentTicket) throw new Error('Không xác định được vé thi hiện tại.')
    if (itemAudioInFlightRef.current || slotAudioInFlightRef.current) return

    const startTicketId = currentTicket.id
    const startGen = itemPlaybackGenRef.current
    itemAudioInFlightRef.current = true
    itemAudioAbortControllerRef.current?.abort()
    const abortController = new AbortController()
    itemAudioAbortControllerRef.current = abortController
    let objectUrl: string | null = null

    try {
      const ownerQuestion = currentTicket.questions.find((q) =>
        q.items?.some((candidate) => candidate.id === item.id),
      ) ?? currentQuestion
      const ttsVoiceName = ownerQuestion?.englishStt ? 'en-US-JennyNeural' : 'vi-VN-HoaiMyNeural'
      const resolved = await resolveItemPromptAudio({
        ticketId: startTicketId,
        item,
        memoryCache: itemAudioBlobCacheRef.current,
        loadPreCachedBlob: async (id, key) => {
          const cached = await loadCachedMediaBlob(id, key).catch(() => null)
          if (cached?.size) return cached
          const media = (await apiClient.refreshMediaUrls(id)).mediaPreCache.find(m => m.objectKey === key)
          if (!media || abortController.signal.aborted) return null
          await ensurePrivateMediaCached(id, [media])
          return loadCachedMediaBlob(id, key)
        },
        synthesizeSpeech: (text, signal) => apiClient.synthesizeSpeech(text, signal, ttsVoiceName),
        signal: abortController.signal,
      })
      if (
        abortController.signal.aborted ||
        itemPlaybackGenRef.current !== startGen ||
        ticketRef.current?.id !== startTicketId
      ) {
        return
      }
      if (ownerQuestion?.questionId !== ticketRef.current?.questions[questionIndex]?.questionId) return
      await commitExamMediaPlay(item.promptTtsAudioKey ?? item.id)
      if (abortController.signal.aborted || itemPlaybackGenRef.current !== startGen || ticketRef.current?.id !== startTicketId) return
      objectUrl = URL.createObjectURL(resolved.blob)
      await playTrackedObjectUrl(objectUrl)
    } finally {
      if (objectUrl) {
        revokeTrackedObjectUrl(objectUrl)
      }
      if (itemAudioAbortControllerRef.current === abortController) {
        itemAudioAbortControllerRef.current = null
      }
      if (itemPlaybackGenRef.current === startGen) {
        itemAudioInFlightRef.current = false
      }
    }
  }

  const isWritingQuestion = (
    candidate: StudentWorkstationTicket['questions'][number] | null | undefined,
  ): candidate is StudentWorkstationTicket['questions'][number] =>
    Boolean(candidate && (candidate.gradingMode === 'TEXT_RUBRIC' || candidate.archetypeCode === 'TEXT_WRITING'))

  const handleWritingTextChange = useCallback(
    (nextText: string) => {
      const currentTicket = ticketRef.current
      const question = currentTicket?.questions[questionIndex]
      if (!currentTicket || !isWritingQuestion(question)) return
      const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
      window.kioskApi?.markWriting?.([currentTicket.id, question.questionId, activeQuestionItemId ?? '-'].join('|').toLowerCase(), nextText)
      latestWritingTextByKeyRef.current.set(draftKey, nextText)
    },
    [activeQuestionItemId, questionIndex],
  )

  const writingQuestion = ticket?.questions[questionIndex]
  const writingTimeKey = ticket && screen === 'exam' && waitingSince === null &&
    isWritingQuestion(writingQuestion) && !completedMainIds.includes(writingQuestion.questionId) &&
    !(activeQuestionItemId && submittedQuestionItemIds.includes(activeQuestionItemId))
    ? buildWritingDraftKey(ticket.id, writingQuestion.questionId, activeQuestionItemId)
    : undefined
  const openEssay = writingTimeKey && !sealedWriting.has(writingTimeKey) ? writingTimeKey : undefined
  useEffect(() => {
    writingTime.current.select(openEssay)
  }, [openEssay])

  async function saveWritingLocalDraft(writtenAnswerText: string, resolvingVersion?: number): Promise<void> {
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    if (!currentTicket || !question || !isWritingQuestion(question)) throw new Error('Không tìm thấy bài viết đang làm.')
    const key = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    // Transition handlers already own the final snapshot. A trailing idle timer
    // must never recreate a draft after its submission was acknowledged.
    if (submitInFlightRef.current || sectionTransitionInFlightRef.current ||
        examTerminatedRef.current || completedMainIdsRef.current.includes(question.questionId) ||
        (activeQuestionItemId && submittedQuestionItemIdsRef.current.includes(activeQuestionItemId))) return
    return localWrites.current.run(key, async () => {
      const text = writtenAnswerText.trimEnd()
      const elapsed = writingTime.current.seconds(key)
      const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
      const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
      if (resolvingVersion !== undefined &&
          (!local || local.sealedAt || local.draftVersion !== resolvingVersion)) throw new Error('VERSION_CONFLICT')
      if (local?.sealedAt || (local?.contentHash === digest.hex && resolvingVersion === undefined)) return
      const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
      const activeDraft = activeQuestionItemId
        ? question.items?.find((item) => item.id === activeQuestionItemId)?.savedWritingDraft
        : question.savedWritingDraft
      const serverVersion = Math.max(
        activeDraft?.draftVersion ?? 0,
        lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
      )
      if (text === '' && !local && !serverVersion && !activeDraft?.writtenAnswerText) return
      const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1
      await saveWritingDraft({
        ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
        writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
        contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
      })
    }).catch(error => {
      if (error instanceof Error && error.message === 'VERSION_CONFLICT') throw error
      void reportPending(currentTicket, { kind: 'STORAGE_ERROR', questionId: question.questionId,
        questionItemId: activeQuestionItemId }).catch(() => undefined)
      throw error
    })
  }

  function applyFinalizedWritingDraftToTicket(
    targetTicket: StudentWorkstationTicket,
    questionId: string,
    targetItemId: string | null,
    writtenAnswerText: string,
    draftVersion: number,
    savedAtIso: string,
    submissionId = '',
  ): StudentWorkstationTicket {
    return {
      ...targetTicket,
      questions: targetTicket.questions.map((candidate) => {
        if (candidate.questionId !== questionId) return candidate
        if (targetItemId) {
          return {
            ...candidate,
            items: candidate.items?.map((item) =>
              item.id === targetItemId
                ? {
                    ...item,
                    savedWritingDraft: {
                      submissionId: item.savedWritingDraft?.submissionId || submissionId,
                      questionId,
                      questionItemId: targetItemId,
                      writtenAnswerText,
                      draftVersion,
                      savedAt: savedAtIso,
                      isSubmitted: true,
                      isFinalized: true,
                    },
                  }
                : item,
            ),
          }
        }
        return {
          ...candidate,
          savedWritingDraft: {
            submissionId: candidate.savedWritingDraft?.submissionId || submissionId,
            questionId,
            questionItemId: null,
            writtenAnswerText,
            draftVersion,
            savedAt: savedAtIso,
            isSubmitted: true,
            isFinalized: true,
          },
        }
      }),
    }
  }

  function markTicketWritingDraftFinalized(
    currentTicketId: string,
    questionId: string,
    targetItemId: string | null,
    writtenAnswerText: string,
    draftVersion: number,
    savedAtIso: string,
    submissionId = '',
  ): void {
    if (ticketRef.current && ticketRef.current.id === currentTicketId) {
      ticketRef.current = applyFinalizedWritingDraftToTicket(
        ticketRef.current,
        questionId,
        targetItemId,
        writtenAnswerText,
        draftVersion,
        savedAtIso,
        submissionId,
      )
    }
    setTicket((current) =>
      current && current.id === currentTicketId
        ? applyFinalizedWritingDraftToTicket(
            current,
            questionId,
            targetItemId,
            writtenAnswerText,
            draftVersion,
            savedAtIso,
            submissionId,
          )
        : current,
    )
  }

  async function saveWritingAnswer(writtenAnswerText: string, finalize: boolean): Promise<boolean> {
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    if (!currentTicket || !question || !isWritingQuestion(question)) return false
    if (finalize && currentTicket.activeSectionId && !isStrictSlotTimersSection(currentTicket)) {
      try {
        await saveWritingLocalDraft(writtenAnswerText)
        const key = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
        await localWrites.current.run(key, async () => {
          const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
          if (!local || local.writtenAnswerText !== writtenAnswerText.trimEnd()) throw new Error('Draft changed')
          await saveWritingDraft({ ...local, sealedAt: new Date(serverNow()).toISOString() })
        })
        setSealedWriting(old => new Set(old).add(key))
        void drainSealedWriting(currentTicket).catch(() => setNotice('Đã lưu trên máy. Đang chờ đồng bộ.'))
        return true
      } catch (error) { setError(errorMessage(error)); return false }
    }
    if (finalize) {
      return await finalizeWritingTarget(
        currentTicket,
        question,
        activeQuestionItemId,
        writtenAnswerText,
        { advanceUiOnComplete: !currentTicket.activeSectionId || isStrictSlotTimersSection(currentTicket) },
      )
    }

    await saveWritingLocalDraft(writtenAnswerText)
    if (!isOnline || submitInFlightRef.current || sectionTransitionInFlightRef.current) return false
    const key = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    return remoteWrites.current.run(key, async () => {
      const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
      if (!local || ticketRef.current?.id !== currentTicket.id) return false
      if (lastSyncedWritingHashByKeyRef.current.get(key) !== local.contentHash ||
          lastSyncedWritingVersionByKeyRef.current.get(key) !== local.draftVersion) {
        const saved = await apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
          questionItemId: activeQuestionItemId, writtenAnswerText: local.writtenAnswerText,
          draftVersion: local.draftVersion, timeSpentSeconds: local.timeSpentSeconds, contentHash: local.contentHash,
        })
        lastSyncedWritingHashByKeyRef.current.set(key, local.contentHash)
        lastSyncedWritingVersionByKeyRef.current.set(key, saved.draftVersion)
      }
      return local.writtenAnswerText === writtenAnswerText.trimEnd()
    }).catch(error => {
      if (error instanceof ApiProblemError && /DRAFT_CONTENT_CONFLICT|STALE_DRAFT_VERSION/.test(JSON.stringify(error.problem))) {
        void reportPending(currentTicket, { kind: 'VERSION_CONFLICT', questionId: question.questionId,
          questionItemId: activeQuestionItemId }).catch(() => undefined)
      }
      throw error
    })
  }

  async function drainSealedWriting(source: StudentWorkstationTicket) {
    if (!navigator.onLine || (deferredSections.current.size && !syncReport.current?.postShift)) return
    await finalWrites.current.run(source.id, async () => {
      for (const draft of await loadTicketWritingDrafts(source.id)) {
        if (!draft.sealedAt || !draft.writtenAnswerText.trim() || ticketRef.current?.id !== source.id) continue
        const q = source.questions.find(q => q.questionId === draft.questionId)
        if (q) await finalizeWritingTarget(source, q, draft.questionItemId, draft.writtenAnswerText, { background: true })
      }
    })
  }

  async function finalizeWritingTarget(
    currentTicket: StudentWorkstationTicket,
    question: StudentWorkstationTicket['questions'][number],
    targetItemId: string | null,
    writtenAnswerText: string,
    options: { advanceUiOnComplete?: boolean; background?: boolean } = {},
  ): Promise<boolean> {
    if (!isWritingQuestion(question)) return false
    const text = writtenAnswerText.trimEnd()
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, targetItemId)
    const elapsed = writingTime.current.seconds(draftKey)
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    latestWritingTextByKeyRef.current.set(draftKey, text)
    const activeDraft = targetItemId
      ? question.items?.find((item) => item.id === targetItemId)?.savedWritingDraft
      : question.savedWritingDraft

    const sendDraft = (draftVersion: number) =>
      apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
        questionItemId: targetItemId, writtenAnswerText: text, draftVersion,
        timeSpentSeconds: elapsed, contentHash: digest.hex,
      })

    if (!options.background) {
      setFinalizingWriting(true)
      setBusy(true)
    }
    try {
      await localWrites.current.drain()
      await remoteWrites.current.drain()
      const local = await loadWritingDraft(currentTicket.id, question.questionId, targetItemId)
      recoverWriting(currentTicket, question.questionId, targetItemId, local, activeDraft)
      const { draftVersion, reuseLocal, sendDirect } = writingDelivery(currentTicket, question, serverNow(),
        local, activeDraft, text, digest.hex, lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0)
      if (syncReport.current?.postShift && (!local?.seal || local.contentHash !== digest.hex)) return false
      if (!syncReport.current?.postShift && !reuseLocal && !sendDirect) {
        await saveWritingDraft({
          ticketId: currentTicket.id, questionId: question.questionId, questionItemId: targetItemId,
          writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
          contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
        })
      }
      if (!isOnline) {
        setNotice('Bài viết đã được giữ an toàn trên máy và sẽ tự gửi khi kết nối ổn định.')
        return false
      }
      const decision = deliveryDecision(syncReport.current, currentTicket.id, question.questionId, targetItemId, 0, digest.hex)
      if (decision && !['LATE_ALLOWED', 'RESOLVED'].includes(decision.status)) return false
      const sealedDraft = await loadWritingDraft(currentTicket.id, question.questionId, targetItemId)
      const seal = sealedDraft?.contentHash === digest.hex ? sealedDraft.seal : undefined
      if (syncReport.current?.postShift && (!seal || !decision?.postShiftVerified || decision.status !== 'LATE_ALLOWED')) return false
      const savedOnServer = (activeDraft?.writtenAnswerText === text && activeDraft.draftVersion === draftVersion) ||
        (lastSyncedWritingHashByKeyRef.current.get(draftKey) === digest.hex &&
         lastSyncedWritingVersionByKeyRef.current.get(draftKey) === draftVersion)
      if (!sendDirect && decision?.status !== 'LATE_ALLOWED' && !savedOnServer) {
        const saved = await sendDraft(draftVersion)
        if (saved.draftVersion !== draftVersion || saved.ticketId !== currentTicket.id ||
            saved.questionId !== question.questionId || (saved.questionItemId ?? null) !== targetItemId) {
          throw new Error('VERSION_CONFLICT')
        }
        lastSyncedWritingHashByKeyRef.current.set(draftKey, digest.hex)
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, saved.draftVersion)
      }
      const submitRes = await apiClient.submitQuestionAnswer(currentTicket.id, question.questionId, {
        followUpIndex: 0, parentSubmissionId: null, questionItemId: targetItemId,
        audioObjectKey: null, audioHashSha256: null, initialVoiceTranscript: null,
        transcriptWhisper: '', timestampsWhisper: null, timeSpentSeconds: elapsed,
        isManuallyEdited: false, writtenAnswerText: text, draftVersion, seal,
      })
      if (ticketRef.current?.id !== currentTicket.id) return false
      if (submitRes.ticketId !== currentTicket.id || submitRes.questionId !== question.questionId ||
          (submitRes.questionItemId ?? null) !== targetItemId || submitRes.followUpIndex !== 0) {
        throw new Error('VERSION_CONFLICT · Chưa xác nhận được bài viết. Vui lòng báo Giám thị.')
      }
      await recordAnswerReceipt(currentTicket.id, draftKey, digest.hex, submitRes.submissionId, text)
      await deleteWritingDraft(currentTicket.id, question.questionId, targetItemId, digest.hex)
      lastSyncedWritingHashByKeyRef.current.delete(draftKey)
      lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
      latestWritingTextByKeyRef.current.delete(draftKey)

      const finalizedAtIso = new Date(serverNow()).toISOString()
      markTicketWritingDraftFinalized(
        currentTicket.id,
        question.questionId,
        targetItemId,
        text,
        draftVersion,
        finalizedAtIso,
        submitRes.submissionId,
      )

      const updatedSubmittedItemIds =
        targetItemId && !submittedQuestionItemIdsRef.current.includes(targetItemId)
          ? [...submittedQuestionItemIdsRef.current, targetItemId]
          : submittedQuestionItemIdsRef.current
      if (updatedSubmittedItemIds !== submittedQuestionItemIdsRef.current) {
        submittedQuestionItemIdsRef.current = updatedSubmittedItemIds
        setSubmittedQuestionItemIds(updatedSubmittedItemIds)
      }
      if (targetItemId) {
        setSubmittedItemAnswers((current) => ({ ...current, [targetItemId]: text }))
      }
      const nextUnsubmittedItem = question.items?.length
        ? [...question.items]
            .sort((left, right) => left.orderIndex - right.orderIndex)
            .find(
              (item) =>
                item.id !== targetItemId &&
                !updatedSubmittedItemIds.includes(item.id) &&
                !isWritingDraftFinalized(item.savedWritingDraft),
            )
        : undefined
      if (nextUnsubmittedItem) {
        if (options.advanceUiOnComplete) {
          setActiveQuestionItemId(nextUnsubmittedItem.id)
          setNotice(`Đã lưu bài viết. Tiếp tục câu ${nextUnsubmittedItem.orderIndex}.`)
        }
        return true
      }

      const completed = completedMainIdsRef.current.includes(question.questionId)
        ? completedMainIdsRef.current
        : [...completedMainIdsRef.current, question.questionId]
      completedMainIdsRef.current = completed
      setCompletedMainIds(completed)
      if (options.advanceUiOnComplete) {
        const activeSectionHasStrictSlotTimers = isStrictSlotTimersSection(currentTicket)
        const next = currentTicket.questions.findIndex(
          (candidate) =>
            !completed.includes(candidate.questionId) &&
            (!currentTicket.activeSectionId || candidate.sectionId === currentTicket.activeSectionId) &&
            (!activeSectionHasStrictSlotTimers || !currentTicket.activeSlotId || candidate.structureSlotId === currentTicket.activeSlotId),
        )
        if (next >= 0) {
          setQuestionIndex(next)
          setActiveQuestionItemId(
            resolveFirstUnsubmittedQuestionItemId(currentTicket.questions[next], updatedSubmittedItemIds),
          )
        } else {
          setNotice(
            activeSectionHasStrictSlotTimers && currentTicket.activeSlotId
              ? 'Đã hoàn thành các câu hỏi trong Slot hiện tại. Nhấn "Hoàn thành Slot" để tiếp tục.'
              : currentTicket.activeSectionId
                ? 'Đã hoàn thành các câu hỏi trong Phần hiện tại. Bạn có thể hoàn thành Phần để tiếp tục.'
                : 'Đã hoàn thành toàn bộ câu hỏi. Bạn có thể nộp bài.',
          )
        }
      }
      return true
    } catch (writingError) {
      if (isSubmissionAlreadyExistsError(writingError)) {
        const latest = await apiClient.getCurrentTicket()
        const latestQ = latest.id === currentTicket.id && latest.questions.find(q => q.questionId === question.questionId)
        const finalizedDraftFromServer = latestQ && (targetItemId
          ? latestQ.items?.find(item => item.id === targetItemId)?.savedWritingDraft : latestQ.savedWritingDraft)
        if (finalizedDraftFromServer && isWritingDraftFinalized(finalizedDraftFromServer) &&
            finalizedDraftFromServer.writtenAnswerText === text) {
          await recordAnswerReceipt(currentTicket.id, draftKey, digest.hex, finalizedDraftFromServer.submissionId, text)
          await deleteWritingDraft(currentTicket.id, question.questionId, targetItemId, digest.hex)
          lastSyncedWritingHashByKeyRef.current.delete(draftKey)
          lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
          latestWritingTextByKeyRef.current.delete(draftKey)
          const resolvedText = finalizedDraftFromServer?.writtenAnswerText ?? text
          const resolvedVersion = Math.max(
            finalizedDraftFromServer?.draftVersion ?? 0,
            activeDraft?.draftVersion ?? 0,
            lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
          )
          markTicketWritingDraftFinalized(
            currentTicket.id,
            question.questionId,
            targetItemId,
            resolvedText,
            resolvedVersion,
            finalizedDraftFromServer?.savedAt ?? new Date(serverNow()).toISOString(),
            finalizedDraftFromServer?.submissionId ?? '',
          )
          const recoveredSubmittedItemIds =
            targetItemId && !submittedQuestionItemIdsRef.current.includes(targetItemId)
              ? [...submittedQuestionItemIdsRef.current, targetItemId]
              : submittedQuestionItemIdsRef.current
          submittedQuestionItemIdsRef.current = recoveredSubmittedItemIds
          setSubmittedQuestionItemIds(recoveredSubmittedItemIds)
          if (targetItemId) {
            setSubmittedItemAnswers((current) => ({ ...current, [targetItemId]: resolvedText }))
          }
          const nextUnsubmittedItem = question.items?.length
            ? [...question.items]
                .sort((left, right) => left.orderIndex - right.orderIndex)
                .find(
                  (item) =>
                    item.id !== targetItemId &&
                    !recoveredSubmittedItemIds.includes(item.id) &&
                    !isWritingDraftFinalized(item.savedWritingDraft),
                )
            : undefined
          if (nextUnsubmittedItem) {
            if (options.advanceUiOnComplete) {
              setActiveQuestionItemId(nextUnsubmittedItem.id)
              setNotice(`Bài viết đã được máy chủ tiếp nhận. Tiếp tục câu ${nextUnsubmittedItem.orderIndex}.`)
            }
            return true
          }
          const completed = completedMainIdsRef.current.includes(question.questionId)
            ? completedMainIdsRef.current
            : [...completedMainIdsRef.current, question.questionId]
          completedMainIdsRef.current = completed
          setCompletedMainIds(completed)
          if (options.advanceUiOnComplete) {
            setNotice('Bài viết đã được máy chủ tiếp nhận và khóa chỉnh sửa.')
          }
          return true
        }
      }
      if (writingError instanceof Error && /VERSION_CONFLICT/.test(writingError.message)) {
        void reportPending(currentTicket, { kind: 'VERSION_CONFLICT', questionId: question.questionId,
          questionItemId: targetItemId, captureId: digest.hex }).catch(() => undefined)
      } else if (isSectionLockedError(writingError) || isSlotLockedError(writingError)) {
        const pending = await loadWritingDraft(currentTicket.id, question.questionId, targetItemId)
        if (pending?.sealedAt && pending.contentHash === digest.hex &&
            !deliveryDecision(syncReport.current, currentTicket.id, question.questionId, targetItemId, 0, digest.hex)) {
          const kind = writingIssue(pending.sealedAt, serverNow(), shiftEnd(currentTicket), false, true)
          if (kind) void reportPending(currentTicket, { kind, questionId: question.questionId,
            questionItemId: targetItemId, captureId: digest.hex, detectedAt: pending.sealedAt }).catch(() => undefined)
        }
      }
      await reportUploadFailure(currentTicket, question.questionId, targetItemId, 0, digest.hex, writingError)
      setError(errorMessage(writingError))
      throw writingError
    } finally {
      if (!options.background) setFinalizingWriting(false)
      if (!options.background && !sectionTransitionInFlightRef.current && !submitInFlightRef.current) {
        setBusy(false)
      }
    }
  }

  function recoverWriting(source: StudentWorkstationTicket, questionId: string, itemId: string | null,
    ...snapshots: Parameters<typeof resolveWritingSnapshot>) {
    try {
      return resolveWritingSnapshot(...snapshots)
    } catch (error) {
      void reportPending(source, { kind: 'VERSION_CONFLICT', questionId, questionItemId: itemId }).catch(() => undefined)
      throw error
    }
  }

  async function flushActiveWritingDraftBeforeTransition(
    currentTicket: StudentWorkstationTicket,
    ignoreLockErrors = false,
    scope: 'section' | 'ticket' = 'section',
    replaySectionId?: string,
  ): Promise<void> {
    await localWrites.current.drain()
    await remoteWrites.current.drain()
    await finalWrites.current.drain()
    const localDrafts = await loadTicketWritingDrafts(currentTicket.id)
    const localDraftByKey = new Map(
      localDrafts.map((draft) => [
        buildWritingDraftKey(currentTicket.id, draft.questionId, draft.questionItemId ?? null),
        draft,
      ]),
    )
    const latestTicket = ticketRef.current?.id === currentTicket.id ? ticketRef.current : currentTicket
    const scopedQuestions =
      scope === 'ticket' || !hasSectionRuntime(latestTicket) || !latestTicket.activeSectionId
        ? latestTicket.questions
        : latestTicket.questions.filter((q) => q.sectionId === (replaySectionId ?? latestTicket.activeSectionId))

    for (const q of scopedQuestions) {
      if (!isWritingQuestion(q)) continue
      const targets = q.items?.length
        ? q.items.map((item) => ({
            itemId: item.id as string | null,
            targetDraft: item.savedWritingDraft ?? null,
          }))
        : [{ itemId: null as string | null, targetDraft: q.savedWritingDraft ?? null }]

      for (const { itemId, targetDraft } of targets) {
        const draftKey = buildWritingDraftKey(latestTicket.id, q.questionId, itemId)
        const alreadyFinalized =
          completedMainIdsRef.current.includes(q.questionId) ||
          Boolean(itemId && submittedQuestionItemIdsRef.current.includes(itemId)) ||
          isWritingDraftFinalized(targetDraft)

        if (alreadyFinalized) {
          const local = localDraftByKey.get(draftKey)
          if (local && (!targetDraft || ((local.sealedAt || local.draftVersion >= targetDraft.draftVersion) &&
              local.writtenAnswerText !== targetDraft.writtenAnswerText))) {
            throw new Error('VERSION_CONFLICT · Bài viết trên máy khác bản đã nộp. Vui lòng báo Giám thị.')
          }
          if (local || latestWritingTextByKeyRef.current.has(draftKey)) {
            if (!targetDraft || !isWritingDraftFinalized(targetDraft) || !targetDraft.submissionId) {
              throw new Error('VERSION_CONFLICT · Chưa xác nhận được bài viết. Vui lòng báo Giám thị.')
            }
            const submitted = targetDraft.writtenAnswerText.trimEnd()
            const digest = await sha256HexAndBase64(new Blob([submitted]))
            await recordAnswerReceipt(latestTicket.id, draftKey, digest.hex, targetDraft.submissionId, submitted)
            // The local draft can be older than the submitted server revision. Only remove that snapshot.
            const localHash = local ? (await sha256HexAndBase64(new Blob([local.writtenAnswerText.trimEnd()]))).hex : digest.hex
            await deleteWritingDraft(latestTicket.id, q.questionId, itemId, localHash)
            lastSyncedWritingHashByKeyRef.current.delete(draftKey)
            lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
            latestWritingTextByKeyRef.current.delete(draftKey)
          }
          continue
        }

        const restored = recoverWriting(latestTicket, q.questionId, itemId, localDraftByKey.get(draftKey), targetDraft)
        const pendingText =
          latestWritingTextByKeyRef.current.get(draftKey) ??
          restored ??
          ''
        if (!pendingText.trim()) {
          const local = localDraftByKey.get(draftKey)
          if (local || targetDraft?.writtenAnswerText) {
            const digest = await sha256HexAndBase64(new Blob(['']))
            const syncOnly = latestTicket.resumeState === 'SEALED_SYNC' || latestTicket.resumeState === 'SYNC_ONLY'
            if (syncOnly && !local) continue
            if (syncOnly && (local?.contentHash !== digest.hex || !local.seal)) {
              throw new Error('Không xác nhận được bản trống trước hạn. Vui lòng báo Giám thị.')
            }
            const version = syncOnly && local ? local.draftVersion : Math.max(local?.draftVersion ?? 0, targetDraft?.draftVersion ?? 0,
              lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0) + 1
            const empty = { seal: local?.contentHash === digest.hex ? local.seal : undefined, questionItemId: itemId, writtenAnswerText: '', draftVersion: version,
              timeSpentSeconds: writingTime.current.seconds(draftKey), contentHash: digest.hex }
            if (!syncOnly) await saveWritingDraft({ ...empty, sealedAt: local?.sealedAt, ticketId: latestTicket.id, questionId: q.questionId,
              updatedAt: new Date(serverNow()).toISOString() })
            const ack = await apiClient.saveWritingDraft(latestTicket.id, q.questionId, empty)
            if (ack.ticketId !== latestTicket.id || ack.questionId !== q.questionId ||
                (ack.questionItemId ?? null) !== itemId || ack.draftVersion !== version || ack.wordCount !== 0 ||
                !ack.submissionId) throw new Error('VERSION_CONFLICT')
            // This acknowledges clearing a draft, not a final answer. Do not freeze an empty take.
            await deleteWritingDraft(latestTicket.id, q.questionId, itemId, digest.hex)
          }
          continue
        }

        try {
          if (!await finalizeWritingTarget(latestTicket, q, itemId, pendingText, { background: !!replaySectionId })) {
            throw new Error('Bài viết còn trên máy. Hãy kết nối lại trước khi hoàn thành phần.')
          }
        } catch (writingError) {
          if (ignoreLockErrors && (isSectionLockedError(writingError) || isSlotLockedError(writingError))) {
            setError('')
            throw writingError
          }
          throw writingError
        }
      }
    }
  }

  async function sealActiveVoiceDraftForSlotTimeout(
    currentTicket: StudentWorkstationTicket,
  ): Promise<void> {
    const question = currentTicket.questions[questionIndex]
    if (
      !question ||
      question.gradingMode === 'TEXT_RUBRIC' ||
      question.archetypeCode === 'TEXT_WRITING'
    ) return

    let audio = pendingTranscriptAudioRef.current
    const stoppingCapture = !audio && recordingRef.current
    const expiredCapture = stoppingCapture && !isTimedRoleplay(question) && serverNow() >=
      (recordingDeadline(currentTicket, question.sectionId, question.structureSlotId) ?? Infinity)
    const captureId = recordingSessionRef.current?.captureId
    if (stoppingCapture) {
      audio = await stopQuestionRecording()
      if (expiredCapture && captureId) await markCaptureDisposition(captureId, 'INVALID')
        .catch(() => setRecordingEvidenceNotice(RECORDING_EVIDENCE_FAILURE_MESSAGE))
    }
    if (!audio || (!expiredCapture && audio.size === 0)) return

    const followUpIndex = activeFollowUp?.followUpIndex ?? 0
    const parentSubmissionId = activeFollowUp?.parentSubmissionId ?? null
    const followUpPrompt = activeFollowUp?.prompt ?? null
    const elapsed = questionStartedAt
      ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000))
      : 1
    const digest = await sha256HexAndBase64(audio)
    const draftKey = buildTurnDraftKey(
      currentTicket.id,
      question.questionId,
      followUpIndex,
      activeQuestionItemId,
    )
    let existingDraft = (await loadTicketTurnDrafts(currentTicket.id)).find(d => d.metadata.draftKey === draftKey)
    // A capture still in progress at expiry is evidence only. Keep any earlier completed take intact.
    if (existingDraft && (expiredCapture || existingDraft.metadata.queued)) {
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      return
    }
    const nowIso = new Date(serverNow()).toISOString()
    // Never attach the previous choice, transcript or upload lease to a new capture.
    const policy = recordingPolicy(question, activeQuestionItemId, followUpIndex, false, takes[draftKey])
    if (stoppingCapture) existingDraft = undefined
    const expectedRecordingCount = existingDraft?.metadata.expectedRecordingCount ??
      (policy.nextLocalCount ? 0 : policy.serverCount)
    const preservedReviewCount = existingDraft?.metadata.reviewCount ?? policy.nextLocalCount ?? (expiredCapture ? 1 : undefined)
    const preservedSelectedTakeNumber = existingDraft?.metadata.selectedTakeNumber
    if (!existingDraft) {
      await saveTurnDraft({
        metadata: {
          draftKey,
          ticketId: currentTicket.id,
          shiftId: currentTicket.shiftId,
          studentId: currentTicket.studentId,
          questionId: question.questionId,
          questionItemId: activeQuestionItemId,
          sectionId: question.sectionId ?? null,
          structureSlotId: question.structureSlotId ?? null,
          followUpIndex,
          parentSubmissionId,
          followUpPrompt,
          initialVoiceTranscript: initialTranscriptRef.current || null,
          transcriptWhisper: transcriptDraftRef.current || '',
          timestampsWhisper: pendingTimestampsRef.current,
          timeSpentSeconds: elapsed,
          isManuallyEdited: false,
          objectKey: null,
          expectedRecordingCount,
          reviewCount: preservedReviewCount,
          deviceId: apiClient.getDeviceId() ?? undefined,
          selectedTakeNumber: preservedSelectedTakeNumber,
          sha256: digest.hex,
          sha256Base64: digest.base64,
          uploadAuthorization: null,
          recordingLeaseToken: null,
          stage: 'RECORDED',
          queued: isTimedRoleplay(question),
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        audio,
      }, !expiredCapture, serverNow)
    }
    // Leave an unfinished first take without a selectable backup. Expiry will record NO_VALID_RECORDING.
    if (expiredCapture || preservedReviewCount || isTimedRoleplay(question)) {
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      return
    }
    const uploadAuthorization = existingDraft?.metadata.uploadAuthorization ??
      await apiClient.createQuestionAudioUploadAuthorization(
        currentTicket.id,
        question.questionId,
        followUpIndex,
        digest.base64,
        activeQuestionItemId,
        expectedRecordingCount,
      )
    await saveTurnDraft({
      metadata: {
        draftKey,
        ticketId: currentTicket.id,
        shiftId: currentTicket.shiftId,
        studentId: currentTicket.studentId,
        questionId: question.questionId,
        questionItemId: activeQuestionItemId,
        sectionId: question.sectionId ?? null,
        structureSlotId: question.structureSlotId ?? null,
        followUpIndex,
        parentSubmissionId,
        followUpPrompt,
        initialVoiceTranscript: initialTranscriptRef.current || existingDraft?.metadata.initialVoiceTranscript || null,
        transcriptWhisper: transcriptDraftRef.current || existingDraft?.metadata.transcriptWhisper || '',
        timestampsWhisper: pendingTimestampsRef.current ?? existingDraft?.metadata.timestampsWhisper ?? null,
        timeSpentSeconds: elapsed,
        isManuallyEdited: false,
        objectKey: existingDraft?.metadata.objectKey ?? uploadAuthorization.objectKey,
        sha256: digest.hex,
        sha256Base64: digest.base64,
        uploadAuthorization,
        expectedRecordingCount,
        reviewCount: preservedReviewCount,
        deviceId: apiClient.getDeviceId() ?? undefined,
        selectedTakeNumber: preservedSelectedTakeNumber,
        recordingLeaseToken: existingDraft?.metadata.recordingLeaseToken ?? uploadAuthorization.recordingLeaseToken ?? null,
        stage: existingDraft?.metadata.stage ?? 'UPLOAD_AUTHORIZED',
        createdAt: existingDraft?.metadata.createdAt ?? nowIso,
        updatedAt: nowIso,
      },
      audio,
    }, false)
    try {
      const savedDrafts = await loadTicketTurnDrafts(currentTicket.id)
      setPendingTurnDraftsCount(savedDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
    } catch {
      setPendingTurnDraftsCount((current) => Math.max(current, 1))
    }
    pendingTranscriptAudioRef.current = null
    pendingTimestampsRef.current = null
    setTranscriptReviewPending(false)
    setTranscriptBufferRemaining(0)
  }

  async function finalizeClosingCapture(source: StudentWorkstationTicket) {
    const question = source.questions[questionIndex]
    if (question && (serverNow() >= (recordingDeadline(source, question.sectionId, question.structureSlotId) ?? Infinity) ||
        recordingPolicy(question, activeQuestionItemId, activeFollowUp?.followUpIndex ?? 0, false, takes[activeTakeKey]).nextLocalCount)) {
      await sealActiveVoiceDraftForSlotTimeout(source)
      return true
    }
    return Boolean(await completeQuestion(true))
  }

  async function completeActiveSlot(
    reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT',
    confirmUnanswered: boolean,
  ): Promise<void> {
    const currentTicket = ticketRef.current
    if (!currentTicket || submitInFlightRef.current || !isStrictSlotTimersSection(currentTicket)) return
    if (reason === 'MANUAL_NEXT' && conversation.pending) return
    const activeSlot = currentTicket.activeSlotId ? { slotId: currentTicket.activeSlotId } :
      currentTicket.slotStates?.find(slot => slot.status === 'IN_PROGRESS')
    if (!activeSlot || sectionTransitionInFlightRef.current) return
    recordingEpochRef.current += 1
    followUpAbortControllerRef.current?.abort()
    followUpAbortControllerRef.current = null
    followUpScopeRef.current = null
    setGeneratingFollowUp(false)
    sectionTransitionInFlightRef.current = true
    setBusy(true)
    let completeSectionAfterSlot = false
    try {
      setNotice(reason === 'SLOT_TIMEOUT'
        ? 'Bài hiện tại đã hết giờ. Hệ thống đang chuyển sang Bài tiếp theo.'
        : 'Đang lưu câu trả lời và chuyển sang Bài tiếp theo.')
      await flushActiveWritingDraftBeforeTransition(currentTicket, true)
      if (reason === 'SLOT_TIMEOUT') {
        const inFlightTurn = completeQuestionPromiseRef.current
        if (inFlightTurn) {
          let inFlightTimeoutId: number | undefined
          try {
            await Promise.race([
              inFlightTurn.catch(() => undefined),
              new Promise<void>((resolve) => {
                inFlightTimeoutId = window.setTimeout(resolve, 4_000)
              }),
            ])
          } finally {
            if (inFlightTimeoutId !== undefined) window.clearTimeout(inFlightTimeoutId)
          }
        } else {
          await sealActiveVoiceDraftForSlotTimeout(currentTicket)
          // Flush sealed drafts before locking the slot to prevent 409 SLOT_LOCKED races,
          // capped at 4s inside the 5s server grace window so slow networks never stall slot navigation.
          const flushPromise = flushPendingTurnDrafts(currentTicket, false).catch(() => undefined)
          let flushTimeoutId: number | undefined
          try {
            await Promise.race([
              flushPromise,
              new Promise<void>((resolve) => {
                flushTimeoutId = window.setTimeout(resolve, 4_000)
              }),
            ])
          } finally {
            if (flushTimeoutId !== undefined) window.clearTimeout(flushTimeoutId)
          }
        }
      } else if (recordingRef.current || pendingTranscriptAudioRef.current) {
        const savedAnswer = await finalizeClosingCapture(currentTicket)
        if (!savedAnswer) {
          if (
            examTerminatedRef.current ||
            byodConflictRef.current ||
            sessionRevokedRef.current ||
            screenRef.current === 'blocked' ||
            screenRef.current === 'submitted'
          ) {
            return
          }
          throw new Error('Chưa thể lưu câu trả lời hiện tại. Hãy thử lại hoặc báo Giám thị.')
        }
      }
      if (reason === 'SLOT_TIMEOUT') {
        const promoted = await queueExpiredTakes(currentTicket.id, m => m.structureSlotId === activeSlot.slotId
          ? recordingDeadline(currentTicket, m.sectionId, m.structureSlotId) : undefined)
        if (!completeQuestionPromiseRef.current) {
          await sealExpiredRoleplays(currentTicket, { slotId: activeSlot.slotId })
        }
        if (promoted) await flushPendingTurnDrafts(currentTicket, false)
        else if (!completeQuestionPromiseRef.current && navigator.onLine) {
          await flushRoleplayDecisions(apiClient, currentTicket)
        }
      }
      await archiveUnconfirmedTakes(currentTicket.id, m => m.structureSlotId === activeSlot.slotId, reason === 'SLOT_TIMEOUT' ? serverNow() : undefined)
      if (reason !== 'SLOT_TIMEOUT' && activeTake?.reviewing) await flushPendingTurnDrafts(currentTicket, false)
      const response = await apiClient.completeSlot(currentTicket.id, activeSlot.slotId, { reason, confirmUnanswered })
      applyServerTime(response.serverUtcNow)
      const updatedTicket = mergeSectionRuntime(currentTicket, {
        activeSlotId: response.activeSlotId,
        activeSectionId: response.activeSectionId,
        activeSlotDeadlineUtc: response.nextSlot?.deadlineUtc ?? null,
        activeSlotRemainingSeconds: response.nextSlot?.remainingSeconds ?? null,
        slotStates: response.slotStates,
        sectionStates: response.sectionStates,
      })
      ticketRef.current = updatedTicket
      setTicket(updatedTicket)
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      initialTranscriptRef.current = ''
      transcriptDraftRef.current = ''
      lastValidTranscriptRef.current = ''
      setInitialTranscript('')
      setTranscriptDraft('')
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      setActiveQuestionItemId(null)
      setActiveFollowUp(null)
      if (reason === 'SLOT_TIMEOUT') {
        completeQuestionPromiseRef.current = null
        setTranscribing(false)
      }
      if (response.activeSlotId) {
        setQuestionIndex(firstQuestionIndexForActiveScope(updatedTicket, completedMainIdsRef.current))
        setNotice('Đã chuyển sang Bài tiếp theo.')
      }
      completeSectionAfterSlot = response.allSlotsInSectionFinished
    } catch (slotError) {
      const detail = errorMessage(slotError)
      const mayHaveReachedServer = /failed to fetch|network|timeout|timed out|offline|unavailable|mất kết nối/i.test(detail)
      if (isSlotLockedError(slotError) || isSectionLockedError(slotError) || mayHaveReachedServer) {
        setNotice('Đang kiểm tra lại tiến độ với máy chủ. Câu trả lời trên máy vẫn được giữ an toàn.')
        try {
          await syncTicketStateFromServer(currentTicket)
          const syncedTicket = ticketRef.current
          if (syncedTicket?.activeSlotId && syncedTicket.activeSlotId !== activeSlot.slotId) {
            setNotice('Đã khôi phục tiến độ và chuyển sang Bài tiếp theo.')
          } else if (mayHaveReachedServer) {
            setError('Chưa thể chuyển sang Bài tiếp theo. Câu trả lời vẫn được giữ trên máy; hệ thống sẽ thử lại khi kết nối ổn định.')
          }
        } catch {
          setError('Chưa thể kết nối với máy chủ để chuyển Bài. Câu trả lời vẫn được giữ trên máy; vui lòng giữ nguyên màn hình.')
        }
      } else {
        setError(toStudentMessage(detail) || 'Chưa thể chuyển sang Bài tiếp theo. Hãy thử lại hoặc báo Giám thị.')
      }
    } finally {
      sectionTransitionInFlightRef.current = false
      setBusy(false)
    }
    if (completeSectionAfterSlot) await completeActiveSection('MANUAL_NEXT', true)
  }

  async function sealSectionWriting(source: StudentWorkstationTicket) {
    await localWrites.current.drain()
    for (const question of source.questions) {
      if (question.sectionId !== source.activeSectionId || !isWritingQuestion(question) ||
          completedMainIdsRef.current.includes(question.questionId)) continue
      for (const itemId of question.items?.length ? question.items.map(i => i.id) : [null]) {
        if (itemId && submittedQuestionItemIdsRef.current.includes(itemId)) continue
        const key = buildWritingDraftKey(source.id, question.questionId, itemId)
        const draft = await loadWritingDraft(source.id, question.questionId, itemId)
        const server = itemId ? question.items?.find(i => i.id === itemId)?.savedWritingDraft : question.savedWritingDraft
        const restored = recoverWriting(source, question.questionId, itemId, draft, server)
        if (draft?.sealedAt) continue
        const text = (latestWritingTextByKeyRef.current.get(key) ?? restored)?.trimEnd()
        if (text === undefined || (!text && !draft && !server?.writtenAnswerText)) continue
        const hash = await sha256HexAndBase64(new Blob([text]))
        const now = new Date(serverNow()).toISOString()
        const { draftVersion, reuseLocal } = writingDelivery(source, question, Date.parse(now), draft, server,
          text, hash.hex, lastSyncedWritingVersionByKeyRef.current.get(key) ?? 0, latestWritingTextByKeyRef.current.has(key))
        if (reuseLocal && draft) {
          await saveWritingDraft({ ...draft, sealedAt: now })
          continue
        }
        await saveWritingDraft({ ticketId: source.id, questionId: question.questionId, questionItemId: itemId,
          writtenAnswerText: text, draftVersion, contentHash: hash.hex,
          timeSpentSeconds: writingTime.current.seconds(key), updatedAt: now, sealedAt: now })
      }
    }
  }

  async function completeActiveSection(
    reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT',
    confirmUnanswered: boolean,
  ): Promise<void> {
    const currentTicket = ticketRef.current
    if (
      !currentTicket ||
      !hasSectionRuntime(currentTicket) ||
      sectionTransitionInFlightRef.current ||
      submitInFlightRef.current ||
      examTerminatedRef.current
    ) {
      return
    }
    const activeSection = getActiveSectionState(currentTicket)
    if (!activeSection || activeSection.status !== 'IN_PROGRESS') return
    if (reason === 'MANUAL_NEXT' && conversation.pending) return
    const confirmedAt = serverNow()
    let canDefer = false
    recordingEpochRef.current += 1

    followUpAbortControllerRef.current?.abort()
    followUpAbortControllerRef.current = null
    followUpScopeRef.current = null
    setGeneratingFollowUp(false)
    sectionTransitionInFlightRef.current = true
    setBusy(true)
    if (waitingSince === null) setError('')
    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      if (recordingRef.current || pendingTranscriptAudioRef.current) {
        const savedAnswer = await finalizeClosingCapture(currentTicket)
        if (!savedAnswer) {
          if (
            examTerminatedRef.current ||
            byodConflictRef.current ||
            sessionRevokedRef.current ||
            screenRef.current === 'blocked' ||
            screenRef.current === 'submitted'
          ) {
            return
          }
          throw new Error('Chưa thể lưu câu trả lời hiện tại. Hãy thử lại hoặc báo Giám thị.')
        }
      }
      const finalConfirmed = reason === 'MANUAL_NEXT' &&
        currentTicket.sections?.length && activeSection.sectionOrderIndex ===
          Math.max(...currentTicket.sections.map(section => section.orderIndex))
      if (reason === 'SECTION_TIMEOUT') {
        await queueExpiredTakes(currentTicket.id, m => m.sectionId === activeSection.sectionId
          ? recordingDeadline(currentTicket, m.sectionId, m.structureSlotId) : undefined)
      }
      await archiveUnconfirmedTakes(currentTicket.id, m => m.sectionId === activeSection.sectionId, reason === 'SECTION_TIMEOUT' ? serverNow() : undefined)
      if (reason === 'SECTION_TIMEOUT') {
        await sealExpiredRoleplays(currentTicket, { sectionId: activeSection.sectionId })
      }
      if (reason === 'SECTION_TIMEOUT' || finalConfirmed) await sealSectionWriting(currentTicket)
      if (finalConfirmed && !pendingFinal.current && apiClient.getDeviceId() && currentTicket.examStartedAt) {
        const intent = await rememberFinal(currentTicket, apiClient.getDeviceId()!, activeSection.sectionId)
        pendingFinal.current = { ...intent, ticketId: currentTicket.id }
        setWaitingSince(previous => previous ?? serverNow())
      }
      canDefer = !finalConfirmed
      if (canDefer && (!isOnline || !navigator.onLine || !apiConnected || deferredSections.current.size)) {
        throw new TypeError('Offline')
      }
      if (deferredSections.current.size) await replayParts(currentTicket)
      await flushActiveWritingDraftBeforeTransition(currentTicket, true)
      await flushPendingTurnDrafts(currentTicket, false)

      const response = await apiClient.completeSection(currentTicket.id, activeSection.sectionId, {
        reason,
        confirmUnanswered,
      })
      applyServerTime(response.serverUtcNow)
      const updatedTicket = mergeSectionRuntime(currentTicket, {
        activeSectionId: response.activeSectionId,
        sectionStates: response.sectionStates,
        activeSlotId: response.activeSlotId,
        activeSlotDeadlineUtc: response.activeSlotDeadlineUtc,
        activeSlotRemainingSeconds: response.activeSlotRemainingSeconds,
        slotStates: response.slotStates,
      })
      setTicket(updatedTicket)
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      initialTranscriptRef.current = ''
      transcriptDraftRef.current = ''
      lastValidTranscriptRef.current = ''
      setInitialTranscript('')
      setTranscriptDraft('')
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      sectionTimeoutTriggeredRef.current = null
      pendingFollowUps.current.clear()

      if (response.allSectionsFinished) {
        await submitExamRef.current(true)
        return
      }

      const nextSectionId = response.nextSection?.sectionId ?? response.activeSectionId
      setQuestionIndex(firstQuestionIndexForSection(updatedTicket, nextSectionId))
      setActiveFollowUp(null)
      if (reason === 'SECTION_TIMEOUT') {
        setNotice('Phần vừa hết giờ đã được niêm phong. Hệ thống đã chuyển sang Phần tiếp theo.')
      } else {
        setNotice('Đã hoàn thành Phần hiện tại và chuyển sang Phần tiếp theo.')
      }
    } catch (sectionError) {
      const unavailable = sectionError instanceof TypeError ||
        (sectionError instanceof ApiProblemError && sectionError.status >= 500)
      const offlineNext = canDefer && unavailable && !recordingRef.current && !pendingTranscriptAudioRef.current
        ? reason === 'MANUAL_NEXT'
          ? manualAdvance(currentTicket, syncReport.current, confirmedAt)
          : scheduledAdvance(currentTicket, syncReport.current, serverNow())
        : null
      if (offlineNext && offlineNext.activeSectionId && !examTerminatedRef.current) {
        try {
          await sealSectionWriting(currentTicket)
          const pending = new Set(deferredSections.current).add(activeSection.sectionId)
          const times = new Map(manualTimes.current)
          if (reason === 'MANUAL_NEXT') times.set(activeSection.sectionId, new Date(confirmedAt).toISOString())
          const revision = await persistParts(currentTicket, apiClient.getDeviceId() ?? '', pending,
            syncReport.current, deferredRevision.current, times)
          if (ticketRef.current?.id !== currentTicket.id || examTerminatedRef.current) return
          deferredRevision.current = revision
          deferredSections.current = pending
          manualTimes.current = times
          setError('')
          setNotice(t('Đã lưu trên máy. Hệ thống sẽ tự gửi khi có mạng.', 'Saved on this device. Answers will sync when you reconnect.'))
          ticketRef.current = offlineNext
          setTicket(offlineNext)
          setQuestionIndex(firstQuestionIndexForSection(offlineNext, offlineNext.activeSectionId))
          setActiveQuestionItemId(null)
          setActiveFollowUp(null)
          pendingFollowUps.current.clear()
          sectionTimeoutTriggeredRef.current = null
          return
        } catch (storageError) {
          setError(errorMessage(storageError))
          sectionTimeoutTriggeredRef.current = null
          return
        }
      }
      if (isSectionLockedError(sectionError)) {
        await syncTicketStateFromServer(currentTicket)
        return
      }
      if (isTicketLockedError(sectionError)) {
        lockWithReason('SERVER_LOCKED', errorMessage(sectionError))
        return
      }
      setError(canDefer && unavailable
        ? t('Cần kết nối để mở phần tiếp theo. Hãy giữ cửa sổ này mở.', 'Reconnect to open the next part. Keep this window open.')
        : errorMessage(sectionError))
      sectionTimeoutTriggeredRef.current = null
    } finally {
      sectionTransitionInFlightRef.current = false
      if (!submitInFlightRef.current) setBusy(false)
    }
  }

  async function submitExam(allowIncomplete = false, ticketOverride?: StudentWorkstationTicket): Promise<void> {
    if (!allowIncomplete && conversation.pending) return
    const activeTicket = ticketOverride ?? ticketRef.current ?? ticket
    if (
      !activeTicket ||
      submitInFlightRef.current ||
      examTerminatedRef.current ||
      screenRef.current === 'blocked' ||
      screenRef.current === 'submitted'
    ) {
      return
    }
    const isExamTerminated = () =>
      screenRef.current === 'pre-check' ||
      examTerminatedRef.current ||
      byodConflictRef.current ||
      sessionRevokedRef.current ||
      screenRef.current === 'blocked' ||
      screenRef.current === 'submitted'

    if (allowIncomplete || completedMainIdsRef.current.length === activeTicket.questions.length) {
      setWaitingSince(previous => previous ?? serverNow())
    }
    submitInFlightRef.current = true
    recordingEpochRef.current += 1
    setBusy(true)
    if (waitingSince === null) setError('')
    setNotice('Đang kiểm tra và nộp bài thi. Vui lòng giữ nguyên màn hình…')

    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      if (isExamTerminated()) {
        return
      }
      if (recordingRef.current || pendingTranscriptAudioRef.current) {
        if (!await finalizeClosingCapture(activeTicket)) throw new Error('RECORDING_NOT_SAVED')
      }
      if (isExamTerminated()) return
      // A retry sends the frozen choice. Never promote a different take if the deadline
      // passed while waiting for the server to acknowledge an early submission.
      if (allowIncomplete && !pendingFinal.current) {
        if (serverNow() >= (getExamDeadlineMs(activeTicket) ?? Infinity)) {
          const syncOnly = activeTicket.resumeState === 'SEALED_SYNC' || activeTicket.resumeState === 'SYNC_ONLY'
          await queueExpiredTakes(activeTicket.id, m => recordingDeadline(activeTicket, m.sectionId, m.structureSlotId),
            syncOnly ? { ticket: activeTicket, deviceId: apiClient.getDeviceId() ?? '' } : undefined)
        }
        await archiveUnconfirmedTakes(activeTicket.id, undefined, serverNow() >= (getExamDeadlineMs(activeTicket) ?? Infinity) ? serverNow() : undefined)
        if (activeTicket.resumeState !== 'SEALED_SYNC' && activeTicket.resumeState !== 'SYNC_ONLY') {
          await sealSectionWriting(activeTicket)
        }
      }
      const finalizing = allowIncomplete || completedMainIdsRef.current.length === activeTicket.questions.length
      if (finalizing && !pendingFinal.current && activeTicket.resumeState !== 'SYNC_ONLY' && activeTicket.resumeState !== 'SEALED_SYNC') {
        const device = apiClient.getDeviceId() ?? ''
        const intent = await rememberFinal(activeTicket, device, activeTicket.activeSectionId ?? '')
        pendingFinal.current = { ...intent, ticketId: activeTicket.id }
      }
      if (pendingFinal.current?.ticketId === activeTicket.id) {
        setSavedFinal(pendingFinal.current.revision)
        if (navigator.onLine === false) throw new TypeError('Offline')
      }
      if (audioQuota && connectedRef.current && activeTicket.id === audioTicketId) {
        void audioQuota.sync().catch(() => undefined)
      }
      if (isOnline && (waitingSince || allowIncomplete)) await reportPending(activeTicket)
      if (syncReport.current?.ticketId === activeTicket.id && syncReport.current.postShift) {
        await drainSealedWriting(activeTicket)
      } else {
        if (deferredSections.current.size) await replayParts(activeTicket)
        await flushActiveWritingDraftBeforeTransition(activeTicket, allowIncomplete, 'ticket')
      }
      if (isExamTerminated()) {
        return
      }

      await flushPendingTurnDrafts(activeTicket, false)
      if (isExamTerminated()) {
        return
      }

      const [remainingTurnDrafts, remainingWritingDrafts] = await Promise.all([
        loadTicketTurnDrafts(activeTicket.id),
        loadTicketWritingDrafts(activeTicket.id),
      ])
      setPendingTurnDraftsCount(remainingTurnDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
      if (remainingTurnDrafts.length > 0 || remainingWritingDrafts.length > 0) {
        throw new Error(
          'Bài làm vẫn còn dữ liệu đã lưu an toàn trên máy nhưng máy chủ chưa xác nhận. Hệ thống sẽ giữ nguyên bài và thử lại; vui lòng chưa tắt ứng dụng và báo Giám thị nếu cảnh báo kéo dài.',
        )
      }

      if (!allowIncomplete && completedMainIdsRef.current.length < activeTicket.questions.length) {
        const refreshedState = await apiClient.getTicketState(activeTicket.id)
        const serverMainCount = resolveCompletedMainQuestionIds(
          activeTicket.questions,
          refreshedState.followUps,
          refreshedState.submittedQuestionItemIds ?? submittedQuestionItemIdsRef.current,
        ).length
        if (serverMainCount < activeTicket.questions.length) {
          throw new Error('Chưa hoàn thành đủ toàn bộ câu hỏi chính.')
        }
      }

      await flushPendingAntiCheatLogs(activeTicket.id).catch(() => undefined)
      if (isExamTerminated()) {
        return
      }

      await reportQueue.current.drain()
      if (activeTicket.resumeState === 'SEALED_SYNC' || activeTicket.resumeState === 'SYNC_ONLY' || syncReport.current?.ticketId === activeTicket.id) {
        await reportPending(activeTicket)
      }
      const response = await retryOnce(() => apiClient.submitExam(activeTicket.id, [], true))
      if (!submittedStatuses.has(response.status)) {
        throw new Error('Máy chủ chưa xác nhận trạng thái SUBMITTED.')
      }

      await transitionToSubmitted(
        activeTicket.id,
        'Máy chủ đã xác nhận lưu bài an toàn. Không hiển thị điểm tại kiosk.',
      )
    } catch (submitError) {
      if (sessionRevokedRef.current) return
      if (screenRef.current === 'pre-check') setWaitingSince(null)
      try {
        const latestState = await apiClient.getTicketState(activeTicket.id)
        if (latestState.isSuspended === true) {
          lockWithReason('SERVER_LOCKED', 'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi.')
          return
        }
        if (submittedStatuses.has(latestState.status)) {
          await transitionToSubmitted(
            activeTicket.id,
            'Máy chủ đã xác nhận nộp bài thành công. Bạn có thể kết thúc phiên thi.',
          )
          return
        }
      } catch {
        // The original submit failure remains the actionable error when reconciliation is unavailable.
      }
      const conflict = classifyByodConflict(submitError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      if (isTicketLockedError(submitError)) {
        lockWithReason('SERVER_LOCKED', errorMessage(submitError))
        return
      }
      if (isTicketNotInProgressError(submitError)) {
        try {
          const latestState = await apiClient.getTicketState(activeTicket.id)
          if (latestState.isSuspended === true) {
            lockWithReason('SERVER_LOCKED', errorMessage(submitError))
            return
          }
          if (submittedStatuses.has(latestState.status)) {
            await transitionToSubmitted(activeTicket.id)
            return
          }
          if (latestState.isKioskLocked || isDisciplinaryOrAuditedStatus(latestState.status)) {
            lockWithReason('SERVER_LOCKED', errorMessage(submitError))
            return
          }
        } catch {
          // Fall through to surface original error message
        }
      }
      if (allowIncomplete) {
        autoSubmitTriggeredRef.current = false
      }
      if ((activeTicket.resumeState === 'SEALED_SYNC' || activeTicket.resumeState === 'SYNC_ONLY') && submitError instanceof ApiProblemError &&
          submitError.status === 409 && (isSectionLockedError(submitError) || isSlotLockedError(submitError) ||
            /SHIFT_ENDED|EXAM_ENDED|SHIFT_CLOSED|OUTSIDE_SHIFT_WINDOW/.test(submitError.message))) {
        setError('')
      } else setError(errorMessage(submitError))
    } finally {
      submitInFlightRef.current = false
      setBusy(false)
    }
  }

  async function handleReturnToSignInFromLobby(): Promise<void> {
    const currentTicket = ticketRef.current
    if (screenRef.current !== 'lobby' || !currentTicket || busy || returningFromLobbyRef.current) return
    if (currentTicket.examStartedAt || pendingTurnDraftsCount > 0) return
    returningFromLobbyRef.current = true
    setBusy(true)
    setError('')
    try {
      const state = await apiClient.getCurrentTicket()
      if (screenRef.current !== 'lobby' || ticketRef.current?.id !== currentTicket.id) return
      if (state.id !== currentTicket.id) {
        setError('Vé thi đã thay đổi. Hãy làm mới trạng thái hoặc báo Giám thị.')
        return
      }
      if (state.examStartedAt || ticketRef.current.examStartedAt) {
        setError('Bài thi đã bắt đầu. Hãy tiếp tục làm bài hoặc báo Giám thị để được hỗ trợ.')
        return
      }
      // Clear only the client session. Keep the Server ticket, attendance, device binding and local evidence.
      handleReturnToSignInFromBlocked()
    } catch (returnError) {
      setError(errorMessage(returnError))
    } finally {
      returningFromLobbyRef.current = false
      setBusy(false)
    }
  }

  function handleReturnToSignInFromBlocked(): void {
    sessionRevokedRef.current = false
    byodConflictRef.current = false
    examTerminatedRef.current = false
    resetSessionState()
    setBlockDetail('')
    setError('')
    setNotice('Đã quay về màn hình đăng nhập. Bản nháp cục bộ (nếu có) vẫn được giữ nguyên.')
    screenRef.current = 'sign-in'
    setScreen('sign-in')
  }

  async function handleCheckBlockedStatus(): Promise<void> {
    setCheckingBlockStatus(true)
    setError('')
    try {
      if (!ticket) {
        if (!apiClient.getStoredUser()) {
          setNotice('Phiên đăng nhập chưa có vé thi. Vui lòng quay về đăng nhập lại.')
          return
        }
        byodConflictRef.current = false
        await continueAfterAuthentication()
        return
      }

      let state = await apiClient.getTicketState(ticket.id)
      if (state.isSuspended === true) {
        setNotice('Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.')
        return
      }
      if (submittedStatuses.has(state.status)) {
        await transitionToSubmitted(ticket.id, 'Bài thi đã được xác nhận lưu trên máy chủ.')
        return
      }
      const previousUnlockCount = ticket.deviceUnlockCount ?? 0
      const eoUnlockedDevice =
        (state.deviceUnlockCount ?? 0) > previousUnlockCount ||
        ((state.deviceUnlockCount ?? 0) > 0 && !state.deviceId)

      if (!eoUnlockedDevice) {
        await flushPendingAntiCheatLogs(ticket.id).catch(() => undefined)
        if (byodConflictRef.current || sessionRevokedRef.current) return
        const remainingPending = await loadPendingAntiCheatLogs(ticket.id).catch(() => [])
        state = await apiClient.getTicketState(ticket.id)
        if (state.isSuspended === true) {
          setNotice('Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.')
          return
        }
        if (submittedStatuses.has(state.status)) {
          await transitionToSubmitted(ticket.id, 'Bài thi đã được xác nhận lưu trên máy chủ.')
          return
        }
        const eoUnlockedAfterFlush =
          (state.deviceUnlockCount ?? 0) > previousUnlockCount ||
          ((state.deviceUnlockCount ?? 0) > 0 && !state.deviceId)
        if (
          !eoUnlockedAfterFlush &&
          (state.isKioskLocked ||
            isDisciplinaryOrAuditedStatus(state.status) ||
            remainingPending.length > 0 ||
            blockReason === 'ANTI_CHEAT' ||
            blurCountRef.current >= resolveBlurThreshold(blurLockThresholdRef.current))
        ) {
          setNotice(
            remainingPending.length > 0
              ? 'Còn sự kiện giám sát chưa đồng bộ lên máy chủ. Vui lòng giữ kết nối mạng và liên hệ Giám thị hoặc Cán bộ Khảo thí.'
              : 'Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.',
          )
          return
        }
      }

      if (!state.isSuspended && !state.isKioskLocked && !isDisciplinaryOrAuditedStatus(state.status)) {
        const refreshedTicket = await apiClient.getCurrentTicket()
        if (refreshedTicket.id !== ticket.id || refreshedTicket.isKioskLocked ||
            refreshedTicket.isSuspended === true || isDisciplinaryOrAuditedStatus(refreshedTicket.status)) {
          setNotice('Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.')
          return
        }
        const confirmedEoUnlock =
          eoUnlockedDevice ||
          (refreshedTicket.deviceUnlockCount ?? 0) > previousUnlockCount ||
          ((refreshedTicket.deviceUnlockCount ?? 0) > 0 && !refreshedTicket.deviceId)
        if (confirmedEoUnlock) {
          await clearTicketAntiCheatLogs(ticket.id).catch(() => undefined)
        }
        byodConflictRef.current = false
        examTerminatedRef.current = false
        blurCountRef.current = state.violationCount
        setBlurCount(state.violationCount)
        apiClient.setKioskSessionToken(null)
        setTicket(refreshedTicket)
        setBlockDetail('')
        setError('')
        const restoring = confirmedEoUnlock && refreshedTicket.resumeState === 'RESUME_READY' && prepareDeviceChecks(refreshedTicket)
        setNotice(restoring ? '' : 'Vé thi đã được mở khóa từ máy chủ. Vui lòng kiểm tra lại thiết bị và vào phòng chờ để tiếp tục.')
        screenRef.current = 'pre-check'
        setScreen('pre-check')
        return
      }
      setNotice('Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.')
    } catch (checkError) {
      if (sessionRevokedRef.current) return
      const conflict = classifyByodConflict(checkError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      setError(errorMessage(checkError))
    } finally {
      setCheckingBlockStatus(false)
    }
  }

  // A lost response may make the next login the first time we see the final receipt.
  async function clearReconciledFinal(source: StudentWorkstationTicket) {
    const device = apiClient.getDeviceId()
    if (!device || !source.examStartedAt) return
    const intent = await readFinal(source, device).catch(() => undefined)
    if (intent) await clearFinal(source.id, intent.revision).catch(() => undefined)
  }

  async function verifyExit(revision: string) {
    const current = ticketRef.current
    if (!current || pendingFinal.current?.ticketId !== current.id || recordingRef.current ||
        pendingTranscriptAudioRef.current || unreadableDraft.current?.ticketId === current.id ||
        (deferredSections.current.size && !deferredRevision.current)) throw new Error('FINAL_NOT_READY')
    await localWrites.current.drain()
    await verifyFinalDelivery(current, apiClient.getDeviceId() ?? '', revision, deferredRevision.current)
    if (pendingFinal.current?.revision !== revision || screenRef.current !== 'exam' ||
        ticketRef.current?.id !== current.id || sessionRevokedRef.current || examTerminatedRef.current)
      throw new Error('STALE_FINAL_SCOPE')
  }

  async function closeSavedExam() {
    if (isExitPending || !savedFinal || exitCheck !== 'safe' || !window.kioskApi) return
    setIsExitPending(true)
    try {
      await verifyExit(savedFinal)
      if (!await window.kioskApi.authorizeExitAfterSubmit()) throw new Error('EXIT_DENIED')
      await window.kioskApi.requestExit()
    } catch {
      setExitCheck('failed')
    } finally {
      setIsExitPending(false)
    }
  }

  async function handleExit(): Promise<void> {
    if (!window.kioskApi || isExitPending || screen !== 'submitted') return
    setIsExitPending(true)
    try {
      await window.kioskApi.requestExit()
    } finally {
      setIsExitPending(false)
    }
  }

  async function handleEmergencyExit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!ticket || !emergencyExitChallenge.trim() || emergencyExitPending) return
    setEmergencyExitPending(true)
    setError('')
    try {
      const response = await apiClient.consumeEmergencyExitChallenge(ticket.id, emergencyExitChallenge)
      if (!response.exitAuthorized) throw new Error('Backend không cấp quyền thoát Kiosk.')
      await window.kioskApi?.interruptionEvidence?.(ticket.id, 'emergency').catch(() => undefined)
      stopMicrophone()
      await window.kioskApi?.authorizeExitAfterSubmit()
      await window.kioskApi?.requestExit()
    } catch (exitError) {
      if (isKioskUpgradeRequiredError(exitError)) {
        lockWithReason('SERVER_LOCKED', describeKioskUpgradeRequired(exitError, runtimeInfo.kioskVersion))
      } else {
        setError(errorMessage(exitError))
      }
    } finally {
      setEmergencyExitChallenge('')
      setEmergencyExitPending(false)
    }
  }

  const currentQuestion = ticket?.questions[questionIndex] ?? null
  // Only declare absence after a post-cutoff response. A proctor may have just marked attendance.
  const paused = ticket && resumeView && resumeSnapshot?.ticketId === ticket.id
    ? frozenClock({ ...ticket, ...resumeSnapshot }, clockNow) : null
  const attendanceClosed = !!ticket && (screen === 'pre-check' || screen === 'lobby') &&
    attendanceExpired(ticket, Date.parse(ticket.serverTimeUtc))
  const refreshAttendance = screen === 'pre-check' && !!ticket && !attendanceClosed && attendanceExpired(ticket, clockNow)
  useEffect(() => {
    if (!refreshAttendance || !ticket) return
    let cancelled = false
    let retry: number | undefined
    async function refresh() {
      try {
        const fresh = await apiClient.getCurrentTicket()
        if (cancelled || fresh.id !== ticketRef.current?.id || screenRef.current !== 'pre-check') return
        applyServerTime(fresh.serverTimeUtc)
        setTicket(fresh)
        if (fresh.status !== 'SCHEDULED' || fresh.checkedInAt || attendanceExpired(fresh, Date.parse(fresh.serverTimeUtc))) return
      } catch { /* Do not infer absence during an outage. */ }
      if (!cancelled) retry = window.setTimeout(refresh, 5000)
    }
    void refresh()
    return () => { cancelled = true; window.clearTimeout(retry) }
  }, [refreshAttendance, ticket?.id])
  useEffect(() => {
    if (attendanceClosed) stopMicrophone()
  }, [attendanceClosed])
  const changingPart = screen === 'exam' && ticket && waitingSince === null &&
    (getExamDeadlineMs(ticket) ?? Infinity) > clockNow &&
    ticket.sections?.some(s => s.orderIndex > (getActiveSectionState(ticket)?.sectionOrderIndex ?? Infinity))
  const frozen = screen === 'exam' && ticket && (waitingSince !== null ||
    (getExamDeadlineMs(ticket) ?? Infinity) <= clockNow ||
    (getActiveSectionState(ticket)?.deadlineUtc && getSectionRemainingSeconds(ticket, clockNow) <= 0))
  const isCenteredStage =
    screen === 'sign-in' || screen === 'waiting-ticket' || screen === 'submitted' || screen === 'blocked'
  const containerWidthClass =
    screen === 'sign-in'
      ? 'is-narrow'
      : screen === 'waiting-ticket' || screen === 'submitted' || screen === 'blocked'
        ? 'is-medium'
        : screen === 'exam'
          ? 'is-wide'
          : ''
  const language = examLanguage(ticket?.courseCode)
  const t = examText(language)
  const studentSecurityWarning = toStudentMessage(securityWarning)
  const studentNotice = toStudentMessage(notice)
  const studentError = language === 'en' ? translateExamMessage(toStudentMessage(error)) : toStudentMessage(error)
  const connectionError = /Connection lost|Mất kết nối/i.test(studentError)
  const activeStudentBanner = studentError
    ? { kind: 'error' as const, message: studentError }
    : studentSecurityWarning
      ? { kind: 'warning' as const, message: studentSecurityWarning }
      : studentNotice && screen !== 'pre-check'
        ? { kind: 'info' as const, message: studentNotice }
        : null

  return (
    <ExamLanguageContext.Provider value={language}>
    <div className="kiosk-app" lang={language}>
      {resumeView && screen === 'pre-check' && <div className="section-modal-backdrop resume-modal-backdrop">
        <section className="section-modal" role="alertdialog" aria-modal="true" aria-labelledby="resume-modal-title" aria-busy={resumeView !== 'blocked' && resumeView !== 'ready' && resumeView !== 'retry'}>
          <h2 id="resume-modal-title">{t('Phiên thi bị gián đoạn', 'Exam session interrupted')}</h2>
          <div className="resume-modal-status">
            {resumeView !== 'blocked' && resumeView !== 'ready' && resumeView !== 'retry' && <span className="practice-status-spinner" aria-hidden="true" />}
            <p role="status">{{
              retry: t('Chưa thể khôi phục bài thi.', 'Unable to restore your exam.'),
              ready: t('Bạn đã được phép tiếp tục thi.', 'You can resume your exam.'),
              reporting: t('Đang ghi nhận sự cố…', 'Reporting interruption…'),
              waiting: t('Vui lòng báo Giám thị để chuyển yêu cầu đến Khảo thí.', 'Contact your proctor to forward your request.'),
              forwarded: t('Đang chờ Khảo thí xét duyệt.', 'Awaiting examination officer approval.'),
              blocked: t('Khảo thí không cho phép tiếp tục. Bài làm được giữ lại.', 'Resumption denied. Your work has been retained.'),
              offline: t('Mất kết nối. Đang thử lại…', 'Connection lost. Retrying…'),
              restoring: t('Đang khôi phục phiên thi…', 'Restoring your exam…'),
            }[resumeView]}</p>
            {paused && <p>{t('Thời gian còn lại của phần', 'Part time remaining')} {paused.part}s
              {paused.slot != null && <> · {t('Bài', 'Task')} {paused.slot}s</>}</p>}
          </div>
          {resumeView === 'retry' && <button type="button" className="btn btn-primary" onClick={() => {
            resumeCheckIn.current = ticket?.id
            setResumeView('restoring')
          }}>{t('Thử lại', 'Try again')}</button>}
          {resumeView === 'ready' && <div className="section-modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => {
              resumeAccepted.current = resumeOffer.current
              setResumeView('restoring')
            }}>{t('Tiếp tục thi', 'Resume exam')}</button>
          </div>}
          {resumeView === 'blocked' && <div className="section-modal-actions">
            <button type="button" className="btn btn-secondary"
              onClick={handleReturnToSignInFromBlocked}>{t('Về đăng nhập', 'Back to sign-in')}</button>
          </div>}
        </section>
      </div>}
      {frozen && <div className="section-modal-backdrop submission-overlay" style={{ zIndex: 10000 }}>
        <section className="section-modal submission-wait" role="alertdialog" aria-modal="true" aria-labelledby="submission-title">
          <span className="submission-indicator" aria-hidden="true" />
          <h2 id="submission-title">{changingPart ? t('Phần thi đã hết giờ', 'Time is up for this part') : t('Đang chờ máy chủ xác nhận', 'Waiting for confirmation')}</h2>
          {!changingPart && exitCheck === 'safe' ? (
            <>
              <p role="status">{t(
                'Bài đã lưu trên máy nhưng chưa xác nhận nộp thành công. Hãy thử lại hoặc đăng nhập lại trên máy này khi có mạng để hoàn tất nộp bài.',
                'Your exam is saved on this device. Submission is not confirmed. Retry or sign in again on this device when connected to finish submitting.',
              )}</p>
              <button type="button" className="btn btn-primary" disabled={busy || isExitPending}
                onClick={() => void submitExamRef.current(true)}>{t('Thử lại', 'Retry')}</button>
              <button type="button" className="btn btn-secondary" disabled={isExitPending}
                onClick={() => void closeSavedExam()}>{t('Đóng ứng dụng', 'Close app')}</button>
            </>
          ) : <>
            <p role="status">{changingPart && isOnline && !connectionError ? t('Đang chuẩn bị phần tiếp theo…', 'Preparing the next part…')
            : !isOnline || connectionError ? t('Mất kết nối. Bài sẽ tự gửi lại.', 'Offline. We’ll retry automatically when you reconnect.')
            : t('Đang đối soát bài làm. Vui lòng giữ màn hình này.', 'Checking your answers. Please keep this screen open.')}</p>
            {!changingPart && <button type="button" className="btn btn-secondary"
              onClick={() => setShowEmergencyExit(true)}>{t('Thoát khẩn cấp', 'Emergency exit')}</button>}
            {(exitCheck === 'failed' || (studentError && !connectionError)) &&
              <p role="alert">{t('Vui lòng báo Giám thị để được hỗ trợ.', 'Please contact your proctor for help.')}</p>}
          </>}
          {!changingPart && isOnline && needsLateApproval(Date.parse(shiftEnd(ticket)), clockNow) &&
            <p>{t('Bài thi đã kết thúc. Bài của bạn đang được kiểm tra.', 'Your exam has ended. Your submission is being reviewed.')}</p>}
        </section>
      </div>}
      {screen === 'exam' && !runtimeInfo.isPackaged && <output style={{ position: 'fixed', left: 10, bottom: 6,
        zIndex: 11000, pointerEvents: 'none', background: 'white', padding: 4, color: syncProblem ? '#a32412' : pendingCount ? '#974500' : '#156442' }}>
        {syncProblem ? 'Retrying sync' : 'Pending sync'} · {pendingCount}
      </output>}
      {screen !== 'exam' ? <header className={`topbar ${screen === 'sign-in' ? 'is-auth' : ''}`}>
          <div className="brand-lockup" aria-label="Oral Exam Desktop Kiosk">
            <span className="brand-mark" aria-hidden="true">
              OE
            </span>
            <span className="brand-text">
              <strong>Oral Exam</strong>
              <small>{t('Phòng thi vấn đáp', 'Oral examination')}</small>
            </span>
          </div>

        <div />

        <div className="topbar-right">
          {studentName && screen !== 'sign-in' ? <span className="student-chip">{studentName}</span> : null}
          {screen === 'submitted' ? (
            <button className="btn btn-ghost" type="button" onClick={handleExit} disabled={isExitPending}>
              {isExitPending ? t('Đang đóng…', 'Closing…') : t('Thoát', 'Exit')}
            </button>
          ) : null}
          {ticket && screen !== 'sign-in' && screen !== 'submitted' ? (
            <button
              className="btn btn-ghost"
              type="button"
              title={t('Chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị', 'For examination officers handling device issues only')}
              aria-label={t('Thoát khẩn cấp — Chỉ dành cho Cán bộ Khảo thí', 'Emergency exit for examination officers only')}
              onClick={() => setShowEmergencyExit(true)}
            >
              {t('Thoát khẩn cấp (Chỉ dành cho Cán bộ Khảo thí)', 'Emergency exit (examination officers only)')}
            </button>
          ) : null}
        </div>
      </header> : null}

      <main className={`main-stage ${isCenteredStage ? 'is-centered' : ''} ${screen === 'sign-in' ? 'is-auth-stage' : ''} ${screen === 'exam' ? 'is-exam-stage' : ''}`}>
        <div className={`stage-container ${containerWidthClass}`}>
          {!frozen && (activeStudentBanner || (screen === 'exam' && recordingEvidenceNotice) ||
              (!microphoneReady && (screen === 'lobby' || screen === 'exam'))) ? (
            <div className="banner-stack">
              {!microphoneReady && (screen === 'lobby' || screen === 'exam') && (
                <div className="banner banner-warning" style={{ pointerEvents: 'auto', flexWrap: 'wrap' }}>
                  <strong role="status">
                    {testingMic
                      ? t('Hãy nói rõ trong 2 giây.', 'Speak clearly for 2 seconds.')
                      : t('Microphone bị ngắt kết nối đột ngột. Hãy kết nối và kiểm tra lại.', 'Microphone disconnected. Reconnect and test again.')}
                  </strong>
                  {audioDevices.length > 0 && (
                    <select aria-label={t('Chọn microphone', 'Choose a microphone')}
                      style={{ minWidth: 0, maxWidth: '100%' }}
                      disabled={busy || testingMic} value={selectedAudioDeviceId}
                      onChange={event => handleSelectAudioDevice(event.target.value)}>
                      {audioDevices.map(device => (
                        <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
                      ))}
                    </select>
                  )}
                  <button id="retest-microphone" type="button" className="btn btn-secondary" disabled={busy || testingMic}
                    onClick={startMicrophoneTest}>
                    {testingMic ? t('Đang kiểm tra…', 'Testing…') : t('Kiểm tra lại mic', 'Retest microphone')}
                  </button>
                </div>
              )}
              {screen === 'exam' && recordingEvidenceNotice && (
                <p className="recording-evidence-notice" role="status">
                  {language === 'en' ? translateExamMessage(recordingEvidenceNotice) : recordingEvidenceNotice}
                </p>
              )}
              {activeStudentBanner && <div
                className={`banner banner-${activeStudentBanner.kind}`}
                role={activeStudentBanner.kind === 'info' ? 'status' : 'alert'}
              >
                <span className="banner-badge" aria-hidden="true">
                  {activeStudentBanner.kind === 'info' ? 'i' : '!'}
                </span>
                <span>{language === 'en' ? translateExamMessage(activeStudentBanner.message) : activeStudentBanner.message}</span>
              </div>}
            </div>
          ) : null}

          {screen === 'sign-in' && versionError && <section role="alert" className="section-modal">
            <p>{versionError}</p>
            {retryVersion ? <button className="btn btn-primary" disabled={busy} onClick={() => void retryTicketLoad()}>Thử lại</button> : <button type="button" className="btn btn-primary" onClick={() => void window.kioskApi?.requestExit()}>
              Đóng ứng dụng
            </button>}
          </section>}
          {screen === 'sign-in' && !versionError ? (
            <SignInScreen
              username={username}
              password={password}
              newPassword={newPassword}
              mustChangePassword={mustChangePassword}
              busy={busy}
              runtimeReady={runtimeReady}
              runtimeError={runtimeError}
              appVersion={runtimeInfo.appVersion}
              deviceId={runtimeInfo.deviceId}
              apiHealth={apiHealth}
              isKioskMode={runtimeInfo.isKioskMode}
              onUsername={setUsername}
              onPassword={setPassword}
              onNewPassword={setNewPassword}
              onLogin={handleLogin}
              onChangePassword={handleChangePassword}
              onCancelChangePassword={handleCancelChangePassword}
              onRetryRuntime={retryRuntimeInit}
              testingSpeaker={testingSpeaker}
              speakerTestSeconds={speakerTestSeconds}
              onTestSpeaker={startSpeakerTest}
            />
          ) : null}

          {screen === 'waiting-ticket' ? (
            <WaitingTicketScreen
              studentName={studentName}
              busy={busy}
              onRetry={retryTicketLoad}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}

          {attendanceClosed && <section role="alert" className="section-modal">
            <h2>{t('Vắng thi', 'Absent')}</h2>
            <p>{t('Đã hết thời gian điểm danh. Bạn không thể tham gia ca thi này.', 'Check-in has closed. You cannot join this exam.')}</p>
            <button type="button" className="btn btn-primary" onClick={async () => {
              if (await window.kioskApi?.authorizeExitAfterSubmit()) await window.kioskApi?.requestExit()
            }}>{t('Đóng ứng dụng', 'Close app')}</button>
          </section>}
          {screen === 'pre-check' && !resumeView && !attendanceClosed ? (
            <PreCheckScreen
              microphoneReady={microphoneReady}
              recordingFormatSupported={supportsRequiredRecordingFormat()}
              audioDevices={audioDevices}
              selectedAudioDeviceId={selectedAudioDeviceId}
              micLevel={micLevel}
              displayCount={runtimeInfo.displayCount}
              allowMultipleDisplays={allowMultipleDisplays}
              isKioskMode={runtimeInfo.isKioskMode}
              altTabTestMode={runtimeInfo.altTabTestMode}
              platform={runtimeInfo.platform}
              securitySnapshot={securitySnapshot}
              scanningEnvironment={scanningEnvironment}
              onRefreshEnvironment={() => refreshSecuritySnapshot(true)}
              testingMic={testingMic}
              busy={busy}
              onTest={startMicrophoneTest}
              onSelectAudioDevice={handleSelectAudioDevice}
              hasCheckInPhoto={ticket?.hasCheckInPhoto === true}
              attendanceOpen={!!ticket && canCheckInAt(ticket, clockNow)}
              checkInPhotoPolicy={ticket?.checkInPhotoPolicy}
              directCheckInVerificationStatus={ticket?.directCheckInVerificationStatus}
              photoSealed={Boolean(ticket?.examStartedAt && ticket.hasCheckInPhoto)}
              onUploadCheckInPhoto={handleUploadCheckInPhoto}
              onCameraUnavailable={handleCameraUnavailable}
              onCheckIn={handleCheckIn}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}

          {screen === 'lobby' && ticket && !attendanceClosed ? (
            <LobbyScreen
              ticket={ticket}
              nowMs={clockNow}
              microphoneReady={microphoneReady}
              awaitingPaper={pendingStart?.ticketId === ticket.id}
              offlineDraftAvailable={pendingTurnDraftsCount > 0}
              hasCompleteDraft={
                ticket.questions.length > 0 &&
                completedMainIds.length >= ticket.questions.length &&
                !activeFollowUp &&
                pendingTurnDraftsCount === 0
              }
              refreshingTicket={refreshingLobbyTicket}
              busy={busy}
              mediaCacheState={mediaCacheState}
              onStart={startExam}
              onResumeSubmit={() => submitExam(false)}
              onRefreshTicket={refreshLobbyTicket}
              onRetryMediaCache={() => {
                setError('')
                setMediaCacheRetryToken((current) => current + 1)
              }}
              onReturnToSignIn={handleReturnToSignInFromLobby}
            />
          ) : null}

          {screen === 'exam' && ticket && currentQuestion && !waitingSince ? (
            <SectionAnnotationProvider key={JSON.stringify([ticket.id, ticket.activeSectionId])}
              ticketId={ticket.id} sectionId={ticket.activeSectionId}>
              <PausedPlaybackContext.Provider value={sectionSession.paused}>
                <ExamScreen
                  dialogueApi={apiClient}
                  noiseFloor={noiseFloor.current}
                  onFinishConversation={finishConversation}
                  onRetryConversation={retryConversation}
                  onAudioSettled={submissionId => { if (ticket && currentQuestion) void refreshFollowUpClock(ticket, submissionId, currentQuestion.questionId) }}
                  onVoiceStart={async stream => {
                    if (!canRecoverNow() || switchingQuestion.current || (recoveryCandidate && !interruptedRecordingReplacement) ||
                        !isTimedRoleplay(currentQuestion) || conversation.waiting || activeTake?.isFinalized) return false
                    await beginQuestionRecording(recoveryCandidate?.metadata.captureId, interruptedRecordingReplacement, stream)
                    return recordingRef.current
                  }}
                  onVoiceEnd={() => {
                    if (recordingRef.current && !sectionTransitionInFlightRef.current && !submitInFlightRef.current) void completeQuestion(false)
                  }}
                  recoveryPanel={ticket && !frozen && recoveryCandidate && (isTimedRoleplay(currentQuestion)
                    ? (!interruptedRecordingReplacement || stoppedDialogue) && <p role="status">{stoppedDialogue
                      ? t('Đang khôi phục lượt đã lưu.', 'Restoring your saved answer.')
                      : t('Vui lòng báo Giám thị.', 'Please notify your proctor.')}</p>
                    : <RecordingRecoveryPanel
                    key={recoveryCandidate.metadata.captureId}
                    summary={recoveryCandidate}
                    singleWord={Boolean(currentQuestion && recoveryCandidate.metadata.questionItemId &&
                      recoveryCandidate.metadata.followUpIndex === 0 && presentationKind(currentQuestion) === 'READ_ALOUD_CLOZE')}
                    en={language === 'en'}
                    replacementIncidentId={interruptedRecordingReplacement}
                    allowPlayback={currentQuestion?.allowRecordingPlayback !== false}
                    remaining={captureReview?.remaining ?? 0}
                    onUse={audio => {
                      if (canRecoverNow() && !recordingStartInFlightRef.current) void completeQuestion(false, false, undefined, audio)
                    }}
                    onRecord={replacementId => {
                      if (canRecoverNow()) void beginQuestionRecording(recoveryCandidate.metadata.captureId, replacementId)
                    }}
                  />)}
                  recordedTake={activeTake}
                  attemptsLeft={review ? review.remaining : reviewEnabled && recoveryCount > 0 ? 0 : undefined}
                  isTakeSyncing={(questionId, itemId) => Boolean(takes[buildTurnDraftKey(ticket.id, questionId, 0, itemId ?? null)]?.syncing)}
                  hasPendingTake={(questionId, itemId) => Boolean(takes[buildTurnDraftKey(ticket.id, questionId, 0, itemId ?? null)]?.reviewing)}
                  onChooseTake={chooseTake}
                  onSendReview={() => void completeQuestion(false, true)}
                  sealedWriting={sealedWriting.has(buildWritingDraftKey(ticket.id, currentQuestion.questionId, activeQuestionItemId))}
                  writingTransition={!!frozen || switchingQuestion.current || sectionTransitionInFlightRef.current || submitInFlightRef.current}
                  onSelectQuestion={selectSectionQuestion}
                  offlineAudioCounts={audioCounts?.ticketId === ticket.id ? audioCounts.slots : undefined}
                  ticket={ticket}
                  studentName={studentName}
                  studentCode={studentCode}
                  apiBaseUrl={runtimeInfo.apiBaseUrl}
                  question={currentQuestion}
                  questionIndex={questionIndex}
                  conversation={conversation}
                  completedMainCount={completedMainIds.length}
                  completedMainIds={completedMainIds}
                  activeFollowUp={activeFollowUp}
                  generatingFollowUp={generatingFollowUp}
                  initialTranscript={initialTranscript}
                  transcript={transcriptDraft}
                  recording={recording}
                  recordingElapsedSeconds={recordingElapsedSeconds}
                  transcribing={transcribing}
                  busy={busy || !!frozen}
                  finalizingWriting={finalizingWriting}
                  blurCount={blurCount}
                  remainingSeconds={getExamRemainingSeconds(ticket, clockNow)}
                  examRemainingSeconds={getExamRemainingSeconds(ticket, clockNow)}
                  sectionRemainingSeconds={getSectionRemainingSeconds(ticket, clockNow)}
                  slotRemainingSeconds={getSlotRemainingSeconds(ticket, clockNow, currentQuestion.structureSlotId)}
                  isOnline={isOnline}
                  apiConnected={apiConnected}
                  pendingTurnDraftsCount={pendingTurnDraftsCount}
                  transcriptReviewPending={transcriptReviewPending}
                  transcriptBufferRemaining={transcriptBufferRemaining}
                  recordingStream={recording || isTimedRoleplay(currentQuestion) ? streamRef.current : null}
                  onToggleRecording={handleToggleRecording}
                  activeQuestionItemId={activeQuestionItemId}
                  submittedQuestionItemIds={submittedQuestionItemIds}
                  submittedItemAnswers={submittedItemAnswers}
                  onSelectQuestionItem={handleSelectQuestionItem}
                  onSaveWritingLocal={saveWritingLocalDraft}
                  acknowledgedWritingHash={writingTimeKey ? lastSyncedWritingHashByKeyRef.current.get(writingTimeKey) : undefined}
                  onSaveWriting={saveWritingAnswer}
                  hasWritingDraft={(questionId, itemId) => {
                    const key = buildWritingDraftKey(ticket.id, questionId, itemId)
                    const target = ticket.questions.find(q => q.questionId === questionId)
                    const draft = itemId ? target?.items?.find(item => item.id === itemId)?.savedWritingDraft : target?.savedWritingDraft
                    const text = latestWritingTextByKeyRef.current.get(key) ??
                      (draft?.questionItemId === itemId ? draft.writtenAnswerText : '')
                    return Boolean(text.trim())
                  }}
                  onWritingTextChange={handleWritingTextChange}
                  onPlayMedia={async (objectKey) => {
                    setError('')
                    try {
                      return await prepareExamMedia(objectKey)
                    } catch (playError) {
                      if (playError instanceof Error && playError.name === 'AbortError') {
                        return undefined
                      }
                      if (screenRef.current === 'exam') throw playError
                      return undefined
                    }
                  }}
                  onCommitMediaPlay={async (objectKey) => {
                    try {
                      await commitExamMediaPlay(objectKey)
                    } catch (commitError) {
                      if (commitError instanceof Error && commitError.name === 'AbortError') {
                        throw commitError
                      }
                      const conflict = classifyByodConflict(commitError)
                      if (conflict) {
                        handleByodConflict(conflict, describeByodConflict(conflict))
                        throw new Error(describeByodConflict(conflict))
                      }
                      if (isTicketLockedError(commitError)) {
                        const lockMessage = errorMessage(commitError)
                        lockWithReason('SERVER_LOCKED', lockMessage)
                        throw new Error(lockMessage)
                      }
                      // The player renders one localized message below its controls.
                      throw commitError
                    }
                  }}
                  onPlayItemAudio={playItemPromptAudio}
                  onTranscript={handleTranscriptChange}
                  onRestoreOriginalTranscript={handleRestoreOriginalTranscript}
                  onComplete={async () => {
                    await completeQuestion(false)
                  }}
                  onSubmit={submitExam}
                  onAdvanceSection={(confirmUnanswered) =>
                    completeActiveSection('MANUAL_NEXT', confirmUnanswered)
                  }
                  onAdvanceSlot={(confirmUnanswered) => completeActiveSlot('MANUAL_NEXT', confirmUnanswered)}
                  onEmergencyExit={() => setShowEmergencyExit(true)}
                />
              </PausedPlaybackContext.Provider>
            </SectionAnnotationProvider>
          ) : null}

          {screen === 'submitted' ? (
            <SubmittedScreen isExitPending={isExitPending} onExit={handleExit} />
          ) : null}

          {screen === 'blocked' ? (
            <BlockedScreen
              blurCount={blurCount}
              reason={blockReason}
              detailMessage={toStudentMessage(blockDetail)}
              checkingStatus={checkingBlockStatus}
              onCheckStatus={handleCheckBlockedStatus}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}
        </div>
      </main>
      {screen === 'exam' && focusShieldActive ? (
        <div className="focus-shield" role="alert" aria-live="assertive">
          <div className="focus-shield-card">
            <strong>{t('Nội dung bài thi đang được bảo vệ', 'Exam content protected')}</strong>
            <span>{t('Quay lại cửa sổ thi để tiếp tục.', 'Return to the exam window to continue.')}</span>
          </div>
        </div>
      ) : null}
      <DialogTransition>{showEmergencyExit ? (
        <div className="section-modal-backdrop emergency-exit-backdrop" role="presentation">
          <form className="section-modal" role="dialog" aria-modal="true" onSubmit={handleEmergencyExit}>
            <span className="practice-buffer-eyebrow">{t('Chỉ dành cho Cán bộ Khảo thí', 'Examination officers only')}</span>
            <h2>{t('Thoát Kiosk khẩn cấp', 'Emergency kiosk exit')}</h2>
            <p>
              {t('Hệ thống ghi nhận mọi lần cấp và sử dụng mã xác thực.', 'All code requests and uses are logged.')}
            </p>
            {waitingSince !== null && <p role="alert">{t(
              'Bài thi chưa được xác nhận đã nộp. Thoát ứng dụng sẽ dừng gửi bài cho đến khi bạn mở lại.',
              'Submission is not confirmed. Sending will pause until you reopen the app.',
            )}</p>}
            <label htmlFor="emergency-exit-challenge">{t('Mã xác thực một lần', 'One-time verification code')}</label>
            <input
              id="emergency-exit-challenge"
              value={emergencyExitChallenge}
              onChange={(event) => setEmergencyExitChallenge(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              disabled={emergencyExitPending}
              required
            />
            <div className="section-modal-actions">
              <button className="btn btn-secondary" type="button" disabled={emergencyExitPending} onClick={() => {
                setEmergencyExitChallenge('')
                setShowEmergencyExit(false)
              }}>
                {t('Hủy', 'Cancel')}
              </button>
              <button className="btn btn-danger" type="submit" disabled={emergencyExitPending || !emergencyExitChallenge.trim()}>
                {emergencyExitPending ? t('Đang xác thực…', 'Verifying…') : t('Xác thực và thoát', 'Verify and exit')}
              </button>
            </div>
          </form>
        </div>
      ) : null}</DialogTransition>
    </div>
    </ExamLanguageContext.Provider>
  )
}

export default App
const MIC_TEST_TIMEOUT_SECONDS = 5
const SPEAKER_TEST_DURATION_SECONDS = 5
const API_HEALTH_RETRY_INTERVAL_MS = 5_000
