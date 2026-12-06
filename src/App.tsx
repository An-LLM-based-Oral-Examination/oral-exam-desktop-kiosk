import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useAntiCheatMonitor } from './hooks/useAntiCheatMonitor'
import { useKioskHeartbeat } from './hooks/useKioskHeartbeat'
import { useKioskRuntime } from './hooks/useKioskRuntime'
import { BlockedScreen } from './screens/BlockedScreen'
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
  describeByodConflict,
  isSectionLockedError,
  isSlotLockedError,
  isStaleDraftVersionError,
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
  loadPendingAntiCheatLogs,
  loadTicketTurnDrafts,
  savePendingAntiCheatLog,
  saveTurnDraft,
  saveWritingDraft,
} from './services/offline-draft'
import {
  executeTurnUploadAndSubmit,
  flushPendingAntiCheatLogsQueue,
  flushPendingTurnDraftsQueue,
} from './services/turn-sync'
import { createCachedMediaObjectUrl, ensurePrivateMediaCached } from './services/media-cache'
import type {
  ActiveFollowUpState,
  BlockReason,
  ScreenId,
} from './types/kiosk.types'
import type { AntiCheatSeverity } from './types/anti-cheat.types'
import type {
  ByodConflictCode,
  KioskHeartbeatResponse,
  OfficialExamTicketStateResponse,
  StudentWorkstationTicket,
} from './types/official-exam.types'
import type { SessionRevokedEvent } from './types/auth.types'
import { describeAudioGuardFailure, evaluateAudioCapture, isPromptEcho } from './utils/audio-guard'
import { REQUIRED_RECORDING_MIME_TYPE, supportsRequiredRecordingFormat } from './utils/audio-format'
import { retryOnce, sha256HexAndBase64 } from './utils/crypto'
import { errorMessage, isStudentRole, normalizeShiftStatus } from './utils/formatters'
import { resolveQuestionPolicy } from './utils/question-policy'
import {
  canRequestFollowUpForActiveSection,
  firstQuestionIndexForSection,
  getActiveSectionState,
  getExamDeadlineMs,
  getExamRemainingSeconds,
  getSectionRemainingSeconds,
  hasSectionRuntime,
  mergeSectionRuntime,
  resolveCompletedMainQuestionIds,
  resolveFirstUnsubmittedQuestionItemId,
} from './utils/section-runtime'
import { evaluateTranscriptEdit } from './utils/transcript-diff'

const stepperSteps: Array<{ id: ScreenId; label: string }> = [
  { id: 'sign-in', label: 'Đăng nhập' },
  { id: 'pre-check', label: 'Thiết bị' },
  { id: 'lobby', label: 'Phòng chờ' },
  { id: 'exam', label: 'Làm bài' },
]

const submittedStatuses = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED', 'LOCKED'])
const LIVE_MIC_WINDOW_MS = 4_000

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

function formatBlurWarningMessage(currentBlurCount: number, lockThreshold = 4): string {
  const safeThreshold = Math.max(2, lockThreshold)
  const maxAllowed = safeThreshold - 1
  const remaining = Math.max(0, safeThreshold - currentBlurCount)
  if (remaining <= 1) {
    return `Cảnh báo mất tiêu điểm cuối cùng (${currentBlurCount}/${maxAllowed}): Rời cửa sổ thêm 1 lần nữa hệ thống sẽ tự động khóa vé thi.`
  }
  return `Cảnh báo mất tiêu điểm (${currentBlurCount}/${maxAllowed}): Cửa sổ làm bài vừa mất tiêu điểm. Còn ${remaining} lần nữa (chạm lần thứ ${safeThreshold}) hệ thống sẽ tự động khóa vé.`
}

function getStepIndex(screen: ScreenId): number {
  if (screen === 'waiting-ticket') return 0
  if (screen === 'submitted') return stepperSteps.length
  const found = stepperSteps.findIndex((step) => step.id === screen)
  return found < 0 ? 0 : found
}

function resolvePendingFollowUpFromState(
  state: OfficialExamTicketStateResponse,
  ticket: StudentWorkstationTicket,
): ActiveFollowUpState | null {
  if (state.followUps.length === 0) return null

  const byQuestion = new Map<string, typeof state.followUps>()
  for (const item of state.followUps) {
    const list = byQuestion.get(item.questionId) ?? []
    list.push(item)
    byQuestion.set(item.questionId, list)
  }

  for (const [questionId, items] of byQuestion.entries()) {
    const question = ticket.questions.find((candidate) => candidate.questionId === questionId)
    if (!question) continue
    const policy = resolveQuestionPolicy(question, ticket)
    if (!policy.hasFollowUp || policy.maxFollowUpQuestions <= 0) continue
    const sorted = [...items].sort((a, b) => a.followUpIndex - b.followUpIndex)
    const latest = sorted[sorted.length - 1]
    if (
      latest &&
      latest.generatedFollowUpPrompt &&
      latest.followUpIndex < policy.maxFollowUpQuestions
    ) {
      return {
        questionId,
        parentSubmissionId: latest.submissionId,
        followUpIndex: latest.followUpIndex + 1,
        maxFollowUpQuestions: policy.maxFollowUpQuestions,
        prompt: latest.generatedFollowUpPrompt,
      }
    }
  }

  return null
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
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [securityWarning, setSecurityWarning] = useState('')
  const [error, setError] = useState('')
  const [microphoneReady, setMicrophoneReady] = useState(false)
  const [audioDevices, setAudioDevices] = useState<Array<{ deviceId: string; label: string }>>([])
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState('')
  const [testingMic, setTestingMic] = useState(false)
  const [micTestSeconds, setMicTestSeconds] = useState(0)
  const [micLevel, setMicLevel] = useState(0)
  const [speakerTestSeconds, setSpeakerTestSeconds] = useState(0)
  const [testingSpeaker, setTestingSpeaker] = useState(false)
  const [securitySnapshot, setSecuritySnapshot] = useState<KioskSecuritySnapshot | null>(null)
  const [scanningEnvironment, setScanningEnvironment] = useState(false)
  const [blurCount, setBlurCount] = useState(0)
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

  const activeQuestionItemIds = ticket?.questions[questionIndex]?.items?.map((item) => item.id).join('|') ?? ''

  useEffect(() => {
    const question = ticket?.questions[questionIndex]
    const submittedItems =
      submittedQuestionItemIdsRef.current.length > 0
        ? submittedQuestionItemIdsRef.current
        : (ticket?.submittedQuestionItemIds ?? [])
    setActiveQuestionItemId((current) =>
      resolveFirstUnsubmittedQuestionItemId(question, submittedItems, current),
    )
  }, [activeQuestionItemIds, questionIndex, ticket?.id, ticket?.questions])

  const streamRef = useRef<MediaStream | null>(null)
  const micTestRunIdRef = useRef(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const currentChunksRef = useRef<Blob[]>([])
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
  const blurCountRef = useRef(0)
  const lastBlurAtRef = useRef(0)
  const ticketRef = useRef<StudentWorkstationTicket | null>(null)
  const serverClockOffsetRef = useRef(0)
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
  const busyRef = useRef(false)
  const sessionRevokedRef = useRef(false)
  const recordingRef = useRef(false)
  const completeQuestionPromiseRef = useRef<Promise<{
    questionId: string
    followUpIndex: number
    rawVoiceTranscript: string
    finalTranscript: string
  } | null> | null>(null)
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

  function serverNow(): number {
    return Date.now() + serverClockOffsetRef.current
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
    streamRef.current?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    streamRef.current = null
    recorderRef.current = null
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
      setNotice('Đã đổi microphone. Vui lòng kiểm tra lại trước khi điểm danh.')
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

  const resetSessionState = useCallback(() => {
    micTestRunIdRef.current += 1
    speakerTestRunIdRef.current += 1
    stopMicrophone()
    stopSpeakerTest()
    apiClient.clearSession()
    ticketRef.current = null
    setTicket(null)
    completedMainIdsRef.current = []
    setCompletedMainIds([])
    submittedQuestionItemIdsRef.current = []
    setSubmittedQuestionItemIds([])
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
    lastBlurAtRef.current = 0
    setBlurCount(0)
    setMustChangePassword(false)
    setStudentName('')
    setPassword('')
    setNewPassword('')
    updateSecurityWarning('', null)
  }, [apiClient, stopMicrophone, stopSpeakerTest, updateSecurityWarning])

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
      setError(`${reasonPrefix}: ${event.message} Bản nháp cục bộ vẫn được giữ nguyên; vui lòng đăng nhập lại.`)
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
      setBlockReason(reason)
      setBlockDetail(message)
      screenRef.current = 'blocked'
      setScreen('blocked')
      setNotice('')
      updateSecurityWarning('', null)
      setError(message)
    },
    [stopMicrophone, updateSecurityWarning],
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
    [apiClient, stopMicrophone, updateSecurityWarning],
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
      if (submittedStatuses.has(currentTicket.status)) return
      if (eventType !== 'WINDOW_BLUR' && !examTerminatedRef.current && screenRef.current === 'exam') {
        const trimmedDetails = details.trim()
        const formattedDetails = /[.!?]$/.test(trimmedDetails)
          ? trimmedDetails
          : `${trimmedDetails}.`
        const hasCriticalBlurWarning =
          securityWarningSourceRef.current === 'blur' && blurCountRef.current >= 3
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
          const lockThreshold =
            typeof dto.lockThreshold === 'number' && dto.lockThreshold > 1 ? dto.lockThreshold : 4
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
                ? 'Vé thi đã bị khóa tự động do vượt quá 3 lần mất tiêu điểm. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này. Vui lòng báo Giám thị phòng thi.'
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
          setNotice('Mất kết nối tạm thời; sự kiện giám sát đã được lưu cục bộ để tự động đồng bộ.')
        }
      }
    },
    [apiClient, handleByodConflict, lockWithReason, updateSecurityWarning],
  )

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true)
      const currentTicket = ticketRef.current
      if (currentTicket && !submittedStatuses.has(currentTicket.status)) {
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
    void checkApiHealth()
      .then((response) => {
        if (!cancelled) setApiHealth(response.online ? 'online' : 'offline')
      })
      .catch(() => {
        if (!cancelled) setApiHealth('offline')
      })
    return () => {
      cancelled = true
    }
  }, [isOnline, runtimeInfo.apiBaseUrl, runtimeReady, screen])

  const getActiveScreen = useCallback((): ScreenId => screenRef.current, [])

  const registerBlur = useCallback(
    async (eventType: string): Promise<void> => {
      if (examTerminatedRef.current || getActiveScreen() !== 'exam') return
      const now = Date.now()
      if (now - lastBlurAtRef.current < 750) return
      lastBlurAtRef.current = now
      blurCountRef.current += 1
      const nextCount = blurCountRef.current
      setBlurCount(nextCount)
      if (nextCount > 3) {
        // Immediately halt recording/actions so slow or offline anti-cheat logging never opens a bypass window.
        examTerminatedRef.current = true
        stopMicrophone()
        updateSecurityWarning(
          'Đã vượt quá 3 lần mất tiêu điểm — đang niêm phong trạng thái khóa vé thi…',
          'blur',
        )
      } else {
        micLowNoticeActiveRef.current = false
        updateSecurityWarning(formatBlurWarningMessage(nextCount, 4), 'blur')
      }
      await appendAntiCheatLog(eventType, `Mất tiêu điểm lần ${nextCount}`, 'HIGH')
      const postLogScreen = getActiveScreen()
      if (postLogScreen === 'blocked' || postLogScreen === 'submitted' || sessionRevokedRef.current) {
        return
      }
      if (nextCount > 3) {
        lockWithReason(
          'ANTI_CHEAT',
          'Trạm thi đã bị đình chỉ do vượt quá 3 lần mất tiêu điểm. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này.',
        )
      }
    },
    [appendAntiCheatLog, getActiveScreen, lockWithReason, stopMicrophone, updateSecurityWarning],
  )

  useAntiCheatMonitor({
    active: screen === 'pre-check' || screen === 'lobby' || screen === 'exam',
    reportSecurityEvents: screen === 'lobby' || screen === 'exam',
    altTabTestMode: runtimeInfo.altTabTestMode,
    platform: runtimeInfo.platform,
    onWindowBlur: registerBlur,
    onSecurityEvent: appendAntiCheatLog,
    onSecuritySnapshot: setSecuritySnapshot,
    onAgentDisconnect: (message) => {
      if (examTerminatedRef.current || screenRef.current !== 'exam') return
      if (securityWarningSourceRef.current === 'blur' && blurCountRef.current >= 3) return
      micLowNoticeActiveRef.current = false
      void message
      updateSecurityWarning('Không thể xác minh môi trường thi. Vui lòng liên hệ Giám thị.', 'agent')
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
      const serverTime = Date.parse(response.serverUtcNow)
      if (Number.isFinite(serverTime)) {
        serverClockOffsetRef.current = serverTime - Date.now()
        setClockNow(serverTime)
      }
      const currentTicket = ticketRef.current
      if (
        currentTicket &&
        (response.sectionStates ||
          response.activeSectionId !== undefined ||
          response.examDeadlineUtc ||
          response.slotStates ||
          response.activeSlotId !== undefined)
      ) {
        setTicket(mergeSectionRuntime(currentTicket, response))
      }
      const hasCriticalBlurWarning =
        securityWarningSourceRef.current === 'blur' && blurCountRef.current >= 3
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
      if (!response.isLocked && !submittedStatuses.has(response.ticketStatus)) {
        void flushPendingAntiCheatLogs(response.ticketId).catch(() => undefined)
      }
    },
    onTerminate: (response: KioskHeartbeatResponse) => {
      if (submittedStatuses.has(response.ticketStatus) && response.ticketStatus !== 'LOCKED') {
        void transitionToSubmitted(response.ticketId)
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
    onUpgradeRequired: (message) => {
      stopMicrophone()
      lockWithReason('SERVER_LOCKED', message)
    },
  })

  const refreshSecuritySnapshot = useCallback(async () => {
    setScanningEnvironment(true)
    try {
      const snapshot = await window.kioskApi?.getSecuritySnapshot()
      if (snapshot) {
        setSecuritySnapshot(snapshot)
        syncClientDeviceId(snapshot.deviceId)
      }
    } finally {
      setScanningEnvironment(false)
    }
  }, [syncClientDeviceId])

  useEffect(() => {
    if (screen === 'pre-check') {
      void refreshSecuritySnapshot()
      void refreshAudioDevices().catch((deviceError: unknown) => {
        setError(errorMessage(deviceError))
      })
    }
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
    const intervalId = window.setInterval(() => setClockNow(serverNow()), 250)
    return () => window.clearInterval(intervalId)
  }, [screen])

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
    if (screen !== 'exam' || !ticket?.activeSlotId) return
    const slot = ticket.slotStates?.find((item) => item.slotId === ticket.activeSlotId || item.status === 'IN_PROGRESS')
    if (!slot?.deadlineUtc) return
    const intervalId = window.setInterval(() => {
      if (Date.parse(slot.deadlineUtc as string) <= serverNow() && !sectionTransitionInFlightRef.current) {
        window.clearInterval(intervalId)
        void completeActiveSlot('SLOT_TIMEOUT', true)
      }
    }, 250)
    return () => window.clearInterval(intervalId)
  }, [screen, ticket?.activeSlotId, ticket?.slotStates])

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
              stage: existingDraft.metadata.stage,
              objectKey: existingDraft.metadata.objectKey,
              sha256: existingDraft.metadata.sha256,
              sha256Base64: existingDraft.metadata.sha256Base64 ?? null,
              uploadAuthorization: existingDraft.metadata.uploadAuthorization ?? null,
              createdAt: existingDraft.metadata.createdAt,
              timestampsWhisper: existingDraft.metadata.timestampsWhisper ?? null,
            }
          : undefined,
      })
      const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
      setPendingTurnDraftsCount(remainingDrafts.length)
      return response
    } catch (turnError) {
      const remainingDrafts = await loadTicketTurnDrafts(currentTicket.id)
      setPendingTurnDraftsCount(remainingDrafts.length)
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
      await window.kioskApi?.enterAuthenticatedMode?.()
    } catch (loginError) {
      if (sessionRevokedRef.current) return
      const conflict = classifyByodConflict(loginError)
      if (conflict) {
        handleByodConflict(conflict, describeByodConflict(conflict))
        return
      }
      apiClient.clearSession()
      await window.kioskApi?.enterSignInMode?.().catch(() => undefined)
      setError(errorMessage(loginError))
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
      await window.kioskApi?.enterAuthenticatedMode?.()
    } catch (passwordError) {
      if (sessionRevokedRef.current) return
      apiClient.clearSession()
      await window.kioskApi?.enterSignInMode?.().catch(() => undefined)
      setError(errorMessage(passwordError))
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

  async function loadTicket(): Promise<'pre-check' | 'submitted' | 'blocked'> {
    const loadedTicket = await apiClient.getCurrentTicket()
    setTicket(loadedTicket)
    const serverTime = Date.parse(loadedTicket.serverTimeUtc)
    if (!Number.isFinite(serverTime)) throw new Error('Thời gian máy chủ trong vé thi không hợp lệ.')
    serverClockOffsetRef.current = serverTime - Date.now()
    setClockNow(serverTime)
    setCompletedMainIds([])
    completedMainIdsRef.current = []
    const initialSubmittedItemIds = loadedTicket.submittedQuestionItemIds ?? []
    submittedQuestionItemIdsRef.current = initialSubmittedItemIds
    setSubmittedQuestionItemIds(initialSubmittedItemIds)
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

    const initialBlurCount = typeof loadedTicket.violationCount === 'number' ? loadedTicket.violationCount : 0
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

    const localDrafts = await loadTicketTurnDrafts(loadedTicket.id)
    setPendingTurnDraftsCount(localDrafts.length)

    if (
      loadedTicket.status === 'LOCKED' ||
      (loadedTicket.isKioskLocked === true && !submittedStatuses.has(loadedTicket.status))
    ) {
      lockWithReason('SERVER_LOCKED', 'Vé thi đã bị khóa từ hệ thống. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.')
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
      setNotice(`Phát hiện ${localDrafts.length} lượt trả lời đã mã hóa cục bộ. Hệ thống sẽ tự động đồng bộ sau khi điểm danh.`)
    }

    return 'pre-check'
  }

  async function syncTicketStateFromServer(currentTicket: StudentWorkstationTicket): Promise<'lobby' | 'submitted' | 'blocked'> {
    const state = await apiClient.getTicketState(currentTicket.id)
    const serverTime = Date.parse(state.serverUtcNow)
    if (Number.isFinite(serverTime)) {
      serverClockOffsetRef.current = serverTime - Date.now()
      setClockNow(serverTime)
    }

    blurCountRef.current = state.violationCount
    setBlurCount(state.violationCount)

    if (state.isKioskLocked) {
      if (submittedStatuses.has(state.status) && state.status !== 'LOCKED') {
        examTerminatedRef.current = true
        await clearTicketDrafts(currentTicket.id)
        setPendingTurnDraftsCount(0)
        await window.kioskApi?.authorizeExitAfterSubmit()
        apiClient.clearSession()
        return 'submitted'
      }
      lockWithReason(
        'SERVER_LOCKED',
        'Vé thi đã bị khóa trên máy chủ. Không thể tiếp tục hoặc tự ý nộp bài từ màn hình này.',
      )
      return 'blocked'
    }

    examTerminatedRef.current = false
    const mergedTicket = mergeSectionRuntime(currentTicket, state)
    setTicket(mergedTicket)

    const mergedSubmittedItemIds = Array.from(
      new Set([
        ...(mergedTicket.submittedQuestionItemIds ?? []),
        ...(state.submittedQuestionItemIds ?? []),
      ]),
    )
    submittedQuestionItemIdsRef.current = mergedSubmittedItemIds
    setSubmittedQuestionItemIds(mergedSubmittedItemIds)

    const doneMainIds = resolveCompletedMainQuestionIds(
      mergedTicket.questions,
      state.followUps,
      mergedSubmittedItemIds,
    )
    completedMainIdsRef.current = doneMainIds
    setCompletedMainIds(doneMainIds)

    const pendingFollowUp = resolvePendingFollowUpFromState(
      state,
      mergedTicket,
    )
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
      const activeSectionId = mergedTicket.activeSectionId
      const nextIdx = mergedTicket.questions.findIndex(
        (q) => !doneMainIds.includes(q.questionId) && (!activeSectionId || q.sectionId === activeSectionId),
      )
      const targetIndex =
        nextIdx < 0
          ? firstQuestionIndexForSection(mergedTicket, activeSectionId)
          : nextIdx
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
      const decibelSamples: number[] = []
      const testStream = acquiredStream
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
        const elapsed = Math.min(MIC_TEST_DURATION_SECONDS, Math.floor((performance.now() - startedAt) / 1000))
        analyser.getByteTimeDomainData(samples)
        let sum = 0
        for (const sample of samples) {
          const normalized = (sample - 128) / 128
          sum += normalized * normalized
        }
        const rms = Math.sqrt(sum / samples.length)
        const decibel = rms > 0 ? Math.max(0, Math.min(100, Math.round(20 * Math.log10(rms) + 100))) : 0
        decibelSamples.push(decibel)
        setMicTestSeconds(elapsed)
        setMicLevel(decibel)
        if (elapsed < MIC_TEST_DURATION_SECONDS) {
          analyserFrameRef.current = requestAnimationFrame(tick)
        } else {
          analyserFrameRef.current = null
          const averageDecibel =
            decibelSamples.length === 0
              ? 0
              : decibelSamples.reduce((acc, value) => acc + value, 0) / decibelSamples.length
          const passingSamples = decibelSamples.filter((value) => value >= 60).length
          const passingRatio = decibelSamples.length === 0 ? 0 : passingSamples / decibelSamples.length
          const isReady = averageDecibel >= 60 && passingRatio >= 0.6
          setMicrophoneReady(isReady)
          setTestingMic(false)
          if (!isReady) {
            setError(`Mức micro trung bình ${Math.round(averageDecibel)} dB hoặc độ ổn định chưa đạt yêu cầu 60 dB.`)
          } else {
            setNotice(`Micro đạt trung bình ${Math.round(averageDecibel)} dB và ổn định trong ${MIC_TEST_DURATION_SECONDS} giây.`)
          }
          if (liveAudioContextRef.current === audioContext) {
            liveAudioContextRef.current = null
          }
          void audioContext.close().catch(() => undefined)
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

  async function handleCheckIn(): Promise<void> {
    if (!ticket || !microphoneReady) {
      setError('Cần hoàn tất kiểm tra micro trước khi điểm danh.')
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
          setNotice('Còn bản nháp cục bộ chưa đồng bộ hết; hệ thống sẽ thử lại khi nộp bài.')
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
        setNotice('Đã điểm danh thành công. Ca thi đang chờ mở hoặc chưa công bố bộ câu hỏi.')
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
      setError(errorMessage(checkInError))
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
        refreshedTicket.status === 'LOCKED' ||
        (refreshedTicket.isKioskLocked === true && !submittedStatuses.has(refreshedTicket.status))
      ) {
        lockWithReason(
          'SERVER_LOCKED',
          'Vé thi đã bị khóa từ hệ thống. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.',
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
          setNotice('Còn bản nháp cục bộ chưa đồng bộ hết; hệ thống sẽ thử lại khi nộp bài.')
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
      (ticket.questions.length > 0 &&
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
        if (streamRef.current === stream) {
          streamRef.current = null
        }
        stopLiveLevelMonitor()
        const activeRecorder = recorderRef.current
        if (activeRecorder && activeRecorder.state === 'recording') {
          if (!activeRecorder.onstop) {
            activeRecorder.ondataavailable = null
            activeRecorder.onstop = () => {
              currentChunksRef.current = []
            }
          }
          try {
            activeRecorder.stop()
          } catch {
            // Ignore recorder stop errors on disconnected hardware.
          }
        }
        recorderRef.current = null
        recordingRef.current = false
        setRecording(false)
        if (ticketRef.current && !submittedStatuses.has(ticketRef.current.status)) {
          setError('Microphone bị ngắt kết nối đột ngột! Vui lòng kiểm tra lại thiết bị thu âm.')
          void appendAntiCheatLog('DEVICE_DISCONNECTION', 'Microphone bị ngắt kết nối trong giờ thi.', 'HIGH')
        }
      }
    })
  }

  async function beginQuestionRecording(): Promise<void> {
    if (!supportsRequiredRecordingFormat()) {
      setError('Thiết bị không hỗ trợ định dạng ghi âm WebM bắt buộc. Không thể bắt đầu ghi âm.')
      return
    }
    let stream = streamRef.current
    if (!hasLiveAudioTrack(stream)) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: selectedAudioConstraints() })
        streamRef.current = stream
      } catch (micError) {
        setError(errorMessage(micError))
        return
      }
    }
    try {
      attachTrackDisconnectWatcher(stream)
      const recorder = new MediaRecorder(stream, { mimeType: REQUIRED_RECORDING_MIME_TYPE })
      currentChunksRef.current = []
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) currentChunksRef.current.push(event.data)
      }
      recorderRef.current = recorder
      recorder.start(250)
      recordingStartedAtRef.current = performance.now()
      recordingPeakLevelRef.current = null
      startLiveLevelMonitor(stream)
      recordingRef.current = true
      setRecording(true)
      setQuestionStartedAt(serverNow())
    } catch (recordError) {
      recorderRef.current = null
      recordingRef.current = false
      setRecording(false)
      stopLiveLevelMonitor()
      setError(errorMessage(recordError))
    }
  }

  function stopQuestionRecording(): Promise<Blob> {
    stopLiveLevelMonitor()
    const recorder = recorderRef.current
    if (!recorder || recorder.state === 'inactive') {
      const blob = new Blob(currentChunksRef.current, { type: 'audio/webm' })
      currentChunksRef.current = []
      recorderRef.current = null
      recordingRef.current = false
      setRecording(false)
      return Promise.resolve(blob)
    }
    return new Promise((resolve) => {
      let settled = false
      let fallbackTimer: number | undefined
      const finalize = () => {
        if (settled) return
        settled = true
        if (fallbackTimer !== undefined) {
          window.clearTimeout(fallbackTimer)
        }
        const blob = new Blob(currentChunksRef.current, { type: 'audio/webm' })
        currentChunksRef.current = []
        recorderRef.current = null
        recordingRef.current = false
        setRecording(false)
        resolve(blob)
      }
      recorder.onstop = finalize
      recorder.onerror = finalize
      fallbackTimer = window.setTimeout(finalize, 2_000)
      try {
        recorder.stop()
      } catch {
        finalize()
      }
    })
  }

  async function startExam(): Promise<void> {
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
    if (
      examTerminatedRef.current ||
      screenRef.current !== 'exam' ||
      busy ||
      transcribing ||
      generatingFollowUp ||
      transcriptReviewPending ||
      submitInFlightRef.current ||
      completeQuestionPromiseRef.current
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

  async function completeQuestion(isAutoBufferFinalize = false): Promise<{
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
    if (transcriptReviewPending && !pendingTranscriptAudioRef.current) {
      setTranscriptReviewPending(false)
      setTranscriptBufferRemaining(0)
      return null
    }

    const run = (async () => {
      setBusy(true)
      setError('')
      try {
        let audio = pendingTranscriptAudioRef.current
        let rawVoiceTranscript = initialTranscriptRef.current
        let finalTranscript = transcriptDraftRef.current.trim()
        let timestampsWhisper = pendingTimestampsRef.current
        const questionPolicy = resolveQuestionPolicy(question, ticket)
        const isVoiceOnly = questionPolicy.inputMode === 'VoiceOnly'
        const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
        const currentFollowUpIndex = activeFollowUp ? activeFollowUp.followUpIndex : 0
        const currentParentId = activeFollowUp ? activeFollowUp.parentSubmissionId : null
        const currentPrompt = activeFollowUp ? activeFollowUp.prompt : null

        if (!audio) {
          const captureDurationMs =
            recordingStartedAtRef.current === null ? 0 : performance.now() - recordingStartedAtRef.current
          const capturePeakLevel = recordingPeakLevelRef.current
          audio = await stopQuestionRecording()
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
                stage: 'RECORDED',
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              audio,
            })
            const savedDrafts = await loadTicketTurnDrafts(ticket.id)
            setPendingTurnDraftsCount(savedDrafts.length)
          } catch {
            setNotice('Không thể lưu bản nháp cục bộ trước khi nhận diện; hệ thống vẫn tiếp tục xử lý trực tiếp.')
          }

          if (!isVoiceOnly) {
            setTranscribing(true)
            try {
              const hint = activeFollowUp
                ? `${question.title} ${activeFollowUp.prompt}`
                : `${question.title} ${question.content}`
              const transcription = await apiClient.transcribe(audio, hint, '')
              rawVoiceTranscript = transcription.text.trim()
              if (!isAutoBufferFinalize && isPromptEcho(rawVoiceTranscript, `${question.title} ${question.content}`)) {
                await deleteTurnDraft(draftKey).catch(() => undefined)
                setPendingTurnDraftsCount((current) => Math.max(0, current - 1))
                throw new Error(describeAudioGuardFailure('PROMPT_ECHO'))
              }
              finalTranscript = rawVoiceTranscript
              timestampsWhisper = transcription.timestampsJson ?? null
              pendingTimestampsRef.current = timestampsWhisper
            } finally {
              setTranscribing(false)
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
                objectKey: null,
                sha256: digestPair.hex,
                sha256Base64: digestPair.base64,
                uploadAuthorization: null,
                stage: 'RECORDED',
                createdAt: nowIso,
                updatedAt: new Date(serverNow()).toISOString(),
              },
              audio,
            }).catch(() => undefined)
          } else {
            rawVoiceTranscript = ''
            finalTranscript = ''
            timestampsWhisper = null
            pendingTimestampsRef.current = null
          }

          if (questionPolicy.inputMode === 'VoiceWithTranscriptEdit' && !submitInFlightRef.current) {
            pendingTranscriptAudioRef.current = audio
            const bufferSeconds = questionPolicy.transcriptBufferSeconds
            initialTranscriptRef.current = rawVoiceTranscript
            transcriptDraftRef.current = finalTranscript
            setInitialTranscript(rawVoiceTranscript)
            setTranscriptDraft(finalTranscript)
            lastValidTranscriptRef.current = finalTranscript
            setTranscriptReviewPending(true)
            setTranscriptBufferRemaining(bufferSeconds)
            setNotice(`Transcript đã sẵn sàng. Bạn có ${bufferSeconds} giây để rà soát thuật ngữ (tối đa 35%).`)
            return null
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

        setNotice('Đang tải audio lên kho lưu trữ và niêm phong SHA-256…')
        const answerResult = await uploadAndSubmitTurn(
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

        pendingTranscriptAudioRef.current = null
        pendingTimestampsRef.current = null
        setTranscriptReviewPending(false)
        setTranscriptBufferRemaining(0)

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

        const itemIndex = question.items?.findIndex((item) => item.id === activeQuestionItemId) ?? -1
        const nextUnsubmittedItem = question.items?.length
          ? [...question.items]
              .sort((left, right) => left.orderIndex - right.orderIndex)
              .find((item) => !updatedSubmittedItemIds.includes(item.id))
          : undefined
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

        if (currentFollowUpIndex === 0 && nextUnsubmittedItem) {
          setActiveQuestionItemId(nextUnsubmittedItem.id)
          const completedOrder = itemIndex >= 0 ? (question.items?.[itemIndex]?.orderIndex ?? itemIndex + 1) : 1
          setNotice(`Đã lưu câu ${completedOrder}. Tiếp tục câu ${nextUnsubmittedItem.orderIndex}.`)
          return { questionId: question.questionId, followUpIndex: currentFollowUpIndex, rawVoiceTranscript, finalTranscript }
        }

        // Check AI Follow-Up if enabled and allowed
        const sectionHasFollowUpTime = canRequestFollowUpForActiveSection(ticket, serverNow())
        if (answerResult.canRequestFollowUp && questionPolicy.hasFollowUp && sectionHasFollowUpTime) {
          setGeneratingFollowUp(true)
          setNotice('Đang tạo câu hỏi phụ từ AI…')
          try {
            const followUpResponse = await apiClient.requestNextFollowUp(ticket.id, answerResult.submissionId)
            if (submitInFlightRef.current) {
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
            if (followUpResponse.hasMoreFollowUp && followUpResponse.followUpPrompt) {
              setActiveFollowUp({
                questionId: question.questionId,
                parentSubmissionId: followUpResponse.parentSubmissionId,
                followUpIndex: followUpResponse.followUpIndex,
                maxFollowUpQuestions: followUpResponse.maxFollowUpQuestions,
                prompt: followUpResponse.followUpPrompt,
              })
              initialTranscriptRef.current = ''
              transcriptDraftRef.current = ''
              setInitialTranscript('')
              setTranscriptDraft('')
              lastValidTranscriptRef.current = ''
              setNotice(`Đã nhận câu hỏi phụ ${followUpResponse.followUpIndex}/${followUpResponse.maxFollowUpQuestions}. Nhấn nút Ghi âm hoặc phím Space khi bạn sẵn sàng trả lời.`)
              return {
                questionId: question.questionId,
                followUpIndex: currentFollowUpIndex,
                rawVoiceTranscript,
                finalTranscript,
              }
            }
          } catch (followUpError) {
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
          } finally {
            setGeneratingFollowUp(false)
          }
        }

        setActiveFollowUp(null)
        setActiveQuestionItemId(null)
        const nextUnansweredIndex = ticket.questions.findIndex(
          (q) => !updatedCompletedMainIds.includes(q.questionId)
            && (!ticket.activeSlotId || q.structureSlotId === ticket.activeSlotId),
        )
        if (nextUnansweredIndex < 0) {
          initialTranscriptRef.current = ''
          transcriptDraftRef.current = ''
          setInitialTranscript('')
          setTranscriptDraft('')
          setNotice(ticket.activeSlotId
            ? 'Đã hoàn thành các câu hỏi trong Slot hiện tại. Nhấn "Hoàn thành Slot" để tiếp tục.'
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
            if (submittedStatuses.has(latestState.status) && latestState.status !== 'LOCKED') {
              await transitionToSubmitted(ticket.id)
              return null
            }
            if (latestState.isKioskLocked || latestState.status === 'LOCKED') {
              lockWithReason('SERVER_LOCKED', errorMessage(questionError))
              return null
            }
          } catch {
            // Fall through to surface original error message
          }
        }
        if (!submitInFlightRef.current) {
          setError(errorMessage(questionError))
        }
        return null
      } finally {
        if (!submitInFlightRef.current) {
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

  async function playCachedExamMedia(objectKey: string): Promise<void> {
    const currentTicket = ticketRef.current
    if (!currentTicket) throw new Error('Không xác định được vé thi hiện tại.')
    const activeQuestion = currentTicket.questions[questionIndex]
    const targetSlotId =
      activeQuestion?.structureSlotId ??
      currentTicket.activeSlotId ??
      currentTicket.slotStates?.find((slot) => slot.status === 'IN_PROGRESS')?.slotId ??
      null
    if (!targetSlotId) throw new Error('Không xác định được Slot đang làm.')
    const counter = await apiClient.consumeSlotAudioPlay(currentTicket.id, targetSlotId)
    setTicket((current) =>
      current && current.id === currentTicket.id
        ? {
            ...current,
            slotStates: current.slotStates?.map((slot) =>
              slot.slotId === targetSlotId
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
    const objectUrl = await createCachedMediaObjectUrl(currentTicket.id, objectKey)
    try {
      const audio = new Audio(objectUrl)
      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve()
        audio.onerror = () => reject(new Error('Không phát được dữ liệu âm thanh đã tải.'))
        void audio.play().catch(reject)
      })
    } finally {
      URL.revokeObjectURL(objectUrl)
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
    if (!currentTicket || !question || !isWritingQuestion(question)) return
    const text = writtenAnswerText.trimEnd()
    const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
    if (local && local.contentHash === digest.hex) return
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    const serverVersion = Math.max(
      question.savedWritingDraft?.draftVersion ?? 0,
      lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
    )
    const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1
    await saveWritingDraft({
      ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
      writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
      contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
    })
  }

  async function saveWritingAnswer(writtenAnswerText: string, finalize: boolean): Promise<boolean> {
    const currentTicket = ticketRef.current
    const question = currentTicket?.questions[questionIndex]
    if (!currentTicket || !question || !isWritingQuestion(question)) return false
    const text = writtenAnswerText.trimEnd()
    const elapsed = questionStartedAt ? Math.max(1, Math.round((serverNow() - questionStartedAt) / 1000)) : 1
    const digest = await sha256HexAndBase64(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const draftKey = buildWritingDraftKey(currentTicket.id, question.questionId, activeQuestionItemId)
    latestWritingTextByKeyRef.current.set(draftKey, text)

    const persistLocalAndComputeVersion = async (): Promise<number> => {
      const local = await loadWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
      const serverVersion = Math.max(
        question.savedWritingDraft?.draftVersion ?? 0,
        lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? 0,
      )
      const draftVersion = Math.max(local?.draftVersion ?? 0, serverVersion) + 1
      await saveWritingDraft({
        ticketId: currentTicket.id, questionId: question.questionId, questionItemId: activeQuestionItemId,
        writtenAnswerText: text, draftVersion, timeSpentSeconds: elapsed,
        contentHash: digest.hex, updatedAt: new Date(serverNow()).toISOString(),
      })
      return draftVersion
    }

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

    if (!finalize) {
      if (writingSyncInFlightRef.current) {
        await writingSyncInFlightRef.current.catch(() => undefined)
      }
      if (lastSyncedWritingHashByKeyRef.current.get(draftKey) === digest.hex) {
        setNotice('Đã đồng bộ bản viết lên máy chủ.')
        return true
      }
      const draftVersion = await persistLocalAndComputeVersion()
      if (!isOnline) {
        setNotice('Đã lưu bản viết được mã hóa trên máy. Hệ thống sẽ đồng bộ khi có mạng.')
        return false
      }
      const syncPromise = (async () => {
        const saved = await saveWritingDraftWithStaleRetry(draftVersion)
        lastSyncedWritingHashByKeyRef.current.set(draftKey, digest.hex)
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, saved.draftVersion)
        setNotice('Đã đồng bộ bản viết lên máy chủ.')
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

    setFinalizingWriting(true)
    setBusy(true)
    try {
      if (writingSyncInFlightRef.current) {
        await writingSyncInFlightRef.current.catch(() => undefined)
      }
      const draftVersion = await persistLocalAndComputeVersion()
      if (!isOnline) {
        setNotice('Đã lưu bản viết được mã hóa trên máy. Hệ thống sẽ đồng bộ khi có mạng.')
        return false
      }
      let effectiveDraftVersion = lastSyncedWritingVersionByKeyRef.current.get(draftKey) ?? draftVersion
      if (lastSyncedWritingHashByKeyRef.current.get(draftKey) !== digest.hex) {
        const saved = await saveWritingDraftWithStaleRetry(draftVersion)
        effectiveDraftVersion = saved.draftVersion
        lastSyncedWritingHashByKeyRef.current.set(draftKey, digest.hex)
        lastSyncedWritingVersionByKeyRef.current.set(draftKey, saved.draftVersion)
      }
      await apiClient.submitQuestionAnswer(currentTicket.id, question.questionId, {
        followUpIndex: 0, parentSubmissionId: null, questionItemId: activeQuestionItemId,
        audioObjectKey: null, audioHashSha256: null, initialVoiceTranscript: null,
        transcriptWhisper: '', timestampsWhisper: null, timeSpentSeconds: elapsed,
        isManuallyEdited: false, writtenAnswerText: text, draftVersion: effectiveDraftVersion,
      })
      await deleteWritingDraft(currentTicket.id, question.questionId, activeQuestionItemId)
      lastSyncedWritingHashByKeyRef.current.delete(draftKey)
      lastSyncedWritingVersionByKeyRef.current.delete(draftKey)
      latestWritingTextByKeyRef.current.delete(draftKey)

      const updatedSubmittedItemIds =
        activeQuestionItemId && !submittedQuestionItemIdsRef.current.includes(activeQuestionItemId)
          ? [...submittedQuestionItemIdsRef.current, activeQuestionItemId]
          : submittedQuestionItemIdsRef.current
      if (updatedSubmittedItemIds !== submittedQuestionItemIdsRef.current) {
        submittedQuestionItemIdsRef.current = updatedSubmittedItemIds
        setSubmittedQuestionItemIds(updatedSubmittedItemIds)
      }
      const nextUnsubmittedItem = question.items?.length
        ? [...question.items]
            .sort((left, right) => left.orderIndex - right.orderIndex)
            .find((item) => !updatedSubmittedItemIds.includes(item.id))
        : undefined
      if (nextUnsubmittedItem) {
        setActiveQuestionItemId(nextUnsubmittedItem.id)
        setNotice(`Đã lưu bài viết. Tiếp tục câu ${nextUnsubmittedItem.orderIndex}.`)
        return true
      }

      const completed = completedMainIdsRef.current.includes(question.questionId)
        ? completedMainIdsRef.current
        : [...completedMainIdsRef.current, question.questionId]
      completedMainIdsRef.current = completed
      setCompletedMainIds(completed)
      const next = currentTicket.questions.findIndex(
        (candidate) =>
          !completed.includes(candidate.questionId) &&
          (!currentTicket.activeSlotId || candidate.structureSlotId === currentTicket.activeSlotId),
      )
      if (next >= 0) setQuestionIndex(next)
      else {
        setNotice(
          currentTicket.activeSlotId
            ? 'Đã hoàn thành các câu hỏi trong Slot hiện tại. Nhấn "Hoàn thành Slot" để tiếp tục.'
            : 'Đã hoàn thành toàn bộ câu hỏi. Bạn có thể nộp bài.',
        )
      }
      return true
    } catch (writingError) {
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
  ): Promise<void> {
    if (writingSyncInFlightRef.current) {
      await writingSyncInFlightRef.current.catch(() => undefined)
    }
    const activeQuestion = currentTicket.questions[questionIndex]
    if (
      !activeQuestion ||
      !isWritingQuestion(activeQuestion) ||
      completedMainIdsRef.current.includes(activeQuestion.questionId)
    ) {
      return
    }
    const draftKey = buildWritingDraftKey(currentTicket.id, activeQuestion.questionId, activeQuestionItemId)
    const pendingText =
      latestWritingTextByKeyRef.current.get(draftKey) ??
      (await loadWritingDraft(currentTicket.id, activeQuestion.questionId, activeQuestionItemId))
        ?.writtenAnswerText ??
      ''
    if (!pendingText.trim()) return
    try {
      await saveWritingAnswer(pendingText, true)
    } catch (writingError) {
      if (ignoreLockErrors && (isSectionLockedError(writingError) || isSlotLockedError(writingError))) {
        setError('')
        return
      }
      throw writingError
    }
  }

  async function completeActiveSlot(
    reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT',
    confirmUnanswered: boolean,
  ): Promise<void> {
    const currentTicket = ticketRef.current
    const activeSlot = currentTicket?.slotStates?.find(
      (slot) => slot.slotId === currentTicket.activeSlotId || slot.status === 'IN_PROGRESS',
    )
    if (!currentTicket || !activeSlot || sectionTransitionInFlightRef.current) return
    sectionTransitionInFlightRef.current = true
    setBusy(true)
    let completeSectionAfterSlot = false
    try {
      await flushActiveWritingDraftBeforeTransition(currentTicket, true)
      if (recordingRef.current || pendingTranscriptAudioRef.current) await completeQuestion(true)
      const response = await apiClient.completeSlot(currentTicket.id, activeSlot.slotId, { reason, confirmUnanswered })
      const updatedTicket = {
        ...currentTicket, activeSlotId: response.activeSlotId, activeSectionId: response.activeSectionId,
        slotStates: response.slotStates, sectionStates: response.sectionStates,
      }
      setTicket(updatedTicket)
      setActiveQuestionItemId(null)
      setActiveFollowUp(null)
      if (response.activeSlotId) {
        const firstQuestionInNextSlot = updatedTicket.questions.findIndex(
          (candidate) => candidate.structureSlotId === response.activeSlotId
            && !completedMainIdsRef.current.includes(candidate.questionId),
        )
        if (firstQuestionInNextSlot >= 0) setQuestionIndex(firstQuestionInNextSlot)
      }
      completeSectionAfterSlot = response.allSlotsInSectionFinished
    } catch (slotError) {
      if (isSlotLockedError(slotError) || isSectionLockedError(slotError)) await syncTicketStateFromServer(currentTicket)
      else setError(errorMessage(slotError))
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

    sectionTransitionInFlightRef.current = true
    setBusy(true)
    setError('')
    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      await flushActiveWritingDraftBeforeTransition(currentTicket, true)
      if (recordingRef.current || pendingTranscriptAudioRef.current) {
        await completeQuestion(true)
      }
      await flushPendingTurnDrafts(currentTicket, false)

      const response = await apiClient.completeSection(currentTicket.id, activeSection.sectionId, {
        reason,
        confirmUnanswered,
      })
      const updatedTicket = mergeSectionRuntime(currentTicket, {
        activeSectionId: response.activeSectionId,
        sectionStates: response.sectionStates,
        activeSlotId: response.activeSlotId,
        activeSlotDeadlineUtc: response.activeSlotDeadlineUtc,
        activeSlotRemainingSeconds: response.activeSlotRemainingSeconds,
        slotStates: response.slotStates,
      })
      setTicket(updatedTicket)
      sectionTimeoutTriggeredRef.current = null

      if (response.allSectionsFinished) {
        await submitExamRef.current(true)
        return
      }

      const nextSectionId = response.nextSection?.sectionId ?? response.activeSectionId
      setQuestionIndex(firstQuestionIndexForSection(updatedTicket, nextSectionId))
      setActiveFollowUp(null)
      if (response.unusedSecondsCarriedOver > 0) {
        setNotice(`Đã cộng ${response.unusedSecondsCarriedOver} giây thời gian dư sang Phần tiếp theo.`)
      } else if (reason === 'SECTION_TIMEOUT') {
        setNotice('Phần vừa hết giờ đã được niêm phong. Hệ thống đã chuyển sang Phần tiếp theo.')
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
    setBusy(true)
    setError('')
    setNotice('Đang hoàn tất đồng bộ và nộp bài thi…')

    try {
      if (completeQuestionPromiseRef.current) {
        await completeQuestionPromiseRef.current
      }
      if (isExamTerminated()) {
        return
      }
      await flushActiveWritingDraftBeforeTransition(ticket, allowIncomplete)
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
          if (submittedStatuses.has(latestState.status) && latestState.status !== 'LOCKED') {
            await transitionToSubmitted(ticket.id)
            return
          }
          if (latestState.isKioskLocked || latestState.status === 'LOCKED') {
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
      if (submittedStatuses.has(state.status) && state.status !== 'LOCKED') {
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
        if (submittedStatuses.has(state.status) && state.status !== 'LOCKED') {
          await transitionToSubmitted(ticket.id, 'Bài thi đã được xác nhận lưu trên máy chủ.')
          return
        }
        const eoUnlockedAfterFlush =
          (state.deviceUnlockCount ?? 0) > previousUnlockCount ||
          ((state.deviceUnlockCount ?? 0) > 0 && !state.deviceId)
        if (
          !eoUnlockedAfterFlush &&
          (state.isKioskLocked ||
            state.status === 'LOCKED' ||
            remainingPending.length > 0 ||
            blockReason === 'ANTI_CHEAT' ||
            blurCountRef.current > 3)
        ) {
          setNotice(
            remainingPending.length > 0
              ? 'Còn sự kiện giám sát chưa đồng bộ lên máy chủ. Vui lòng giữ kết nối mạng và liên hệ Giám thị hoặc Cán bộ Khảo thí.'
              : 'Vé thi vẫn đang bị khóa trên máy chủ. Vui lòng tiếp tục liên hệ Giám thị hoặc Cán bộ Khảo thí.',
          )
          return
        }
      }

      if (!state.isKioskLocked && state.status !== 'LOCKED') {
        const refreshedTicket = await apiClient.getCurrentTicket()
        if (refreshedTicket.status === 'LOCKED') {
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
        setNotice('Vé thi đã được mở khóa từ máy chủ. Vui lòng kiểm tra thiết bị và điểm danh lại để tiếp tục.')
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
        lockWithReason('SERVER_LOCKED', errorMessage(exitError))
      } else {
        setError(errorMessage(exitError))
      }
    } finally {
      setEmergencyExitChallenge('')
      setEmergencyExitPending(false)
    }
  }

  const currentQuestion = ticket?.questions[questionIndex] ?? null
  const activeStepIndex = getStepIndex(screen)
  const showStepper = screen === 'pre-check' || screen === 'lobby'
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

  return (
    <div className="kiosk-app">
      <header className={`topbar ${screen === 'sign-in' ? 'is-auth' : ''}`}>
        <div className="brand-lockup" aria-label="Oral Exam Desktop Kiosk">
          <span className="brand-mark" aria-hidden="true">
            OE
          </span>
          <span className="brand-text">
            <strong>Oral Exam</strong>
            <small>Phòng thi vấn đáp</small>
          </span>
        </div>

        <div>
          {showStepper ? (
            <nav className="stepper" aria-label="Tiến trình vào thi">
              {stepperSteps.map((step, index) => {
                const isDone = index < activeStepIndex
                const isActive = index === activeStepIndex
                return (
                  <Fragment key={step.id}>
                    {index > 0 ? <span className="stepper-sep" aria-hidden="true" /> : null}
                    <span className={`stepper-item ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}`}>
                      <span className="stepper-dot" aria-hidden="true">
                        {isDone ? '✓' : index + 1}
                      </span>
                      <span>{step.label}</span>
                    </span>
                  </Fragment>
                )
              })}
            </nav>
          ) : null}
        </div>

        <div className="topbar-right">
          {studentName && screen !== 'sign-in' ? <span className="student-chip">{studentName}</span> : null}
          <span className="status-pill" role="status">
            <span className={`status-dot ${runtimeInfo.altTabTestMode ? 'is-test' : ''}`} aria-hidden="true" />
            {runtimeInfo.altTabTestMode
              ? 'Chế độ thử nghiệm'
              : runtimeInfo.isKioskMode
                ? 'Kiosk an toàn'
                : 'Cửa sổ dev'}
          </span>
          {screen === 'submitted' ? (
            <button className="btn btn-ghost" type="button" onClick={handleExit} disabled={isExitPending}>
              {isExitPending ? 'Đang đóng…' : 'Thoát'}
            </button>
          ) : null}
          {ticket && screen !== 'sign-in' && screen !== 'submitted' ? (
            <button
              className="btn btn-ghost"
              type="button"
              title="Chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị"
              aria-label="Thoát khẩn cấp — Chỉ dành cho Cán bộ Khảo thí"
              onClick={() => setShowEmergencyExit(true)}
            >
              Thoát khẩn cấp (Chỉ dành cho Cán bộ Khảo thí)
            </button>
          ) : null}
        </div>
      </header>

      <main className={`main-stage ${isCenteredStage ? 'is-centered' : ''} ${screen === 'sign-in' ? 'is-auth-stage' : ''}`}>
        <div className={`stage-container ${containerWidthClass}`}>
          {securityWarning || notice || error ? (
            <div className="banner-stack">
              {securityWarning ? (
                <div className="banner banner-warning" role="alert">
                  <span className="banner-badge" aria-hidden="true">
                    !
                  </span>
                  <span>{securityWarning}</span>
                </div>
              ) : null}
              {notice ? (
                <div className="banner banner-info" role="status">
                  <span className="banner-badge" aria-hidden="true">
                    i
                  </span>
                  <span>{notice}</span>
                </div>
              ) : null}
              {error ? (
                <div className="banner banner-error" role="alert">
                  <span className="banner-badge" aria-hidden="true">
                    !
                  </span>
                  <span>{error}</span>
                </div>
              ) : null}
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
              micTestSeconds={micTestSeconds}
              micLevel={micLevel}
              displayCount={runtimeInfo.displayCount}
              isKioskMode={runtimeInfo.isKioskMode}
              altTabTestMode={runtimeInfo.altTabTestMode}
              platform={runtimeInfo.platform}
              securitySnapshot={securitySnapshot}
              scanningEnvironment={scanningEnvironment}
              testingMic={testingMic}
              busy={busy}
              onTest={startMicrophoneTest}
              onSelectAudioDevice={handleSelectAudioDevice}
              onRescanEnvironment={refreshSecuritySnapshot}
              onCheckIn={handleCheckIn}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}

          {screen === 'lobby' && ticket ? (
            <LobbyScreen
              ticket={ticket}
              offlineDraftAvailable={pendingTurnDraftsCount > 0 || completedMainIds.length > 0}
              hasCompleteDraft={
                ticket.questions.length > 0 &&
                completedMainIds.length >= ticket.questions.length &&
                !activeFollowUp &&
                pendingTurnDraftsCount === 0
              }
              refreshingTicket={refreshingLobbyTicket}
              mediaCacheState={mediaCacheState}
              onStart={startExam}
              onResumeSubmit={() => submitExam(false)}
              onRefreshTicket={refreshLobbyTicket}
              onRetryMediaCache={() => {
                setError('')
                setMediaCacheRetryToken((current) => current + 1)
              }}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}

          {screen === 'exam' && ticket && currentQuestion ? (
            <ExamScreen
              ticket={ticket}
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
              slotRemainingSeconds={(() => {
                const slot = ticket.slotStates?.find((item) => item.slotId === ticket.activeSlotId || item.status === 'IN_PROGRESS')
                if (!slot) return null
                if (slot.deadlineUtc) return Math.max(0, Math.floor((Date.parse(slot.deadlineUtc) - clockNow) / 1000))
                return slot.remainingSeconds
              })()}
              isOnline={isOnline}
              pendingTurnDraftsCount={pendingTurnDraftsCount}
              transcriptReviewPending={transcriptReviewPending}
              transcriptBufferRemaining={transcriptBufferRemaining}
              onToggleRecording={handleToggleRecording}
              activeQuestionItemId={activeQuestionItemId}
              onSelectQuestionItem={setActiveQuestionItemId}
              onSaveWritingLocal={saveWritingLocalDraft}
              onSaveWriting={saveWritingAnswer}
              onWritingTextChange={handleWritingTextChange}
              onPlayMedia={playCachedExamMedia}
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
            />
          ) : null}

          {screen === 'submitted' ? (
            <SubmittedScreen isExitPending={isExitPending} onExit={handleExit} />
          ) : null}

          {screen === 'blocked' ? (
            <BlockedScreen
              blurCount={blurCount}
              reason={blockReason}
              detailMessage={blockDetail}
              checkingStatus={checkingBlockStatus}
              onCheckStatus={handleCheckBlockedStatus}
              onReturnToSignIn={handleReturnToSignInFromBlocked}
            />
          ) : null}
        </div>
      </main>
      {showEmergencyExit ? (
        <div className="section-modal-backdrop" role="presentation">
          <form className="section-modal" role="dialog" aria-modal="true" onSubmit={handleEmergencyExit}>
            <span className="practice-buffer-eyebrow">Chỉ dành cho Cán bộ Khảo thí</span>
            <h2>Thoát Kiosk khẩn cấp</h2>
            <p>
              Chức năng này chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị. Nhập mã xác thực dùng một
              lần do Cán bộ Khảo thí cấp — mọi lần cấp và sử dụng đều được hệ thống ghi kiểm toán.
            </p>
            <label htmlFor="emergency-exit-challenge">Challenge xác thực</label>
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
                Hủy
              </button>
              <button className="btn btn-danger" type="submit" disabled={emergencyExitPending || !emergencyExitChallenge.trim()}>
                {emergencyExitPending ? 'Đang xác thực…' : 'Xác thực và thoát'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

export default App
const MIC_TEST_DURATION_SECONDS = 5
const SPEAKER_TEST_DURATION_SECONDS = 5
