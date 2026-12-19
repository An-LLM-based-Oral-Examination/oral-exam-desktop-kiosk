import { ExamLanguageContext, examLanguage, examText } from './i18n/exam'
import { translateExamMessage } from './i18n/messages'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SectionAnnotationProvider } from './features/reading-annotation'
import { PausedPlaybackContext, releaseAudio } from './components/QuestionStimulusPanel'
import type { FormEvent } from 'react'
import { followUpCompletionNotice } from './utils/follow-up-status'
import { createMicrophoneSignalTracker } from './utils/microphone-test'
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
  isStaleDraftVersionError,
  isSubmissionAlreadyExistsError,
  isKioskUpgradeRequiredError,
  isTicketLockedError,
  isTicketNotInProgressError,
  isValidKioskDeviceId,
} from './services/api'
import {
  buildTurnDraftKey,
  buildWritingDraftKey,
  clearTicketAntiCheatLogs,
  clearTicketDrafts,
  deleteTurnDraft,
  deleteWritingDraft,
  loadWritingDraft,
  loadTicketWritingDrafts,
  loadPendingAntiCheatLogs,
  loadTicketTurnDrafts,
  takeBackupKey,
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
import { startEvidenceAudioRecorder, recordingAnswerScopeKey, RECORDING_EVIDENCE_FAILURE_MESSAGE } from './services/evidence-audio-recorder'
import type { EvidenceAudioRecorder } from './services/evidence-audio-recorder'
import { recordingEvidenceRepository } from './services/recording-journal'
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
import { supportsTakeSelection, recordingPolicy, type RecordedTake } from './utils/recording-policy'
import { resolveQuestionPolicy } from './utils/question-policy'
import {
  canRequestFollowUpForActiveScope,
  firstQuestionIndexForActiveScope,
  firstQuestionIndexForSection,
  getActiveSectionState,
  getExamDeadlineMs,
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

const DEFAULT_WINDOW_BLUR_LOCK_THRESHOLD = 4
const submittedStatuses = new Set(['SUBMITTED', 'AI_GRADED', 'PUBLISHED'])
const isDisciplinaryOrAuditedStatus = (status: string): boolean => status === 'LOCKED' || status === 'AUDITED'
const isTerminalTicketStatus = (status: string): boolean =>
  submittedStatuses.has(status) || isDisciplinaryOrAuditedStatus(status)
const LIVE_MIC_WINDOW_MS = 4_000
const FOLLOW_UP_WAIT_BUDGET_MS = 15_000
const FOLLOW_UP_POLL_INTERVAL_MS = 1_000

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

function App() {
  const { runtimeInfo, runtimeReady, runtimeError, syncDeviceId, retryRuntimeInit } = useKioskRuntime()
  const apiClient = useMemo(
    () =>
      new ApiClient({
        baseUrl: runtimeInfo.apiBaseUrl,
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
    if (screen !== 'lobby' || !ticket || !(ticket.mediaPreCache?.length)) {
      setMediaCacheState('ready')
      return
    }
    let cancelled = false
    setMediaCacheState('caching')
    const run = async () => {
      let media = ticket.mediaPreCache ?? []
      try {
        await ensurePrivateMediaCached(ticket.id, media)
      } catch (cacheError) {
        const status = Number((cacheError as { status?: unknown })?.status ?? 0)
        if (status !== 401 && status !== 403) throw cacheError
        const refreshed = await apiClient.refreshMediaUrls(ticket.id)
        media = refreshed.mediaPreCache
        await ensurePrivateMediaCached(ticket.id, media)
        if (!cancelled) setTicket((current) => current?.id === ticket.id ? { ...current, mediaPreCache: media } : current)
      }
      if (!cancelled) setMediaCacheState('ready')
    }
    void run().catch((cacheError) => {
      if (cancelled) return
      setMediaCacheState('error')
      setError(`Không thể tải trước dữ liệu âm thanh của đề thi: ${errorMessage(cacheError)}`)
    })
    return () => { cancelled = true }
  }, [apiClient, screen, ticket?.id, ticket?.mediaPreCache, mediaCacheRetryToken])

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
  // Closed parts cannot be revisited. Keep their audio out of memory and local recovery.
  const previousPart = useRef<string | null>(null)
  useEffect(() => {
    const part = ticket?.activeSectionId
    if (!ticket || !part) { previousPart.current = null; return }
    const closed = previousPart.current
    previousPart.current = part
    if (!closed || closed === part) return
    const keys = new Set(ticket.questions.filter(q => q.sectionId === closed).map(q => q.questionId))
    setTakes(current => Object.fromEntries(Object.entries(current).filter(([key]) => !keys.has(key.split(':')[1]))))
    void loadTicketTurnDrafts(ticket.id, true).then(drafts => Promise.all(drafts
      .filter(d => d.metadata.sectionId === closed)
      .map(d => deleteTurnDraft(d.metadata.draftKey)))).catch(() => undefined)
  }, [ticket?.activeSectionId, ticket?.id])
  const pendingFollowUps = useRef(new Map<string, ActiveFollowUpState>())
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
  const submitExamRef = useRef<(allowIncomplete?: boolean) => Promise<void>>(async () => undefined)
  const completeActiveSectionRef = useRef<
    (reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT', confirmUnanswered: boolean) => Promise<void>
  >(async () => undefined)
  const flushPendingTurnDraftsRef = useRef<
    (currentTicket: StudentWorkstationTicket, requestFollowUp?: boolean) => Promise<void>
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
  const writingSyncInFlightRef = useRef<Promise<void> | null>(null)
  const lastSyncedWritingHashByKeyRef = useRef<Map<string, string>>(new Map())
  const lastSyncedWritingVersionByKeyRef = useRef<Map<string, number>>(new Map())
  const latestWritingTextByKeyRef = useRef<Map<string, string>>(new Map())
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
    (): MediaTrackConstraints | boolean =>
      selectedAudioDeviceId ? { deviceId: { exact: selectedAudioDeviceId } } : true,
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
      setNotice('Đã đổi microphone. Vui lòng kiểm tra lại trước khi vào phòng chờ.')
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
    setTicket(null)
    completedMainIdsRef.current = []
    setCompletedMainIds([])
    submittedQuestionItemIdsRef.current = []
    setSubmittedQuestionItemIds([])
    setSubmittedItemAnswers({})
    writingSyncInFlightRef.current = null
    lastSyncedWritingHashByKeyRef.current.clear()
    lastSyncedWritingVersionByKeyRef.current.clear()
    latestWritingTextByKeyRef.current.clear()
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

      const reasonPrefix =
        event.reason === 'ACCOUNT_LOCKED'
          ? `Tài khoản bị khóa hoặc không hợp lệ (${event.status})`
          : event.reason === 'REFRESH_CONFLICT'
            ? `Xung đột làm mới phiên đăng nhập (${event.status})`
            : `Phiên đăng nhập đã hết hạn hoặc bị thu hồi (${event.status})`
      setError(`${reasonPrefix}: ${event.message} Bài đang làm vẫn được lưu; vui lòng đăng nhập lại.`)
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
      examTerminatedRef.current = true
      screenRef.current = 'submitted'
      setScreen('submitted')
      stopMicrophone()
      stopActiveExamAudio(true)
      pendingTranscriptAudioRef.current = null
      pendingTimestampsRef.current = null
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      await clearTicketDrafts(ticketId).catch(() => undefined)
      await clearTicketAntiCheatLogs(ticketId).catch(() => undefined)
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
    onAgentDisconnect: (message) => {
      if (examTerminatedRef.current || screenRef.current !== 'exam') return
      lockWithReason('ANTI_CHEAT', message)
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
        currentTicket &&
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
      void refreshAudioDevices()
        .then(() => {
          setMicrophoneReady(false)
          stopMicrophone()
          setNotice('Danh sách microphone đã thay đổi. Vui lòng chọn và kiểm tra lại thiết bị thu âm.')
        })
        .catch((deviceError: unknown) => setError(errorMessage(deviceError)))
    }
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange)
  }, [refreshAudioDevices, stopMicrophone])

  useEffect(() => {
    if (screen !== 'exam') return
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
        !autoSubmitTriggeredRef.current &&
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
  }, [screen, ticket])

  useEffect(() => {
    if (screen !== 'exam' || !ticket || !hasSectionRuntime(ticket)) return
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
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket])

  useEffect(() => {
    if (screen !== 'exam' || !ticket?.activeSlotId || !isStrictSlotTimersSection(ticket)) return
    const slot = ticket.slotStates?.find((item) => item.slotId === ticket.activeSlotId || item.status === 'IN_PROGRESS')
    if (!slot?.deadlineUtc) return
    const intervalId = window.setInterval(() => {
      if (Date.parse(slot.deadlineUtc as string) <= serverNow() && !sectionTransitionInFlightRef.current) {
        window.clearInterval(intervalId)
        void completeActiveSlot('SLOT_TIMEOUT', true)
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket])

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
        resume: existingDraft
          ? {
              reviewCount: existingDraft.metadata.reviewCount,
              selectedTakeNumber: existingDraft.metadata.selectedTakeNumber,
              expectedRecordingCount: existingDraft.metadata.expectedRecordingCount,
              stage: existingDraft.metadata.stage,
              objectKey: existingDraft.metadata.objectKey,
              sha256: existingDraft.metadata.sha256,
              sha256Base64: existingDraft.metadata.sha256Base64 ?? null,
              uploadAuthorization: existingDraft.metadata.uploadAuthorization ?? null,
              recordingLeaseToken: existingDraft.metadata.recordingLeaseToken ?? null,
              createdAt: existingDraft.metadata.createdAt,
              timestampsWhisper: existingDraft.metadata.timestampsWhisper ?? null,
            }
          : undefined,
      })
      const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
      setPendingTurnDraftsCount(remainingDrafts.length)
      return response
    } catch (turnError) {
      try {
        const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
        setPendingTurnDraftsCount(remainingDrafts.length)
      } catch {
        setPendingTurnDraftsCount((current) => Math.max(current, 1))
      }
      throw turnError
    }
  }

  async function flushPendingTurnDrafts(
    currentTicket: StudentWorkstationTicket,
    requestFollowUp = false,
  ): Promise<void> {
    await flushPendingTurnDraftsQueue({
      apiClient,
      ticket: currentTicket,
      requestFollowUp,
      nowMs: serverNow(),
      onDraftsCountChange: setPendingTurnDraftsCount,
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
        await syncTicketStateFromServer(currentTicket)
      },
    })
  }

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
      setError(isKioskUpgradeRequiredError(loginError)
        ? describeKioskUpgradeRequired(loginError, runtimeInfo.kioskVersion)
        : errorMessage(loginError))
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
      await continueAfterAuthentication()
    } catch (passwordError) {
      if (sessionRevokedRef.current) return
      apiClient.clearSession()
      await window.kioskApi?.enterSignInMode?.().catch(() => undefined)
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
      const nextScreen = await loadTicket()
      screenRef.current = nextScreen
      setScreen(nextScreen)
    } catch (ticketError) {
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
    const loadedTicket = await apiClient.getCurrentTicket()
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
    setTicket(loadedTicket)
    const serverTime = Date.parse(loadedTicket.serverTimeUtc)
    if (!Number.isFinite(serverTime)) throw new Error('Thời gian máy chủ trong vé thi không hợp lệ.')
    serverClockRef.current.sync(serverTime)
    setClockNow(serverTime)
    try {
      const summaries = await recordingEvidenceRepository.listSummaries(loadedTicket.id, apiClient.getDeviceId() ?? '')
      const interruptedCount = summaries.filter((capture) => capture.state === 'RECORDING').length
      setRecordingEvidenceNotice(interruptedCount > 0
        ? `Có ${interruptedCount} bản ghi bị gián đoạn đang được giữ trên máy làm bằng chứng, không tự nộp thành câu trả lời. Hãy báo Giám thị nếu cần hỗ trợ.`
        : '')
    } catch {
      setRecordingEvidenceNotice('Chưa thể kiểm tra bằng chứng ghi âm đã lưu trên máy. Dữ liệu hiện có chưa bị thay đổi; hãy báo Giám thị.')
    }
    setSubmittedItemAnswers({})
    hydrateTicketProgressFromQuestions(
      loadedTicket,
      loadedTicket.followUps ?? [],
      loadedTicket.submittedQuestionItemIds ?? [],
    )
    writingSyncInFlightRef.current = null
    lastSyncedWritingHashByKeyRef.current.clear()
    lastSyncedWritingVersionByKeyRef.current.clear()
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
      await clearTicketDrafts(loadedTicket.id).catch(() => undefined)
      setPendingTurnDraftsCount(0)
    } else {
      try {
        localDrafts = await loadTicketTurnDrafts(loadedTicket.id)
        const archived = await loadTicketTurnDrafts(loadedTicket.id, true)
        const restored: Record<string, RecordedTake> = {}
        for (const { metadata, audio } of localDrafts) {
          const { draftKey, reviewCount } = metadata
          if (!reviewCount) continue
          const options = archived.filter(d => d.metadata.draftKey.startsWith(draftKey + ':take:'))
            .map(d => ({ takeNumber: d.metadata.reviewCount!, audio: d.audio }))
          restored[draftKey] = { count: reviewCount, audio, reviewing: true,
            selectedTakeNumber: metadata.selectedTakeNumber ?? reviewCount, takes: options }
        }
        for (const { metadata, audio } of archived) {
          if (metadata.reviewCount || metadata.sectionId !== loadedTicket.activeSectionId) continue
          const [key, number] = metadata.draftKey.split(':take:')
          const state = loadedTicket.questions.find(q => q.questionId === metadata.questionId)
            ?.recordingStates?.find(r => r.questionItemId === (metadata.questionItemId ?? null))
          if (!state || state.isFinalized || !state.takes?.some(t => t.takeNumber === Number(number))) continue
          const take = restored[key] ??= { count: state.recordingCount, selectedTakeNumber: state.selectedTakeNumber }
          ;(take.takes ??= []).push({ takeNumber: Number(number), audio })
        }
        setTakes(restored)
        setPendingTurnDraftsCount(localDrafts.length)
      } catch (draftError) {
        setTakes({})
        setPendingTurnDraftsCount((current) => Math.max(current, 1))
        setError(errorMessage(draftError))
      }
    }

    if (
      loadedTicket.isSuspended === true ||
      isDisciplinaryOrAuditedStatus(loadedTicket.status) ||
      (loadedTicket.isKioskLocked === true && !submittedStatuses.has(loadedTicket.status))
    ) {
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
      try {
        await apiClient.getSubmissionStatus(loadedTicket.id)
        await clearTicketDrafts(loadedTicket.id)
        setPendingTurnDraftsCount(0)
      } catch {
        setNotice('Vé đã ghi nhận trạng thái nộp trên máy chủ.')
      }
      await window.kioskApi?.authorizeExitAfterSubmit()
      apiClient.clearSession()
      return 'submitted'
    }

    examTerminatedRef.current = false
    if (localDrafts.length > 0) {
      setNotice(`Đã khôi phục ${localDrafts.length} lượt trả lời đang làm.`)
    }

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
        await clearTicketDrafts(currentTicket.id)
        setPendingTurnDraftsCount(0)
        await window.kioskApi?.authorizeExitAfterSubmit()
        apiClient.clearSession()
        return 'submitted'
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
    const mergedTicket = mergeSectionRuntime(currentTicket, state)
    ticketRef.current = mergedTicket
    setTicket(mergedTicket)

    const { mergedSubmittedItemIds, doneMainIds } = hydrateTicketProgressFromQuestions(
      mergedTicket,
      state.followUps,
      state.submittedQuestionItemIds ?? [],
    )

    pendingFollowUps.current = resolvePendingFollowUpsFromState(state, mergedTicket)
    const pendingFollowUp = pendingFollowUps.current.values().next().value
    if (pendingFollowUp) {
      const qIdx = mergedTicket.questions.findIndex((q) => q.questionId === pendingFollowUp.questionId)
      const targetIndex = qIdx >= 0 ? qIdx : 0
      setQuestionIndex(targetIndex)
      setActiveQuestionItemId(
        resolveFirstUnsubmittedQuestionItemId(mergedTicket.questions[targetIndex], mergedSubmittedItemIds),
      )
      setActiveFollowUp(pendingFollowUp)
      setNotice('Đã khôi phục câu hỏi phụ đang dang dở từ máy chủ. Bạn có thể tiếp tục trả lời.')
    } else {
      setActiveFollowUp(null)
      const targetIndex = firstQuestionIndexForActiveScope(mergedTicket, doneMainIds)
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
    if (!supportsRequiredRecordingFormat()) {
      setMicrophoneReady(false)
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Vui lòng liên hệ Giám thị để đổi máy thi.')
      return
    }
    const runId = ++micTestRunIdRef.current
    stopLiveLevelMonitor()
    setTestingMic(true)
    setError('')
    setMicTestSeconds(0)
    setMicLevel(0)
    let acquiredStream: MediaStream | null = null
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
      await refreshAudioDevices().catch(() => undefined)
      if (micTestRunIdRef.current !== runId || screenRef.current !== 'pre-check') {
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
        if (micTestRunIdRef.current !== runId || screenRef.current !== 'pre-check') {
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

  async function handleCheckIn(): Promise<void> {
    if (!ticket || !microphoneReady) {
      setError('Cần hoàn tất kiểm tra micro trước khi vào phòng chờ.')
      return
    }
    if (
      ticket.requireCheckInPhoto &&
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

      const checkedIn = await apiClient.checkIn(ticket.id)
      const refreshedTicket = await apiClient.getCurrentTicket()
      const updatedTicket: StudentWorkstationTicket = {
        ...refreshedTicket,
        status: checkedIn.status,
        examSetId: checkedIn.examSetId ?? refreshedTicket.examSetId,
        examCode: checkedIn.examCode ?? refreshedTicket.examCode,
        activeSectionId: checkedIn.activeSectionId ?? refreshedTicket.activeSectionId,
        examDeadlineUtc: checkedIn.examDeadlineUtc ?? refreshedTicket.examDeadlineUtc,
        sectionStates:
          checkedIn.sectionStates && checkedIn.sectionStates.length > 0
            ? checkedIn.sectionStates
            : refreshedTicket.sectionStates,
        activeSlotId: checkedIn.activeSlotId ?? refreshedTicket.activeSlotId,
        activeSlotDeadlineUtc: checkedIn.activeSlotDeadlineUtc ?? refreshedTicket.activeSlotDeadlineUtc,
        activeSlotRemainingSeconds:
          checkedIn.activeSlotRemainingSeconds ?? refreshedTicket.activeSlotRemainingSeconds,
        slotStates:
          checkedIn.slotStates && checkedIn.slotStates.length > 0
            ? checkedIn.slotStates
            : refreshedTicket.slotStates,
        mediaPreCache:
          checkedIn.mediaPreCache && checkedIn.mediaPreCache.length > 0
            ? checkedIn.mediaPreCache
            : refreshedTicket.mediaPreCache,
      }
      setTicket(updatedTicket)
      if (checkedIn.autoSubmittedOnTimeout) {
        await transitionToSubmitted(updatedTicket.id)
        return
      }

      await flushPendingAntiCheatLogs(updatedTicket.id).catch(() => undefined)
      if (byodConflictRef.current || sessionRevokedRef.current) return

      let flushByodConflict = false
      if (updatedTicket.questions.length > 0) {
        // Replay any pending encrypted turn drafts from previous offline session first (recovering follow-ups too).
        await flushPendingTurnDrafts(updatedTicket, true).catch((flushError: unknown) => {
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
        refreshedShiftStatus === 'in_progress' &&
        refreshedTicket.isExamPublished !== false
      ) {
        let flushByodConflict = false
        await flushPendingTurnDraftsRef.current(refreshedTicket, true).catch((flushError: unknown) => {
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
      !ticket ||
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
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (streamRef.current !== stream) return
        streamRef.current = null
        stopLiveLevelMonitor()
        recordingEpochRef.current += 1
        recordingSessionRef.current?.interrupt()
        recordingSessionRef.current = null
        recordingRef.current = false
        setRecording(false)
        if (ticketRef.current && !isTerminalTicketStatus(ticketRef.current.status)) {
          setError('Microphone bị ngắt kết nối đột ngột! Vui lòng kiểm tra lại thiết bị thu âm.')
          void appendAntiCheatLog('DEVICE_DISCONNECTION', 'Microphone bị ngắt kết nối trong giờ thi.', 'HIGH')
        }
      }
    })
  }

  async function beginQuestionRecording(): Promise<void> {
    if (recordingStartInFlightRef.current || recordingRef.current) return
    if (!supportsRequiredRecordingFormat()) {
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Không thể bắt đầu ghi âm.')
      return
    }
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    const deviceId = apiClient.getDeviceId()
    if (!currentTicket || !question || !deviceId) return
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
      let stream = streamRef.current
      if (!hasLiveAudioTrack(stream)) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
        if (!isCurrent()) { stream.getTracks().forEach((track) => track.stop()); return }
        streamRef.current = stream
      }
      attachTrackDisconnectWatcher(stream)
      const session = await startEvidenceAudioRecorder({
        stream,
        repository: recordingEvidenceRepository,
        metadata: {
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

  async function stopQuestionRecording(expectedScopeKey = recordingScopeKeyRef.current): Promise<Blob> {
    stopLiveLevelMonitor()
    const session = recordingSessionRef.current
    if (!session) return new Blob([], { type: REQUIRED_RECORDING_MIME_TYPE })
    try {
      if (session.answerScopeKey !== expectedScopeKey) {
        session.interrupt()
        throw new Error('Bản ghi thuộc câu khác; chỉ giữ làm bằng chứng. Hãy báo Giám thị.')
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
    const endAt = Date.parse(ticket.endTime)
    const now = serverNow()
    if (!Number.isFinite(endAt) || now >= endAt) {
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
              setError('Không kết nối được tác nhân giám sát Windows (Oes.WindowsAgent). Không thể xác minh môi trường thi an toàn.')
              return
            }
            if (agent?.remoteControlDetected && agent.remoteControlProcesses.length > 0) {
              setError(`Đang chạy phần mềm điều khiển từ xa: ${agent.remoteControlProcesses.join(', ')}. Vui lòng đóng trước khi bắt đầu làm bài.`)
              return
            }
            if (agent?.vmDetected && agent.vmIndicators.length > 0) {
              setError(`Phát hiện môi trường máy ảo: ${agent.vmIndicators.join(', ')}. Không thể bắt đầu làm bài.`)
              return
            }
            if (agent && agent.disallowedProcesses.length > 0) {
              setError(`Đang mở ứng dụng không được phép: ${agent.disallowedProcesses.join(', ')}. Vui lòng đóng trước khi bắt đầu làm bài.`)
              return
            }
            if (agent?.keyboardLockdownRequested && !agent.keyboardLockdownActive) {
              setError(
                agent.keyboardLockdownError
                  ? `Không thể bật khóa bàn phím an toàn: ${agent.keyboardLockdownError}.`
                  : 'Không thể bật khóa bàn phím an toàn. Hãy báo Giám thị.',
              )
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
    if (!hasLiveAudioTrack(streamRef.current)) {
      try {
        streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
      } catch (streamError) {
        setError(errorMessage(streamError))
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

  function handleToggleRecording(): void {
    const activeQuestion = ticketRef.current?.questions[questionIndex]
    if (
      examTerminatedRef.current ||
      screenRef.current !== 'exam' ||
      switchingQuestion.current ||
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
          await writingSyncInFlightRef.current?.catch(() => undefined)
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
        const backups = await loadTicketTurnDrafts(ticket.id, true)
        const draft = backups.find(d => d.metadata.draftKey === takeBackupKey(activeTakeKey, takeNumber))
        if (!draft || finalize) throw new Error('Recording unavailable')
        audio = draft.audio
        await saveTurnDraft({ audio, metadata: { ...draft.metadata, draftKey: activeTakeKey,
          reviewCount: policy.count, selectedTakeNumber: takeNumber } })
      } else {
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
        await Promise.all(policy.takes.map(t => deleteTurnDraft(takeBackupKey(activeTakeKey, t.takeNumber)).catch(() => undefined)))
        await completeQuestion(false, false, submissionId)
      }
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function completeQuestion(isAutoBufferFinalize = false, sendReview = false, confirmedId?: string): Promise<{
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
        const localReview = policy.reviewBeforeSending || (supportsTakeSelection(question, activeFollowUp?.followUpIndex ?? 0)
          && (policy.count === 0 || policy.reviewing))
        const reviewCount = localReview && !isAutoBufferFinalize && !sendReview ? policy.count + 1 : undefined
        const expectedRecordingCount = localReview ? 0 : policy.serverCount
        const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
        const currentFollowUpIndex = activeFollowUp ? activeFollowUp.followUpIndex : 0
        const currentParentId = activeFollowUp ? activeFollowUp.parentSubmissionId : null
        const currentPrompt = activeFollowUp ? activeFollowUp.prompt : null

        let answerResult: { submissionId: string; canRequestFollowUp?: boolean; recordingCount?: number }
        const selectable = !localReview && supportsTakeSelection(question, currentFollowUpIndex)
        if (confirmedId) {
          answerResult = { submissionId: confirmedId, canRequestFollowUp: questionPolicy.hasFollowUp }
        } else {
          if (!audio) {
            const captureDurationMs =
              recordingStartedAtRef.current === null ? 0 : performance.now() - recordingStartedAtRef.current
            const capturePeakLevel = recordingPeakLevelRef.current
            audio = await stopQuestionRecording(recordingAnswerScopeKey({
              ticketId: ticket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
              sectionId: question.sectionId ?? null, slotId: answerScopeSlotId, followUpIndex: currentFollowUpIndex,
            }))
            recordingStartedAtRef.current = null
            recordingPeakLevelRef.current = null
            if (!isAutoBufferFinalize) {
              const captureFailure = evaluateAudioCapture(captureDurationMs, capturePeakLevel)
              if (captureFailure) throw new Error(describeAudioGuardFailure(captureFailure))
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
                  expectedRecordingCount, reviewCount,
                  stage: 'RECORDED',
                  createdAt: nowIso,
                  updatedAt: nowIso,
                },
                audio,
              })
              if (reviewCount && isVoiceOnly && answerScopeIsCurrent()) {
                const preview = { count: reviewCount, audio, reviewing: true, selectedTakeNumber: reviewCount,
                  takes: [...(activeTake?.takes ?? []), { takeNumber: reviewCount, audio }] }
                setTakes(current => ({ ...current, [draftKey]: preview }))
              }
              const savedDrafts = await loadTicketTurnDrafts(ticket.id)
              setPendingTurnDraftsCount(savedDrafts.length)
              if (reviewCount && isVoiceOnly) return null
            } catch (error) {
              if (reviewCount) throw error
              if (answerScopeIsCurrent()) {
                setNotice('Chưa thể tạo bản lưu dự phòng trên máy. Hệ thống vẫn đang xử lý câu trả lời; nếu cảnh báo lặp lại, hãy báo Giám thị.')
              }
            }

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
                expectedRecordingCount, reviewCount,
                stage: 'UPLOAD_AUTHORIZED',
                createdAt: nowIso,
                updatedAt: new Date(serverNow()).toISOString(),
              },
              audio,
            })

            if (!isVoiceOnly) {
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
                  expectedRecordingCount, reviewCount,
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

          if (sendReview && !isVoiceOnly) {
            const chosen = (await loadTicketTurnDrafts(ticket.id)).find(d => d.metadata.draftKey === activeTakeKey)
            if (!chosen) throw new Error('Recording unavailable')
            rawVoiceTranscript = chosen.metadata.initialVoiceTranscript ?? ''
            finalTranscript = chosen.metadata.transcriptWhisper
            timestampsWhisper = chosen.metadata.timestampsWhisper ?? null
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
            if (sendReview) {
              await Promise.all(policy.takes.map(t => deleteTurnDraft(takeBackupKey(activeTakeKey, t.takeNumber)).catch(() => undefined)))
            }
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
        if (
          answerScopeIsCurrent() &&
          !sectionTransitionInFlightRef.current && !submitInFlightRef.current &&
          answerResult.canRequestFollowUp &&
          questionPolicy.hasFollowUp &&
          scopeHasFollowUpTime
        ) {
          followUpWasRequested = true
          setGeneratingFollowUp(true)
          setNotice('Đang chuẩn bị câu hỏi phụ. Câu trả lời của bạn đã được ghi nhận.')
          followUpAbortControllerRef.current?.abort()
          const followUpAbortController = new AbortController()
          followUpAbortControllerRef.current = followUpAbortController
          followUpScopeRef.current = {
            slotId: ticket.activeSlotId ?? null,
            questionId: question.questionId,
          }
          const activeSlot = ticket.slotStates?.find(
            (slot) => slot.slotId === ticket.activeSlotId || slot.status === 'IN_PROGRESS',
          )
          const slotDeadlineMs = activeSlot?.deadlineUtc ? Date.parse(activeSlot.deadlineUtc) : Number.NaN
          const remainingSlotTimeMs = Number.isFinite(slotDeadlineMs)
            ? Math.max(0, slotDeadlineMs - serverNow())
            : FOLLOW_UP_WAIT_BUDGET_MS
          const followUpWaitBudgetMs = Math.min(FOLLOW_UP_WAIT_BUDGET_MS, remainingSlotTimeMs)
          const followUpWaitDeadlineMs = Date.now() + followUpWaitBudgetMs
          const followUpTimeoutId = window.setTimeout(
            () => followUpAbortController.abort(),
            followUpWaitBudgetMs,
          )
          try {
            let followUpResponse = await apiClient.requestNextFollowUp(
              ticket.id,
              answerResult.submissionId,
              followUpAbortController.signal,
            )
            while (followUpResponse.isProcessing && Date.now() < followUpWaitDeadlineMs) {
              if (submitInFlightRef.current || !canRequestFollowUpForActiveScope(ticket, serverNow())) break
              const remainingWaitMs = followUpWaitDeadlineMs - Date.now()
              if (remainingWaitMs <= 0) break
              await new Promise((resolve) => window.setTimeout(
                resolve,
                Math.min(FOLLOW_UP_POLL_INTERVAL_MS, remainingWaitMs),
              ))
              followUpResponse = await apiClient.requestNextFollowUp(
                ticket.id,
                answerResult.submissionId,
                followUpAbortController.signal,
              )
            }
            if (followUpResponse.isProcessing) {
              followUpAbortController.abort()
              if (answerScopeIsCurrent()) {
                setNotice('Câu hỏi phụ chưa sẵn sàng trong 15 giây.')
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
              !canRequestFollowUpForActiveScope(ticket, serverNow()) ||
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
            if (followUpResponse.hasMoreFollowUp && followUpResponse.followUpPrompt) {
              const generated: ActiveFollowUpState = {
                questionId: question.questionId,
                parentSubmissionId: followUpResponse.parentSubmissionId,
                followUpIndex: followUpResponse.followUpIndex,
                maxFollowUpQuestions: followUpResponse.maxFollowUpQuestions,
                prompt: followUpResponse.followUpPrompt,
              }
              pendingFollowUps.current.set(question.questionId, generated)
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
            if (answerScopeIsCurrent()) {
              setNotice(followUpCompletionNotice(followUpResponse.outcome))
            }
          } catch (followUpError) {
            if (followUpError instanceof Error && followUpError.name === 'AbortError') {
              if (answerScopeIsCurrent()) {
                setNotice('Câu hỏi phụ chưa sẵn sàng trong 15 giây.')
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
            const accepted = latestState.followUps.some(
              (submission) =>
                submission.questionId === question.questionId &&
                submission.followUpIndex === replayFollowUpIndex &&
                (submission.questionItemId ?? null) === (activeQuestionItemId ?? null),
            )
            if (accepted) {
              const draftKey = buildTurnDraftKey(
                ticket.id,
                question.questionId,
                replayFollowUpIndex,
                activeQuestionItemId,
              )
              await deleteTurnDraft(draftKey).catch(() => undefined)
              const remainingDrafts = await loadTicketTurnDrafts(ticket.id)
              setPendingTurnDraftsCount(remainingDrafts.length)
              if (answerScopeIsCurrent()) {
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

  async function commitExamMediaPlay(_objectKey: string): Promise<void> {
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
      const counter = await apiClient.consumeSlotAudioPlay(
        startTicketId,
        targetSlotId,
        undefined,
        abortController.signal,
      )
      if (isStaleNow()) return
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
        loadPreCachedBlob: loadCachedMediaBlob,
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
      latestWritingTextByKeyRef.current.set(draftKey, nextText)
    },
    [activeQuestionItemId, questionIndex],
  )

  async function saveWritingLocalDraft(writtenAnswerText: string): Promise<void> {
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    if (!currentTicket || !question || !isWritingQuestion(question)) throw new Error('Không tìm thấy bài viết đang làm.')
    const text = writtenAnswerText.trimEnd()
    const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
    if (local && local.contentHash === digest.hex) return
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    const activeDraft = activeQuestionItemId
      ? question.items?.find((item) => item.id === activeQuestionItemId)?.savedWritingDraft
      : question.savedWritingDraft
    const serverVersion = Math.max(
      activeDraft?.draftVersion ?? 0,
      lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
    )
    const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1
    await saveWritingDraft({
      ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
      writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
      contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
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
    if (finalize) {
      return await finalizeWritingTarget(
        currentTicket,
        question,
        activeQuestionItemId,
        writtenAnswerText,
        { advanceUiOnComplete: !currentTicket.activeSectionId || isStrictSlotTimersSection(currentTicket) },
      )
    }

    const text = writtenAnswerText.trimEnd()
    const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    latestWritingTextByKeyRef.current.set(draftKey, text)
    const activeDraft = activeQuestionItemId
      ? question.items?.find((item) => item.id === activeQuestionItemId)?.savedWritingDraft
      : question.savedWritingDraft

    const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
    const serverVersion = Math.max(
      activeDraft?.draftVersion ?? 0,
      lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
    )
    const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1

    const saveWritingDraftWithStaleRetry = async (initialVersion: number) => {
      try {
        return await apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
          questionItemId: activeQuestionItemId, writtenAnswerText: text, draftVersion: initialVersion,
          timeSpentSeconds: elapsed, contentHash: digest.hex,
        })
      } catch (draftError) {
        if (
          !isStaleDraftVersionError(draftError) ||
          !(draftError instanceof ApiProblemError) ||
          typeof draftError.problem.currentDraftVersion !== 'number'
        ) {
          throw draftError
        }
        const recoveredVersion = Math.max(initialVersion, draftError.problem.currentDraftVersion) + 1
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, draftError.problem.currentDraftVersion)
        await saveWritingDraft({
          ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
          writtenAnswerText: text, draftVersion: recoveredVersion, timeSpentSeconds: elapsed,
          contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
        })
        return await apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
          questionItemId: activeQuestionItemId, writtenAnswerText: text, draftVersion: recoveredVersion,
          timeSpentSeconds: elapsed, contentHash: digest.hex,
        })
      }
    }

    if (writingSyncInFlightRef.current) {
      await writingSyncInFlightRef.current.catch(() => undefined)
    }
    if (lastSyncedWritingHashByKeyRef.current.get(draftKey) === digest.hex) {
      setNotice('Bài viết đã được lưu.')
      return true
    }
    await saveWritingDraft({
      ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
      writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
      contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
    })
    if (!isOnline) {
      setNotice('Bài viết đã được giữ an toàn trên máy và sẽ tự gửi khi kết nối ổn định.')
      return false
    }
    const syncPromise = (async () => {
      const saved = await saveWritingDraftWithStaleRetry(draftVersion)
      lastSyncedWritingHashByKeyRef.current.set(draftKey, digest.hex)
      lastSyncedWritingVersionByKeyRef.current.set(draftKey, saved.draftVersion)
      setNotice('Bài viết đã được lưu.')
    })()
    writingSyncInFlightRef.current = syncPromise
    try {
      await syncPromise
    } finally {
      if (writingSyncInFlightRef.current === syncPromise) {
        writingSyncInFlightRef.current = null
      }
    }
    return true
  }

  async function finalizeWritingTarget(
    currentTicket: StudentWorkstationTicket,
    question: StudentWorkstationTicket['questions'][number],
    targetItemId: string | null,
    writtenAnswerText: string,
    options: { advanceUiOnComplete?: boolean } = {},
  ): Promise<boolean> {
    if (!isWritingQuestion(question)) return false
    const text = writtenAnswerText.trimEnd()
    const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, targetItemId)
    latestWritingTextByKeyRef.current.set(draftKey, text)
    const activeDraft = targetItemId
      ? question.items?.find((item) => item.id === targetItemId)?.savedWritingDraft
      : question.savedWritingDraft

    const persistLocalAndComputeVersion = async (): Promise<number> => {
      const local = await loadWritingDraft(currentTicket.id, question.questionId, targetItemId)
      const serverVersion = Math.max(
        activeDraft?.draftVersion ?? 0,
        lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
      )
      const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1
      await saveWritingDraft({
        ticketId: currentTicket.id, questionId: question.questionId, questionItemId: targetItemId,
        writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
        contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
      })
      return draftVersion
    }

    const saveWritingDraftWithStaleRetry = async (initialVersion: number) => {
      try {
        return await apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
          questionItemId: targetItemId, writtenAnswerText: text, draftVersion: initialVersion,
          timeSpentSeconds: elapsed, contentHash: digest.hex,
        })
      } catch (draftError) {
        if (
          !isStaleDraftVersionError(draftError) ||
          !(draftError instanceof ApiProblemError) ||
          typeof draftError.problem.currentDraftVersion !== 'number'
        ) {
          throw draftError
        }
        const recoveredVersion = Math.max(initialVersion, draftError.problem.currentDraftVersion) + 1
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, draftError.problem.currentDraftVersion)
        await saveWritingDraft({
          ticketId: currentTicket.id, questionId: question.questionId, questionItemId: targetItemId,
          writtenAnswerText: text, draftVersion: recoveredVersion, timeSpentSeconds: elapsed,
          contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
        })
        return await apiClient.saveWritingDraft(currentTicket.id, question.questionId, {
          questionItemId: targetItemId, writtenAnswerText: text, draftVersion: recoveredVersion,
          timeSpentSeconds: elapsed, contentHash: digest.hex,
        })
      }
    }

    setFinalizingWriting(true)
    setBusy(true)
    try {
      if (writingSyncInFlightRef.current) {
        await writingSyncInFlightRef.current.catch(() => undefined)
      }
      const draftVersion = await persistLocalAndComputeVersion()
      if (!isOnline) {
        setNotice('Bài viết đã được giữ an toàn trên máy và sẽ tự gửi khi kết nối ổn định.')
        return false
      }
      let effectiveDraftVersion = lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? draftVersion
      if (lastSyncedWritingHashByKeyRef.current.get(draftKey) !== digest.hex) {
        const saved = await saveWritingDraftWithStaleRetry(draftVersion)
        effectiveDraftVersion = saved.draftVersion
        lastSyncedWritingHashByKeyRef.current.set(draftKey, digest.hex)
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, saved.draftVersion)
      }
      const submitRes = await apiClient.submitQuestionAnswer(currentTicket.id, question.questionId, {
        followUpIndex: 0, parentSubmissionId: null, questionItemId: targetItemId,
        audioObjectKey: null, audioHashSha256: null, initialVoiceTranscript: null,
        transcriptWhisper: '', timestampsWhisper: null, timeSpentSeconds: elapsed,
        isManuallyEdited: false, writtenAnswerText: text, draftVersion: effectiveDraftVersion,
      })
      await deleteWritingDraft(currentTicket.id, question.questionId, targetItemId)
      lastSyncedWritingHashByKeyRef.current.delete(draftKey)
      lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
      latestWritingTextByKeyRef.current.delete(draftKey)

      const finalizedAtIso = new Date(serverNow()).toISOString()
      markTicketWritingDraftFinalized(
        currentTicket.id,
        question.questionId,
        targetItemId,
        text,
        effectiveDraftVersion,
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
        const state = await apiClient.getTicketState(currentTicket.id)
        const inFollowUps = state.followUps.some(
          (submission) =>
            submission.questionId === question.questionId &&
            submission.followUpIndex === 0 &&
            (submission.questionItemId ?? null) === (targetItemId ?? null),
        )
        const inSubmittedItems = Boolean(
          targetItemId && state.submittedQuestionItemIds?.includes(targetItemId),
        )
        let finalizedDraftFromServer: typeof activeDraft = null
        if (!inFollowUps && !inSubmittedItems) {
          const latestTicket = await apiClient.getCurrentTicket().catch(() => null)
          const latestQ = latestTicket?.questions.find((q) => q.questionId === question.questionId)
          const latestDraft = targetItemId
            ? latestQ?.items?.find((item) => item.id === targetItemId)?.savedWritingDraft
            : latestQ?.savedWritingDraft
          if (isWritingDraftFinalized(latestDraft)) {
            finalizedDraftFromServer = latestDraft
          }
        }
        if (inFollowUps || inSubmittedItems || Boolean(finalizedDraftFromServer)) {
          await deleteWritingDraft(currentTicket.id, question.questionId, targetItemId)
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
      setError(errorMessage(writingError))
      throw writingError
    } finally {
      setFinalizingWriting(false)
      if (!sectionTransitionInFlightRef.current && !submitInFlightRef.current) {
        setBusy(false)
      }
    }
  }

  async function flushActiveWritingDraftBeforeTransition(
    currentTicket: StudentWorkstationTicket,
    ignoreLockErrors = false,
    scope: 'section' | 'ticket' = 'section',
  ): Promise<void> {
    if (writingSyncInFlightRef.current) {
      await writingSyncInFlightRef.current.catch(() => undefined)
    }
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
        : latestTicket.questions.filter((q) => q.sectionId === latestTicket.activeSectionId)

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
          if (localDraftByKey.has(draftKey) || latestWritingTextByKeyRef.current.has(draftKey)) {
            await deleteWritingDraft(latestTicket.id, q.questionId, itemId).catch(() => undefined)
            lastSyncedWritingHashByKeyRef.current.delete(draftKey)
            lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
            latestWritingTextByKeyRef.current.delete(draftKey)
          }
          continue
        }

        const pendingText =
          latestWritingTextByKeyRef.current.get(draftKey) ??
          localDraftByKey.get(draftKey)?.writtenAnswerText ??
          targetDraft?.writtenAnswerText ??
          ''
        if (!pendingText.trim()) {
          if (localDraftByKey.has(draftKey)) {
            await deleteWritingDraft(latestTicket.id, q.questionId, itemId).catch(() => undefined)
          }
          continue
        }

        try {
          if (!await finalizeWritingTarget(latestTicket, q, itemId, pendingText)) {
            throw new Error('Bài viết còn trên máy. Hãy kết nối lại trước khi hoàn thành phần.')
          }
        } catch (writingError) {
          if (ignoreLockErrors && (isSectionLockedError(writingError) || isSlotLockedError(writingError))) {
            setError('')
            if (scope === 'ticket') {
              await deleteWritingDraft(latestTicket.id, q.questionId, itemId).catch(() => undefined)
            }
            continue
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
    if (!audio && recordingRef.current) {
      audio = await stopQuestionRecording()
    }
    if (!audio || audio.size === 0) return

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
    let existingDraft: Awaited<ReturnType<typeof loadTicketTurnDrafts>>[number] | undefined
    try {
      existingDraft = (await loadTicketTurnDrafts(currentTicket.id))
        .find((draft) => draft.metadata.draftKey === draftKey)
    } catch {
      existingDraft = undefined
    }
    const nowIso = new Date(serverNow()).toISOString()
    const expectedRecordingCount = existingDraft?.metadata.expectedRecordingCount ??
      recordingPolicy(question, activeQuestionItemId, followUpIndex, false, takes[draftKey]).serverCount
    const preservedReviewCount = existingDraft?.metadata.reviewCount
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
          selectedTakeNumber: preservedSelectedTakeNumber,
          sha256: digest.hex,
          sha256Base64: digest.base64,
          uploadAuthorization: null,
          recordingLeaseToken: null,
          stage: 'RECORDED',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        audio,
      }, false)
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
      setPendingTurnDraftsCount(savedDrafts.length)
    } catch {
      setPendingTurnDraftsCount((current) => Math.max(current, 1))
    }
    pendingTranscriptAudioRef.current = null
    pendingTimestampsRef.current = null
    setTranscriptReviewPending(false)
    setTranscriptBufferRemaining(0)
  }

  async function completeActiveSlot(
    reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT',
    confirmUnanswered: boolean,
  ): Promise<void> {
    const currentTicket = ticketRef.current
    if (!currentTicket || !isStrictSlotTimersSection(currentTicket)) return
    const activeSlot = currentTicket.slotStates?.find(
      (slot) => slot.slotId === currentTicket.activeSlotId || slot.status === 'IN_PROGRESS',
    )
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
        const savedAnswer = await completeQuestion(true)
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
    recordingEpochRef.current += 1

    followUpAbortControllerRef.current?.abort()
    followUpAbortControllerRef.current = null
    followUpScopeRef.current = null
    setGeneratingFollowUp(false)
    sectionTransitionInFlightRef.current = true
    setBusy(true)
    setError('')
    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      await flushActiveWritingDraftBeforeTransition(currentTicket, true)
      if (recordingRef.current || pendingTranscriptAudioRef.current) {
        const savedAnswer = await completeQuestion(true)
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
      if (isSectionLockedError(sectionError)) {
        await syncTicketStateFromServer(currentTicket)
        return
      }
      if (isTicketLockedError(sectionError)) {
        lockWithReason('SERVER_LOCKED', errorMessage(sectionError))
        return
      }
      setError(errorMessage(sectionError))
      sectionTimeoutTriggeredRef.current = null
    } finally {
      sectionTransitionInFlightRef.current = false
      if (!submitInFlightRef.current) setBusy(false)
    }
  }

  async function submitExam(allowIncomplete = false): Promise<void> {
    if (
      !ticket ||
      submitInFlightRef.current ||
      examTerminatedRef.current ||
      screenRef.current === 'blocked' ||
      screenRef.current === 'submitted'
    ) {
      return
    }
    const isExamTerminated = () =>
      examTerminatedRef.current ||
      byodConflictRef.current ||
      sessionRevokedRef.current ||
      screenRef.current === 'blocked' ||
      screenRef.current === 'submitted'

    submitInFlightRef.current = true
    recordingEpochRef.current += 1
    setBusy(true)
    setError('')
    setNotice('Đang kiểm tra và nộp bài thi. Vui lòng giữ nguyên màn hình…')

    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      if (isExamTerminated()) {
        return
      }
      await flushActiveWritingDraftBeforeTransition(ticket, allowIncomplete, 'ticket')
      if (isExamTerminated()) {
        return
      }
      if (recordingRef.current || pendingTranscriptAudioRef.current) {
        await completeQuestion(true)
      }
      if (isExamTerminated()) {
        return
      }

      await flushPendingTurnDrafts(ticket, false)
      if (isExamTerminated()) {
        return
      }

      const [remainingTurnDrafts, remainingWritingDrafts] = await Promise.all([
        loadTicketTurnDrafts(ticket.id),
        loadTicketWritingDrafts(ticket.id),
      ])
      setPendingTurnDraftsCount(remainingTurnDrafts.length)
      if (remainingTurnDrafts.length > 0 || remainingWritingDrafts.length > 0) {
        throw new Error(
          'Bài làm vẫn còn dữ liệu đã lưu an toàn trên máy nhưng máy chủ chưa xác nhận. Hệ thống sẽ giữ nguyên bài và thử lại; vui lòng chưa tắt ứng dụng và báo Giám thị nếu cảnh báo kéo dài.',
        )
      }

      if (!allowIncomplete && completedMainIdsRef.current.length < ticket.questions.length) {
        const refreshedState = await apiClient.getTicketState(ticket.id)
        const serverMainCount = resolveCompletedMainQuestionIds(
          ticket.questions,
          refreshedState.followUps,
          refreshedState.submittedQuestionItemIds ?? submittedQuestionItemIdsRef.current,
        ).length
        if (serverMainCount < ticket.questions.length) {
          throw new Error('Chưa hoàn thành đủ toàn bộ câu hỏi chính.')
        }
      }

      await flushPendingAntiCheatLogs(ticket.id).catch(() => undefined)
      if (isExamTerminated()) {
        return
      }

      const response = await retryOnce(() => apiClient.submitExam(ticket.id, [], true))
      if (!submittedStatuses.has(response.status)) {
        throw new Error('Máy chủ chưa xác nhận trạng thái SUBMITTED.')
      }

      await clearTicketDrafts(ticket.id)
      await transitionToSubmitted(
        ticket.id,
        'Máy chủ đã xác nhận lưu bài an toàn. Không hiển thị điểm tại kiosk.',
      )
    } catch (submitError) {
      if (sessionRevokedRef.current) return
      try {
        const latestState = await apiClient.getTicketState(ticket.id)
        if (latestState.isSuspended === true) {
          lockWithReason('SERVER_LOCKED', 'Vé thi đang ở trạng thái đình chỉ hoặc đã chốt kiểm tra từ phòng thi.')
          return
        }
        if (submittedStatuses.has(latestState.status)) {
          await transitionToSubmitted(
            ticket.id,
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
          const latestState = await apiClient.getTicketState(ticket.id)
          if (latestState.isSuspended === true) {
            lockWithReason('SERVER_LOCKED', errorMessage(submitError))
            return
          }
          if (submittedStatuses.has(latestState.status)) {
            await transitionToSubmitted(ticket.id)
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
      setError(errorMessage(submitError))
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
        if (refreshedTicket.isSuspended === true || isDisciplinaryOrAuditedStatus(refreshedTicket.status)) {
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
        setNotice('Vé thi đã được mở khóa từ máy chủ. Vui lòng kiểm tra lại thiết bị và vào phòng chờ để tiếp tục.')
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
  const studentError = toStudentMessage(error)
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
          {activeStudentBanner || (screen === 'exam' && recordingEvidenceNotice) ? (
            <div className="banner-stack">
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

          {screen === 'sign-in' ? (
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

          {screen === 'pre-check' ? (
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
              checkInPhotoPolicy={ticket?.checkInPhotoPolicy}
              directCheckInVerificationStatus={ticket?.directCheckInVerificationStatus}
              photoSealed={Boolean(ticket?.examStartedAt && ticket.hasCheckInPhoto)}
              onUploadCheckInPhoto={handleUploadCheckInPhoto}
              onCameraUnavailable={handleCameraUnavailable}
              onCheckIn={handleCheckIn}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}

          {screen === 'lobby' && ticket ? (
            <LobbyScreen
              ticket={ticket}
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

          {screen === 'exam' && ticket && currentQuestion ? (
            <SectionAnnotationProvider key={JSON.stringify([ticket.id, ticket.activeSectionId])}>
              <PausedPlaybackContext.Provider value={sectionSession.paused}>
                <ExamScreen
                  recordedTake={activeTake}
                  hasPendingTake={(questionId, itemId) => Boolean(takes[buildTurnDraftKey(ticket.id, questionId, 0, itemId ?? null)]?.reviewing)}
                  onChooseTake={chooseTake}
                  onSendReview={() => void completeQuestion(false, true)}
                  writingTransition={switchingQuestion.current || sectionTransitionInFlightRef.current || submitInFlightRef.current}
                  onSelectQuestion={selectSectionQuestion}
                  ticket={ticket}
                  studentName={studentName}
                  studentCode={studentCode}
                  apiBaseUrl={runtimeInfo.apiBaseUrl}
                  question={currentQuestion}
                  questionIndex={questionIndex}
                  completedMainCount={completedMainIds.length}
                  completedMainIds={completedMainIds}
                  activeFollowUp={activeFollowUp}
                  generatingFollowUp={generatingFollowUp}
                  initialTranscript={initialTranscript}
                  transcript={transcriptDraft}
                  recording={recording}
                  recordingElapsedSeconds={recordingElapsedSeconds}
                  transcribing={transcribing}
                  busy={busy}
                  finalizingWriting={finalizingWriting}
                  blurCount={blurCount}
                  remainingSeconds={getExamRemainingSeconds(ticket, clockNow)}
                  examRemainingSeconds={getExamRemainingSeconds(ticket, clockNow)}
                  sectionRemainingSeconds={getSectionRemainingSeconds(ticket, clockNow)}
                  slotRemainingSeconds={getSlotRemainingSeconds(ticket, clockNow, currentQuestion.structureSlotId)}
                  isOnline={isOnline}
                  pendingTurnDraftsCount={pendingTurnDraftsCount}
                  transcriptReviewPending={transcriptReviewPending}
                  transcriptBufferRemaining={transcriptBufferRemaining}
                  recordingStream={recording ? streamRef.current : null}
                  onToggleRecording={handleToggleRecording}
                  activeQuestionItemId={activeQuestionItemId}
                  submittedQuestionItemIds={submittedQuestionItemIds}
                  submittedItemAnswers={submittedItemAnswers}
                  onSelectQuestionItem={handleSelectQuestionItem}
                  onSaveWritingLocal={saveWritingLocalDraft}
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
                      if (screenRef.current === 'exam') {
                        setError(
                          isAudioPlayLimitExceededError(playError)
                            ? 'Đã hết lượt nghe âm thanh cho bài này.'
                            : playError instanceof TypeError
                              ? 'Chưa xác nhận được lượt nghe. Vui lòng kiểm tra kết nối và nhấn nghe lại.'
                              : toStudentMessage(errorMessage(playError)),
                        )
                      }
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
                      const studentMessage = isAudioPlayLimitExceededError(commitError)
                        ? 'Đã hết lượt nghe âm thanh cho bài này.'
                        : commitError instanceof TypeError
                          ? 'Chưa xác nhận được lượt nghe. Vui lòng kiểm tra kết nối và nhấn nghe lại.'
                          : toStudentMessage(errorMessage(commitError))
                      if (screenRef.current === 'exam') {
                        setError(studentMessage)
                      }
                      throw new Error(studentMessage)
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
        <div className="section-modal-backdrop" role="presentation">
          <form className="section-modal" role="dialog" aria-modal="true" onSubmit={handleEmergencyExit}>
            <span className="practice-buffer-eyebrow">{t('Chỉ dành cho Cán bộ Khảo thí', 'Examination officers only')}</span>
            <h2>{t('Thoát Kiosk khẩn cấp', 'Emergency kiosk exit')}</h2>
            <p>
              {t('Hệ thống ghi nhận mọi lần cấp và sử dụng mã xác thực.', 'All code requests and uses are logged.')}
            </p>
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
