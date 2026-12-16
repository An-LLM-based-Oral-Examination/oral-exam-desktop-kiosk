import { useEffect, useMemo, useRef, useState } from 'react'
import { QuestionStimulusPanel } from '../components/QuestionStimulusPanel'
import { TtsFormattedText } from '../components/TtsFormattedText'
import { QuestionMediaPanel } from '../components/QuestionMediaPanel'
import { VoiceAnswerPanel } from '../components/VoiceAnswerPanel'
import { WritingAnswerPanel } from '../components/WritingAnswerPanel'
import { loadWritingDraft } from '../services/offline-draft'
import type { ActiveFollowUpState } from '../types/kiosk.types'
import type { KioskQuestionItem, StudentWorkstationTicket } from '../types/official-exam.types'
import { ExamOutline } from '../components/ExamOutline'
import { ExamSessionInfo } from '../components/ExamSessionInfo'
import { ExamWorkSurfaces } from '../components/ExamWorkSurfaces'
import { useExamDialogFocus } from '../hooks/useExamDialogFocus'
import { parseClozeSegments } from '../utils/archetype-formatting'
import { resolveEffectiveSlotMaxAudioPlays } from '../utils/audio-playback'
import { parseRoleplayCueCardConfig } from '../utils/authoring-config'
import { resolveQuestionImageUrl } from '../utils/question-image'
import { resolveQuestionPolicy } from '../utils/question-policy'
import { requiresSectionAdvanceConfirmation } from '../utils/section-runtime'
import { evaluateTranscriptEdit } from '../utils/transcript-diff'

export const WRITING_LOCAL_DEBOUNCE_MS = 3_000
export const WRITING_SERVER_SYNC_INTERVAL_MS = 45_000
const EMPTY_SUBMITTED_ITEM_IDS: string[] = []
const QUESTION_KIND_LABELS: Record<string, string> = {
  ORAL_STANDARD: 'Vấn đáp',
  STIMULUS_MULTI_ORAL: 'Phân tích ngữ liệu',
  ORAL_CLOZE_READ_ALOUD: 'Đọc và hoàn thành',
  ORAL_REPRODUCTION: 'Thuật lại nội dung',
  AI_ROLEPLAY: 'Đóng vai tình huống (Role-Play)',
  AUDIO_PROMPT_ORAL: 'Nghe và trả lời',
  TEXT_WRITING: 'Bài viết',
}

interface ExamScreenProps {
  ticket: StudentWorkstationTicket
  studentName?: string
  studentCode?: string
  apiBaseUrl?: string
  question: StudentWorkstationTicket['questions'][number]
  questionIndex: number
  completedMainCount: number
  completedMainIds?: string[]
  activeFollowUp: ActiveFollowUpState | null
  generatingFollowUp: boolean
  initialTranscript: string
  transcript: string
  recording: boolean
  recordingElapsedSeconds: number
  transcribing: boolean
  busy: boolean
  finalizingWriting?: boolean
  blurCount: number
  remainingSeconds: number
  examRemainingSeconds?: number
  sectionRemainingSeconds?: number
  slotRemainingSeconds?: number | null
  isOnline?: boolean
  pendingTurnDraftsCount?: number
  recordingEvidenceNotice?: string
  transcriptReviewPending: boolean
  transcriptBufferRemaining: number
  activeQuestionItemId?: string | null
  submittedQuestionItemIds?: string[]
  submittedItemAnswers?: Record<string, string>
  onToggleRecording: () => void
  onTranscript: (value: string) => void
  onRestoreOriginalTranscript: () => void
  onComplete: () => Promise<void>
  onSubmit: (allowIncomplete?: boolean) => Promise<void>
  onAdvanceSection?: (confirmUnanswered: boolean) => Promise<void>
  onSelectQuestionItem?: (questionItemId: string) => void
  onSaveWritingLocal?: (text: string) => Promise<void>
  onSaveWriting?: (text: string, finalize: boolean) => Promise<boolean | void>
  onWritingTextChange?: (text: string) => void
  onPlayMedia?: (objectKey: string) => Promise<void>
  onPlayItemAudio?: (item: KioskQuestionItem) => Promise<void>
  onAdvanceSlot?: (confirmUnanswered: boolean) => Promise<void>
  onEmergencyExit: () => void
}

function formatRecordingTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function ExamScreen({
  ticket,
  studentName = '',
  studentCode = '',
  apiBaseUrl,
  question,
  questionIndex,
  completedMainCount,
  completedMainIds = [],
  activeFollowUp,
  generatingFollowUp,
  initialTranscript,
  transcript,
  recording,
  recordingElapsedSeconds,
  transcribing,
  busy,
  finalizingWriting = false,
  remainingSeconds,
  examRemainingSeconds = remainingSeconds,
  sectionRemainingSeconds = remainingSeconds,
  slotRemainingSeconds = null,
  isOnline = true,
  pendingTurnDraftsCount = 0,
  recordingEvidenceNotice = '',
  transcriptReviewPending,
  transcriptBufferRemaining,
  activeQuestionItemId = null,
  submittedQuestionItemIds = EMPTY_SUBMITTED_ITEM_IDS,
  submittedItemAnswers = {},
  onToggleRecording,
  onTranscript,
  onRestoreOriginalTranscript,
  onComplete,
  onSubmit,
  onAdvanceSection,
  onSelectQuestionItem,
  onSaveWritingLocal,
  onSaveWriting,
  onWritingTextChange,
  onPlayMedia,
  onPlayItemAudio,
  onAdvanceSlot,
  onEmergencyExit,
}: ExamScreenProps) {
  const totalQuestions = ticket.questions.length
  const allMainCompleted = completedMainCount >= totalQuestions && !activeFollowUp && !generatingFollowUp
  const questionPolicy = resolveQuestionPolicy(question, ticket)
  const isWriting = question.gradingMode === 'TEXT_RUBRIC' || question.archetypeCode === 'TEXT_WRITING'
  const hasAudioPrompt = Boolean(question.audioObjectKey && onPlayMedia)
  const hasSubItems = Boolean(question.items?.length)
  const hasStimulusPanel =
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' ||
    question.archetypeCode === 'AUDIO_PROMPT_ORAL' ||
    hasSubItems ||
    hasAudioPrompt
  const activeSubItem = hasSubItems
    ? (question.items?.find((item) => item.id === activeQuestionItemId) ?? question.items?.[0] ?? null)
    : null
  const submittedItemIds = useMemo(
    () => new Set(submittedQuestionItemIds),
    [submittedQuestionItemIds],
  )
  const allQuestionItemsCompleted = Boolean(
    hasSubItems && question.items?.every((item) => submittedItemIds.has(item.id)),
  )
  const currentQuestionCompleted = !activeFollowUp && completedMainIds.includes(question.questionId)
  const answerInteractionCompleted = !activeFollowUp && !generatingFollowUp &&
    (currentQuestionCompleted || allQuestionItemsCompleted)
  const itemSelectionBusy = busy || recording || transcribing || generatingFollowUp || transcriptReviewPending
  const [writingText, setWritingText] = useState(question.savedWritingDraft?.writtenAnswerText ?? '')
  const writingRecoveryKey = JSON.stringify([ticket.id, question.questionId, activeQuestionItemId])
  const [writingRecovery, setWritingRecovery] = useState<{ key: string; status: 'loading' | 'ready' | 'error' } | null>(null)
  const [writingRecoveryAttempt, setWritingRecoveryAttempt] = useState(0)
  const writingRecoveryPending = isWriting && !currentQuestionCompleted &&
    (writingRecovery?.key !== writingRecoveryKey || writingRecovery.status === 'loading')
  const writingRecoveryFailed = isWriting && !currentQuestionCompleted &&
    writingRecovery?.key === writingRecoveryKey && writingRecovery.status === 'error'
  const writingRecoveryBlocked = writingRecoveryPending || writingRecoveryFailed
  const [writingStatus, setWritingStatus] = useState<'local' | 'syncing' | 'synced'>(
    question.savedWritingDraft ? 'synced' : 'local',
  )
  const writingTextRef = useRef(writingText)
  const lastLocalSavedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const lastServerSyncedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const onSaveWritingLocalRef = useRef(onSaveWritingLocal)
  const onSaveWritingRef = useRef(onSaveWriting)
  const onWritingTextChangeRef = useRef(onWritingTextChange)
  const [playingMedia, setPlayingMedia] = useState(false)
  const [playingItemAudioId, setPlayingItemAudioId] = useState<string | null>(null)
  const [itemAudioErrors, setItemAudioErrors] = useState<Record<string, string>>({})
  const [revealedFallbackItemIds, setRevealedFallbackItemIds] = useState<Record<string, boolean>>({})
  const [notepadBySlot, setNotepadBySlot] = useState<Record<string, string>>({})
  const [notepadOpen, setNotepadOpen] = useState(false)

  const notepadSlotKey = question.structureSlotId ?? question.questionId
  const notepadValue = notepadBySlot[notepadSlotKey] ?? ''

  useEffect(() => {
    setNotepadBySlot({})
    setNotepadOpen(false)
  }, [ticket.id])

  useEffect(() => {
    setPlayingItemAudioId(null)
    setItemAudioErrors({})
    setRevealedFallbackItemIds({})
  }, [ticket.id, question.questionId])

  const revealedFallbackSet = useMemo(
    () => new Set(Object.keys(revealedFallbackItemIds).filter((id) => revealedFallbackItemIds[id])),
    [revealedFallbackItemIds],
  )

  const activeSlotState =
    ticket.slotStates?.find((slot) => slot.slotId === (question.structureSlotId ?? ticket.activeSlotId)) ??
    (ticket.activeSlotId ? ticket.slotStates?.find((slot) => slot.slotId === ticket.activeSlotId) : undefined)
  const effectiveMaxAudioPlays = resolveEffectiveSlotMaxAudioPlays(activeSlotState, question)
  const effectiveAudioPlayCount = activeSlotState?.audioPlayCount ?? 0
  const effectiveRemainingAudioPlays =
    effectiveMaxAudioPlays !== null
      ? (activeSlotState?.remainingAudioPlays ?? Math.max(0, effectiveMaxAudioPlays - effectiveAudioPlayCount))
      : null

  const configuredPrepSeconds =
    !isWriting && typeof question.prepSeconds === 'number' && Number.isFinite(question.prepSeconds) && question.prepSeconds > 0
      ? Math.floor(question.prepSeconds)
      : 0
  const prepScopeKey = `${ticket.id}:${question.structureSlotId ?? ''}:${question.questionId}`
  const [prepState, setPrepState] = useState<{
    scopeKey: string
    remainingSeconds: number
    completed: boolean
  }>(() => ({
    scopeKey: prepScopeKey,
    remainingSeconds: configuredPrepSeconds,
    completed: configuredPrepSeconds <= 0 || currentQuestionCompleted || allQuestionItemsCompleted,
  }))
  const prepIntervalRef = useRef<number | null>(null)

  useEffect(() => {
    if (prepIntervalRef.current !== null) {
      window.clearInterval(prepIntervalRef.current)
      prepIntervalRef.current = null
    }
    if (configuredPrepSeconds <= 0 || currentQuestionCompleted || allQuestionItemsCompleted) {
      setPrepState({ scopeKey: prepScopeKey, remainingSeconds: 0, completed: true })
      return
    }
    setPrepState({ scopeKey: prepScopeKey, remainingSeconds: configuredPrepSeconds, completed: false })
    const intervalId = window.setInterval(() => {
      setPrepState((current) => {
        if (current.scopeKey !== prepScopeKey || current.completed) return current
        if (current.remainingSeconds <= 1) {
          if (prepIntervalRef.current === intervalId) {
            window.clearInterval(intervalId)
            prepIntervalRef.current = null
          }
          return { scopeKey: prepScopeKey, remainingSeconds: 0, completed: true }
        }
        return {
          scopeKey: prepScopeKey,
          remainingSeconds: current.remainingSeconds - 1,
          completed: false,
        }
      })
    }, 1_000)
    prepIntervalRef.current = intervalId
    return () => {
      window.clearInterval(intervalId)
      if (prepIntervalRef.current === intervalId) {
        prepIntervalRef.current = null
      }
    }
  }, [prepScopeKey, configuredPrepSeconds, currentQuestionCompleted, allQuestionItemsCompleted])

  const effectivePrepRemaining =
    prepState.scopeKey === prepScopeKey ? prepState.remainingSeconds : configuredPrepSeconds
  const isPrepCompleted =
    configuredPrepSeconds <= 0 ||
    Boolean(activeFollowUp) ||
    answerInteractionCompleted ||
    recording ||
    transcribing ||
    transcriptReviewPending ||
    (prepState.scopeKey === prepScopeKey && (prepState.completed || prepState.remainingSeconds <= 0))
  const isPrepActive = configuredPrepSeconds > 0 && !isPrepCompleted && effectivePrepRemaining > 0

  const handleSkipPrep = () => {
    if (prepIntervalRef.current !== null) {
      window.clearInterval(prepIntervalRef.current)
      prepIntervalRef.current = null
    }
    setPrepState({ scopeKey: prepScopeKey, remainingSeconds: 0, completed: true })
  }

  const handleToggleRecordingWithPrep = () => {
    if (isPrepActive && !recording) {
      handleSkipPrep()
    }
    onToggleRecording()
  }

  const isAudioPromptOral = question.archetypeCode === 'AUDIO_PROMPT_ORAL'
  const isClozeReadAloud = question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
  const isOralReproduction = question.archetypeCode === 'ORAL_REPRODUCTION'
  const isAiRoleplay = question.archetypeCode === 'AI_ROLEPLAY'
  const isStimulusHiddenAfterPrep =
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' &&
    question.keepStimulusVisible === false &&
    ((configuredPrepSeconds > 0 && !isPrepActive) ||
      recording ||
      answerInteractionCompleted ||
      submittedItemIds.size > 0)
  const hideItemPromptByDefault = isAudioPromptOral && question.keepStimulusVisible === false
  const clozeSegments = useMemo(
    () => (isClozeReadAloud ? parseClozeSegments(question.content) : []),
    [isClozeReadAloud, question.content],
  )
  const roleplayConfig = useMemo(
    () => (isAiRoleplay ? parseRoleplayCueCardConfig(question.authoringConfigJson) : null),
    [isAiRoleplay, question.authoringConfigJson],
  )
  const roleplayHistory = useMemo(() => {
    if (!isAiRoleplay) return []
    return (ticket.followUps ?? [])
      .filter((entry) => entry.questionId === question.questionId)
      .sort((left, right) => left.followUpIndex - right.followUpIndex)
  }, [isAiRoleplay, question.questionId, ticket.followUps])
  const roleplayMaxFollowUps =
    activeFollowUp?.maxFollowUpQuestions ?? (questionPolicy.hasFollowUp ? questionPolicy.maxFollowUpQuestions : 0)
  const roleplayTotalTurns = 1 + roleplayMaxFollowUps
  const roleplayCurrentTurn = activeFollowUp ? activeFollowUp.followUpIndex + 1 : 1

  const handlePlayItemAudio = async (item: KioskQuestionItem) => {
    if (!onPlayItemAudio || playingItemAudioId !== null || playingMedia) return
    setPlayingItemAudioId(item.id)
    setItemAudioErrors((current) => {
      if (!(item.id in current)) return current
      const next = { ...current }
      delete next[item.id]
      return next
    })
    try {
      await onPlayItemAudio(item)
    } catch (audioError) {
      if (audioError instanceof Error && audioError.name === 'AbortError') return
      setItemAudioErrors((current) => ({
        ...current,
        [item.id]: 'Không phát được âm thanh câu hỏi. Bạn có thể thử nghe lại hoặc mở văn bản dự phòng.',
      }))
    } finally {
      setPlayingItemAudioId((current) => (current === item.id ? null : current))
    }
  }

  const handleRevealItemFallback = (itemId: string) => {
    setRevealedFallbackItemIds((current) => ({ ...current, [itemId]: true }))
  }

  useEffect(() => {
    onSaveWritingLocalRef.current = onSaveWritingLocal
  }, [onSaveWritingLocal])

  useEffect(() => {
    onSaveWritingRef.current = onSaveWriting
  }, [onSaveWriting])

  useEffect(() => {
    onWritingTextChangeRef.current = onWritingTextChange
  }, [onWritingTextChange])
  const allowsTranscriptEdit = questionPolicy.inputMode === 'VoiceWithTranscriptEdit'
  const hasSections = Boolean(ticket.sections?.length && ticket.sectionStates?.length)
  const activeSectionState = ticket.sectionStates?.find((state) => state.sectionId === ticket.activeSectionId)
    ?? ticket.sectionStates?.find((state) => state.status === 'IN_PROGRESS')
  const activeSectionQuestions = ticket.questions
    .filter((candidate) => candidate.sectionId === activeSectionState?.sectionId)
  const activeSlotQuestions = ticket.activeSlotId
    ? ticket.questions.filter((candidate) => candidate.structureSlotId === ticket.activeSlotId)
    : []
  const countUnansweredQuestions = (questions: typeof ticket.questions) => questions.reduce((count, candidate) => {
    if (candidate.items?.length) {
      return count + candidate.items.filter((item) => !submittedItemIds.has(item.id)).length
    }
    return count + (completedMainIds.includes(candidate.questionId) ? 0 : 1)
  }, 0)
  const unansweredInSection = activeSectionQuestions.reduce((count, candidate) => {
    if (candidate.items?.length) {
      return count + candidate.items.filter((item) => !submittedItemIds.has(item.id)).length
    }
    return count + (completedMainIds.includes(candidate.questionId) ? 0 : 1)
  }, 0)
  const unansweredInCurrentScope = ticket.activeSlotId
    ? countUnansweredQuestions(activeSlotQuestions)
    : unansweredInSection
  const [showAdvanceConfirm, setShowAdvanceConfirm] = useState(false)
  const [submitConfirmMode, setSubmitConfirmMode] = useState<'submit' | 'final-section' | null>(null)
  const [showWritingSubmitConfirm, setShowWritingSubmitConfirm] = useState(false)
  const screenRef = useRef<HTMLElement>(null)
  const confirmationOpen = showAdvanceConfirm || showWritingSubmitConfirm || submitConfirmMode !== null
  useExamDialogFocus(screenRef, confirmationOpen)
  const activeSectionDefinition = ticket.sections?.find(
    (section) => section.sectionId === activeSectionState?.sectionId,
  )
  const isFinalSection = Boolean(
    activeSectionState &&
      activeSectionState.sectionOrderIndex ===
        Math.max(...(ticket.sections?.map((section) => section.orderIndex) ?? [activeSectionState.sectionOrderIndex])),
  )
  const sectionTransitionBusy =
    writingRecoveryBlocked ||
    recording ||
    transcribing ||
    generatingFollowUp ||
    transcriptReviewPending ||
    (busy && !answerInteractionCompleted)
  const configuredSlotIndex = activeSectionDefinition?.slotIds?.indexOf(question.structureSlotId ?? '') ?? -1
  const slotOrder = ticket.slotStates?.find(
    (slot) => slot.slotId === (ticket.activeSlotId ?? question.structureSlotId),
  )?.slotOrderInSection ?? (configuredSlotIndex >= 0 ? configuredSlotIndex + 1 : undefined)
  const activeSectionSlots = ticket.slotStates?.filter(
    (slot) => slot.sectionId === ticket.activeSectionId,
  ) ?? []
  const isLastSlotInSection = Boolean(
    slotOrder && activeSectionSlots.length > 0 && slotOrder === Math.max(...activeSectionSlots.map((slot) => slot.slotOrderInSection)),
  )
  const advanceSlotLabel = isLastSlotInSection ? 'Hoàn thành Phần →' : 'Sang Bài kế tiếp →'

  const editEval =
    allowsTranscriptEdit && transcriptReviewPending
      ? evaluateTranscriptEdit(initialTranscript, transcript)
      : null
  const isEditExceeded = editEval?.isExceeded === true

  const safeBufferTotal = questionPolicy.transcriptBufferSeconds || 60
  const bufferProgressPercent = Math.max(0, Math.min(100, (transcriptBufferRemaining / safeBufferTotal) * 100))

  const canUseSpaceShortcut =
    !confirmationOpen &&
    !isWriting &&
    !allMainCompleted &&
    !answerInteractionCompleted &&
    !transcriptReviewPending &&
    !generatingFollowUp &&
    !busy &&
    !transcribing

  const savedWritingDraftText = question.savedWritingDraft?.writtenAnswerText ?? ''
  const savedWritingDraftVersion = question.savedWritingDraft?.draftVersion ?? 0
  const hasSavedWritingDraft = Boolean(question.savedWritingDraft)

  useEffect(() => {
    if (currentQuestionCompleted) return
    let cancelled = false
    const serverText = savedWritingDraftText
    const serverVersion = savedWritingDraftVersion
    writingTextRef.current = serverText
    lastLocalSavedTextRef.current = serverText
    lastServerSyncedTextRef.current = serverText
    setWritingText(serverText)
    setWritingStatus(hasSavedWritingDraft ? 'synced' : 'local')
    if (!isWriting) return
    setWritingRecovery({ key: writingRecoveryKey, status: 'loading' })
    void loadWritingDraft(ticket.id, question.questionId, activeQuestionItemId)
      .then((localDraft) => {
        if (cancelled) return
        if (localDraft && localDraft.draftVersion > serverVersion && localDraft.writtenAnswerText !== serverText) {
          writingTextRef.current = localDraft.writtenAnswerText
          lastLocalSavedTextRef.current = localDraft.writtenAnswerText
          setWritingText(localDraft.writtenAnswerText)
          setWritingStatus('local')
          onWritingTextChangeRef.current?.(localDraft.writtenAnswerText)
        } else {
          onWritingTextChangeRef.current?.(serverText)
        }
        setWritingRecovery({ key: writingRecoveryKey, status: 'ready' })
      })
      .catch(() => {
        if (!cancelled) setWritingRecovery({ key: writingRecoveryKey, status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [activeQuestionItemId, isWriting, question.questionId, ticket.id, currentQuestionCompleted, writingRecoveryAttempt])

  useEffect(() => {
    if (!isWriting || !onSaveWritingLocal || writingRecoveryBlocked || currentQuestionCompleted) return
    if (writingText === lastLocalSavedTextRef.current) return
    if (!writingText && !hasSavedWritingDraft) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const snapshot = writingTextRef.current
      if (snapshot === lastLocalSavedTextRef.current) return
      void onSaveWritingLocalRef.current?.(snapshot)
        .then(() => {
          if (cancelled) return
          lastLocalSavedTextRef.current = snapshot
          setWritingStatus((current) => (current === 'syncing' ? current : 'local'))
        })
        .catch(() => undefined)
    }, WRITING_LOCAL_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hasSavedWritingDraft, isWriting, question.questionId, writingText, writingRecoveryBlocked, currentQuestionCompleted])

  useEffect(() => {
    if (!isWriting || !onSaveWriting || !isOnline || writingRecoveryBlocked || currentQuestionCompleted) return
    let cancelled = false
    const timer = window.setInterval(() => {
      const snapshot = writingTextRef.current
      if (!snapshot.trim() && !hasSavedWritingDraft) return
      if (snapshot === lastServerSyncedTextRef.current) return
      setWritingStatus('syncing')
      void onSaveWritingRef.current?.(snapshot, false)
        .then((synced) => {
          if (cancelled) return
          lastLocalSavedTextRef.current = snapshot
          if (synced !== false) {
            lastServerSyncedTextRef.current = snapshot
            setWritingStatus('synced')
          } else {
            setWritingStatus('local')
          }
        })
        .catch(() => {
          if (!cancelled) setWritingStatus('local')
        })
    }, WRITING_SERVER_SYNC_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [hasSavedWritingDraft, isOnline, isWriting, question.questionId, writingRecoveryBlocked, currentQuestionCompleted])

  useEffect(() => {
    if (!isWriting || writingRecoveryBlocked || currentQuestionCompleted) return
    let cancelled = false
    const save = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        const snapshot = writingTextRef.current
        if (!isOnline) {
          void onSaveWritingLocalRef.current?.(snapshot)
            .then(() => {
              if (cancelled) return
              lastLocalSavedTextRef.current = snapshot
              setWritingStatus('local')
            })
            .catch(() => {
              if (!cancelled) setWritingStatus('local')
            })
          return
        }
        setWritingStatus('syncing')
        void onSaveWritingRef.current?.(snapshot, false)
          .then((synced) => {
            if (cancelled) return
            lastLocalSavedTextRef.current = snapshot
            if (synced !== false) {
              lastServerSyncedTextRef.current = snapshot
              setWritingStatus('synced')
            } else {
              setWritingStatus('local')
            }
          })
          .catch(() => {
            if (!cancelled) setWritingStatus('local')
          })
      }
    }
    window.addEventListener('keydown', save)
    return () => {
      cancelled = true
      window.removeEventListener('keydown', save)
    }
  }, [isOnline, isWriting, question.questionId, writingRecoveryBlocked, currentQuestionCompleted])

  useEffect(() => {
    if (!canUseSpaceShortcut) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return
      const target = event.target as HTMLElement | null
      if (target) {
        const tag = target.tagName
        if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || tag === 'BUTTON' || target.isContentEditable) {
          return
        }
      }
      event.preventDefault()
      handleToggleRecordingWithPrep()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canUseSpaceShortcut, isPrepActive, recording, onToggleRecording])

  const displayedImageQuestion = useMemo(() => {
    if (question.imageUrl) return question
    return ticket.questions.find((candidate) => {
      if (!candidate.imageUrl || !candidate.keepStimulusVisible) return false
      if (question.structureSlotId) return candidate.structureSlotId === question.structureSlotId
      return Boolean(question.sectionId && candidate.sectionId === question.sectionId)
    }) ?? null
  }, [question, ticket.questions])
  const resolvedImageUrl = resolveQuestionImageUrl(displayedImageQuestion?.imageUrl, apiBaseUrl)
  const keepImageForFollowUp = Boolean(displayedImageQuestion?.keepStimulusVisible)
  const hasQuestionImage =
    Boolean(resolvedImageUrl) && (!activeFollowUp || keepImageForFollowUp) && !isStimulusHiddenAfterPrep
  const [imageLoadFailed, setImageLoadFailed] = useState(false)

  useEffect(() => {
    setImageLoadFailed(false)
  }, [displayedImageQuestion?.questionId, resolvedImageUrl])

  useEffect(() => {
    if (!showAdvanceConfirm) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sectionTransitionBusy) setShowAdvanceConfirm(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [sectionTransitionBusy, showAdvanceConfirm])

  useEffect(() => {
    if (!showWritingSubmitConfirm) return
    if (currentQuestionCompleted) {
      setShowWritingSubmitConfirm(false)
      return
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !finalizingWriting) setShowWritingSubmitConfirm(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [busy, currentQuestionCompleted, finalizingWriting, showWritingSubmitConfirm])

  const requestSectionAdvance = () => {
    if (!onAdvanceSection || sectionTransitionBusy) return
    if (requiresSectionAdvanceConfirmation(unansweredInCurrentScope)) {
      setShowAdvanceConfirm(true)
      return
    }
    if (ticket.activeSlotId && onAdvanceSlot) {
      void onAdvanceSlot(false)
      return
    }
    if (isFinalSection) {
      setSubmitConfirmMode('final-section')
      return
    }
    void onAdvanceSection(false)
  }

  return (
    <section ref={screenRef} className={`practice-exam-shell ${isWriting ? 'is-writing-exam' : 'is-speaking-exam'}`} aria-label="Bài thi">
      <div className="exam-workspace">
        <ExamSessionInfo
          ticket={ticket}
          studentName={studentName}
          studentCode={studentCode}
          examRemainingSeconds={examRemainingSeconds}
          sectionRemainingSeconds={sectionRemainingSeconds}
          slotRemainingSeconds={slotRemainingSeconds}
          workLocation={<>
            {activeSectionState ? <span>Phần {activeSectionState.sectionOrderIndex}</span> : null}
            {slotOrder ? <span>Bài {slotOrder}</span> : null}
            <span>{activeFollowUp ? 'Câu hỏi phụ' : hasSubItems ? `Câu ${Math.max(0, question.items?.findIndex((item) => item.id === activeQuestionItemId) ?? 0) + 1}/${question.items?.length}` : 'Câu hỏi chính'}</span>
          </>}
          hasSections={hasSections}
          isOnline={isOnline}
          pendingTurnDraftsCount={pendingTurnDraftsCount}
          onEmergencyExit={onEmergencyExit}
        >
          {hasSections ? <ExamOutline ticket={ticket} question={question} questionIndex={questionIndex}
            activeQuestionItemId={activeQuestionItemId} sectionRemainingSeconds={sectionRemainingSeconds} /> : null}
        </ExamSessionInfo>
        <div className="exam-main-column" role="region" aria-label="Bài làm">

      {/* ─── Clean White Main Stage ─── */}
      <div className="practice-exam-body">
        {recordingEvidenceNotice ? <p className="recording-evidence-notice" role="status">{recordingEvidenceNotice}</p> : null}
        <ExamWorkSurfaces resizable={isWriting}>
        {/* Question Block */}
        <article id="exam-question-pane" className={`practice-question-section ${hasQuestionImage ? 'has-image' : ''}`}>
          <div className="exam-card-heading">
            <span className="exam-card-label"><span>01</span> ĐỀ BÀI</span>
            <span className={`exam-question-kind ${activeFollowUp ? 'is-followup' : ''}`}>
              {activeFollowUp ? 'Câu hỏi phụ' : QUESTION_KIND_LABELS[question.archetypeCode ?? ''] ?? (isWriting ? 'Bài viết' : 'Trả lời bằng giọng nói')}
            </span>
          </div>
          {isPrepActive ? (
            <div className="exam-prep-banner" role="region" aria-label="Thời gian chuẩn bị">
              <div className="exam-prep-copy">
                <span className="exam-prep-label">
                  {isClozeReadAloud ? 'Thời gian đọc thầm & chuẩn bị' : 'Thời gian chuẩn bị'}
                </span>
                <strong
                  className="exam-prep-timer"
                  role="timer"
                  aria-label="Thời gian chuẩn bị còn lại"
                >
                  {formatRecordingTimer(effectivePrepRemaining)}
                </strong>
              </div>
              <button
                type="button"
                className="btn btn-secondary exam-prep-skip-btn"
                onClick={handleSkipPrep}
              >
                Bắt đầu trả lời ngay
              </button>
            </div>
          ) : null}
          {isOralReproduction ? (
            <div className="exam-archetype-notice is-reproduction" role="note">
              Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính bằng lời nói.
            </div>
          ) : null}
          {isClozeReadAloud ? (
            <div className="exam-archetype-notice is-cloze" role="note">
              {isPrepActive
                ? 'Đọc thầm đoạn văn và chuẩn bị các từ còn thiếu. Khi sẵn sàng, nhấn Ghi âm để đọc to hoàn chỉnh cả đoạn.'
                : 'Đọc to toàn bộ đoạn văn và hoàn thành trực tiếp các chỗ trống bằng giọng nói.'}
            </div>
          ) : null}
          {hasQuestionImage && resolvedImageUrl ? (
            <QuestionMediaPanel
              imageKey={`${displayedImageQuestion?.questionId ?? question.questionId}:${resolvedImageUrl}`}
              imageUrl={resolvedImageUrl}
              imageDescription={displayedImageQuestion?.imageDescription}
              title={displayedImageQuestion?.title ?? question.title}
              failed={imageLoadFailed}
              onError={() => setImageLoadFailed(true)}
            />
          ) : null}

          <div
            className="practice-question-content-wrap question-content-transition"
            key={`${question.questionId}:${activeFollowUp?.followUpIndex ?? 0}:${activeQuestionItemId ?? ''}`}
          >
            {isAiRoleplay ? (
              <div className="exam-roleplay-stage">
                <div className="exam-roleplay-cue-card">
                  <div className="exam-roleplay-cue-header">
                    <span className="exam-roleplay-cue-badge">Thẻ tình huống (Cue Card)</span>
                    <span className="exam-roleplay-turn-badge">
                      {answerInteractionCompleted
                        ? 'Đã hoàn thành hội thoại'
                        : `Lượt ${Math.min(roleplayCurrentTurn, roleplayTotalTurns)} / ${roleplayTotalTurns}`}
                    </span>
                  </div>
                  <h2 className="practice-question-heading"><TtsFormattedText text={question.title} /></h2>
                  {roleplayConfig?.studentRole || roleplayConfig?.aiRole ? (
                    <div className="exam-roleplay-roles">
                      {roleplayConfig.studentRole ? (
                        <span className="exam-roleplay-role-chip">
                          <strong>Vai của bạn:</strong> {roleplayConfig.studentRole}
                        </span>
                      ) : null}
                      {roleplayConfig.aiRole ? (
                        <span className="exam-roleplay-role-chip">
                          <strong>AI Giám khảo:</strong> {roleplayConfig.aiRole}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  <p className="practice-question-prompt">
                    <TtsFormattedText text={roleplayConfig?.scenario ?? question.content} />
                  </p>
                  {roleplayConfig && roleplayConfig.talkingPoints.length > 0 ? (
                    <ul className="exam-roleplay-points" aria-label="Gợi ý nội dung cần trao đổi">
                      {roleplayConfig.talkingPoints.map((point, index) => (
                        <li key={`${index}:${point}`}><TtsFormattedText text={point} /></li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                {roleplayHistory.length > 0 || activeFollowUp || generatingFollowUp ? (
                  <div className="exam-roleplay-conversation" aria-label="Tiến trình hội thoại đóng vai">
                    <span className="exam-roleplay-conversation-label">Tiến trình hội thoại với AI Giám khảo</span>
                    {roleplayHistory.map((turn) => (
                      <div key={turn.submissionId} className="exam-roleplay-history-turn">
                        {turn.followUpIndex > 0 && turn.followUpPrompt ? (
                          <p className="exam-roleplay-examiner-line">
                            <strong>AI Giám khảo (Lượt {turn.followUpIndex}):</strong>{' '}
                            <TtsFormattedText text={turn.followUpPrompt} />
                          </p>
                        ) : null}
                        <p className="exam-roleplay-student-line">
                          <strong>Phần trả lời lượt {turn.followUpIndex + 1}:</strong>{' '}
                          {turn.transcriptWhisper?.trim() || 'Đã ghi nhận câu trả lời.'}
                        </p>
                      </div>
                    ))}
                    {activeFollowUp ? (
                      <div className="exam-roleplay-active-turn" role="status">
                        <span className="exam-roleplay-active-label">
                          AI Giám khảo · Lượt {activeFollowUp.followUpIndex + 1}/{activeFollowUp.maxFollowUpQuestions + 1}
                        </span>
                        <h3 className="exam-roleplay-active-prompt">
                          <TtsFormattedText text={activeFollowUp.prompt} />
                        </h3>
                      </div>
                    ) : generatingFollowUp ? (
                      <p className="exam-roleplay-pending" role="status">
                        AI Giám khảo đang phản hồi lượt tiếp theo…
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : activeFollowUp ? (
              <>
                <div className="practice-parent-context">
                  <span className="practice-parent-context-label">
                    Ngữ cảnh câu hỏi chính #{questionIndex + 1}
                  </span>
                  <strong><TtsFormattedText text={question.title} /></strong>
                  {isStimulusHiddenAfterPrep ? (
                    <p className="exam-stimulus-hidden-notice" role="status">
                      Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị
                    </p>
                  ) : (
                    <p><TtsFormattedText text={question.content} /></p>
                  )}
                </div>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={activeFollowUp.prompt} /></h2>
                </div>
              </>
            ) : (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={question.title} /></h2>
                </div>
                {isStimulusHiddenAfterPrep ? (
                  <div className="exam-stimulus-hidden-notice" role="status">
                    Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị
                  </div>
                ) : isClozeReadAloud ? (
                  <p className="practice-question-prompt exam-cloze-passage">
                    {clozeSegments.map((segment, index) =>
                      segment.kind === 'blank' ? (
                        <span key={`blank:${index}:${segment.value}`} className="exam-cloze-chip">
                          {segment.value}
                        </span>
                      ) : (
                        <TtsFormattedText key={`text:${index}`} text={segment.value} />
                      ),
                    )}
                  </p>
                ) : (
                  <p className="practice-question-prompt"><TtsFormattedText text={question.content} /></p>
                )}
                {hasStimulusPanel ? (
                  <QuestionStimulusPanel
                    audioObjectKey={question.audioObjectKey}
                    audioPlayCount={effectiveAudioPlayCount}
                    maxAudioPlays={effectiveMaxAudioPlays}
                    remainingAudioPlays={effectiveRemainingAudioPlays}
                    items={question.items}
                    activeItemId={activeSubItem?.id}
                    submittedItemIds={submittedItemIds}
                    submittedItemAnswers={submittedItemAnswers}
                    playingMedia={playingMedia}
                    interactionBusy={itemSelectionBusy || playingMedia || busy}
                    isAudioPromptOral={isAudioPromptOral}
                    hideItemPromptByDefault={hideItemPromptByDefault}
                    playingItemAudioId={playingItemAudioId}
                    itemAudioErrors={itemAudioErrors}
                    revealedFallbackItemIds={revealedFallbackSet}
                    onPlayMedia={onPlayMedia ? async (objectKey) => {
                      setPlayingMedia(true)
                      try {
                        await onPlayMedia(objectKey)
                      } catch {
                        // Playback errors are already surfaced by App.tsx.
                      } finally {
                        setPlayingMedia(false)
                      }
                    } : undefined}
                    onPlayItemAudio={onPlayItemAudio ? handlePlayItemAudio : undefined}
                    onRevealItemFallback={handleRevealItemFallback}
                    onSelectItem={onSelectQuestionItem}
                  />
                ) : null}
                {!isStimulusHiddenAfterPrep && !question.imageUrl && question.imageDescription ? (
                  <p className="field-hint" style={{ marginTop: '0.6rem' }}>
                    Mô tả hình: <TtsFormattedText text={question.imageDescription} />
                  </p>
                ) : null}
              </>
            )}

            {question.allowNotepad === true ? (
              <section className="exam-scratchpad" aria-label="Bảng ghi chú nháp (không chấm điểm)">
                <button
                  type="button"
                  className="exam-scratchpad-toggle"
                  aria-expanded={notepadOpen}
                  aria-controls="exam-scratchpad-body"
                  onClick={() => setNotepadOpen((open) => !open)}
                >
                  <span>Bảng ghi chú nháp (không chấm điểm)</span>
                  <span className="exam-scratchpad-state">{notepadOpen ? 'Thu gọn' : 'Mở rộng'}</span>
                </button>
                <div id="exam-scratchpad-body" className="exam-scratchpad-body" hidden={!notepadOpen}>
                  <textarea
                    className="exam-scratchpad-textarea"
                    rows={4}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="Bảng ghi chú nháp (không chấm điểm)"
                    placeholder="Ghi chú ý chính tại đây. Nội dung này chỉ dùng cho bạn và không được chấm điểm…"
                    value={notepadValue}
                    onChange={(event) => {
                      const nextText = event.target.value
                      setNotepadBySlot((current) => ({ ...current, [notepadSlotKey]: nextText }))
                    }}
                  />
                </div>
              </section>
            ) : null}
          </div>
        </article>

        {/* ─── Answer Interaction Area ─── */}
        <div id="exam-answer-pane" className="practice-answer-stage">
          {activeSubItem && !activeFollowUp && !answerInteractionCompleted ? (
            <div className="exam-active-prompt">
              <span>Đang trả lời · Câu {activeSubItem.orderIndex}</span>
              {hideItemPromptByDefault && !revealedFallbackSet.has(activeSubItem.id) ? (
                <div className="exam-active-audio-prompt">
                  <p className="exam-active-audio-hint">
                    Câu hỏi âm thanh — nhấn nghe câu hỏi trước khi ghi âm câu trả lời.
                  </p>
                  {onPlayItemAudio ? (
                    <button
                      type="button"
                      className="btn btn-secondary v41-item-audio-btn"
                      disabled={itemSelectionBusy || playingMedia || playingItemAudioId !== null}
                      onClick={() => void handlePlayItemAudio(activeSubItem)}
                    >
                      {playingItemAudioId === activeSubItem.id ? 'Đang phát…' : 'Nghe câu hỏi âm thanh'}
                    </button>
                  ) : null}
                  {itemAudioErrors[activeSubItem.id] ? (
                    <div className="v41-item-audio-error-box" role="alert">
                      <p className="v41-item-audio-error">{itemAudioErrors[activeSubItem.id]}</p>
                      <button
                        type="button"
                        className="btn btn-ghost v41-item-fallback-btn"
                        onClick={() => handleRevealItemFallback(activeSubItem.id)}
                      >
                        Hiện văn bản dự phòng do lỗi phát âm thanh
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p><TtsFormattedText text={activeSubItem.promptText} /></p>
              )}
            </div>
          ) : null}
          {isWriting ? (
            <WritingAnswerPanel
              value={writingText}
              authoringConfigJson={question.authoringConfigJson}
              busy={busy}
              finalizing={finalizingWriting}
              submitted={currentQuestionCompleted}
              syncState={writingStatus === 'synced' && writingText !== lastServerSyncedTextRef.current ? 'local' : writingStatus}
              recovering={writingRecoveryPending}
              recoveryFailed={writingRecoveryFailed}
              onRetryRecovery={() => setWritingRecoveryAttempt((attempt) => attempt + 1)}
              onChange={(nextValue) => {
                writingTextRef.current = nextValue
                setWritingText(nextValue)
                setWritingStatus('local')
                onWritingTextChange?.(nextValue)
              }}
              onSubmit={() => setShowWritingSubmitConfirm(true)}
            />
          ) : allMainCompleted && !hasSections ? (
            <div className="practice-complete-card" role="status">
              <div className="practice-complete-icon" aria-hidden="true">
                ✓
              </div>
              <h3>Đã hoàn thành toàn bộ {totalQuestions} câu hỏi</h3>
              <p>Kiểm tra lại trước khi nộp bài. Sau khi nộp, bạn không thể thay đổi câu trả lời.</p>
              <button
                className="practice-primary-btn"
                type="button"
                disabled={busy}
                onClick={() => setSubmitConfirmMode('submit')}
              >
                {busy ? 'Đang nộp bài…' : 'Nộp bài và khóa kiosk →'}
              </button>
            </div>
          ) : answerInteractionCompleted ? (
            <div className="practice-complete-card" role="status">
              <div className="practice-complete-icon" aria-hidden="true">
                ✓
              </div>
              <h3>Đã hoàn thành Bài</h3>
              <p>Các câu trả lời đã được lưu.</p>
            </div>
          ) : allowsTranscriptEdit && transcriptReviewPending && editEval ? (
            <div className="practice-buffer-panel" role="region" aria-label="Hiệu đính bản trả lời">
              <div className="practice-buffer-header">
                <div>
                  <h3>Kiểm tra câu trả lời</h3>
                  <p className="practice-buffer-desc">
                    Kiểm tra và chỉnh sửa thuật ngữ kỹ thuật (tối đa 35%). Hệ thống sẽ tự động niêm phong khi hết giờ.
                  </p>
                </div>
                <div
                  className={`practice-buffer-timer ${
                    transcriptBufferRemaining <= 10
                      ? 'is-danger'
                      : transcriptBufferRemaining <= safeBufferTotal / 3
                        ? 'is-warning'
                        : ''
                  }`}
                  role="timer"
                  aria-label={`Còn ${transcriptBufferRemaining} giây để hiệu đính`}
                >
                  Còn {formatRecordingTimer(transcriptBufferRemaining)}
                </div>
              </div>

              <div className="practice-buffer-track" aria-hidden="true">
                <div
                  className={`practice-buffer-fill ${
                    transcriptBufferRemaining <= 10
                      ? 'is-danger'
                      : transcriptBufferRemaining <= safeBufferTotal / 3
                        ? 'is-warning'
                        : ''
                  }`}
                  style={{ width: `${bufferProgressPercent}%` }}
                />
              </div>

              <div className="practice-buffer-toolbar">
                <span className={`badge ${isEditExceeded ? 'badge-danger' : 'badge-warning'}`}>
                  Đã sửa: {editEval.percent.toFixed(1)}% / 35%
                </span>
                {editEval.isManuallyEdited ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={onRestoreOriginalTranscript}
                    disabled={busy}
                  >
                    Khôi phục bản gốc
                  </button>
                ) : null}
              </div>

              {isEditExceeded ? (
                <div className="banner banner-error" role="alert" style={{ marginBottom: '0.75rem' }}>
                  <span className="banner-badge" aria-hidden="true">
                    !
                  </span>
                  <span>
                    Mức chỉnh sửa ({editEval.percent.toFixed(1)}%) vượt giới hạn tối đa 35.0%. Vui lòng giảm chỉnh sửa
                    hoặc bấm &ldquo;Khôi phục bản gốc&rdquo;.
                  </span>
                </div>
              ) : null}

              <textarea
                id="transcript"
                className="practice-buffer-textarea"
                value={transcript}
                onChange={(event) => onTranscript(event.target.value)}
                rows={5}
                disabled={busy}
                placeholder="Nội dung nhận diện giọng nói…"
                aria-label="Nội dung nhận diện câu trả lời"
              />

              <div className="practice-buffer-footer">
                <span className="practice-buffer-hint">Kiểm tra nội dung trước khi lưu câu trả lời.</span>
                <button
                  className="practice-primary-btn"
                  type="button"
                  disabled={busy || isEditExceeded}
                  onClick={onComplete}
                >
                  {busy ? 'Đang niêm phong & lưu…' : 'Xác nhận và lưu câu trả lời →'}
                </button>
              </div>
            </div>
          ) : (
            <VoiceAnswerPanel
              recording={recording}
              busy={busy}
              transcribing={transcribing}
              generatingFollowUp={generatingFollowUp}
              elapsedSeconds={recordingElapsedSeconds}
              allowsTranscriptEdit={allowsTranscriptEdit}
              onToggleRecording={handleToggleRecordingWithPrep}
            />
          )}
        </div>

        </ExamWorkSurfaces>
        {hasSections && activeSectionState?.status === 'IN_PROGRESS' && onAdvanceSection ? (
          <div className="section-completion-bar">
            <div>
              <span className="exam-overline">TIẾN TRÌNH BÀI THI</span>
              <strong>{activeSectionDefinition?.title ?? `Phần ${activeSectionState.sectionOrderIndex}`}</strong>
            </div>
            <button
              className="section-advance-btn"
              type="button"
              disabled={sectionTransitionBusy}
              onClick={requestSectionAdvance}
              >
                  {ticket.activeSlotId
                      ? advanceSlotLabel
                : isFinalSection
                  ? 'Hoàn thành phần cuối →'
                  : 'Hoàn thành và sang phần tiếp →'}
            </button>
          </div>
        ) : null}
        {!hasSections && ticket.activeSlotId && onAdvanceSlot ? (
          <div className="section-completion-bar">
            <div><strong>Bài hiện tại</strong><span>Câu trả lời sẽ được lưu trước khi chuyển sang Bài tiếp theo.</span></div>
            <button className="section-advance-btn" type="button" disabled={sectionTransitionBusy}
              onClick={() => void onAdvanceSlot(false)}>{advanceSlotLabel}</button>
          </div>
        ) : null}
      </div>
        </div>

      </div>

      {showAdvanceConfirm ? (
        <div className="section-modal-backdrop" role="presentation">
          <div
            className="section-modal"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-labelledby="section-confirm-title"
          >
            <h2 id="section-confirm-title">
              {ticket.activeSlotId
                ? (isLastSlotInSection ? 'Xác nhận hoàn thành Phần' : 'Xác nhận sang Bài kế tiếp')
                : `Xác nhận hoàn thành phần ${activeSectionDefinition?.title ?? activeSectionState?.sectionOrderIndex ?? ''}`}
            </h2>
            {isWriting && ticket.activeSlotId ? (
              <p>Nội dung bài viết hiện tại sẽ được lưu và nộp trước khi hoàn thành Phần. Nếu chưa lưu được, hệ thống sẽ giữ bạn ở màn hình này.</p>
            ) : null}
            <div className="section-modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={sectionTransitionBusy}
                onClick={() => setShowAdvanceConfirm(false)}
              >
                Tiếp tục làm bài
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={sectionTransitionBusy}
                onClick={() => {
                  setShowAdvanceConfirm(false)
                  if (ticket.activeSlotId && onAdvanceSlot) {
                    void onAdvanceSlot(true)
                  } else {
                    void onAdvanceSection?.(true)
                  }
                }}
              >
                {ticket.activeSlotId
                  ? (isLastSlotInSection ? 'Xác nhận hoàn thành Phần' : 'Xác nhận sang Bài kế tiếp')
                  : 'Xác nhận hoàn thành phần'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {showWritingSubmitConfirm ? (
        <div className="section-modal-backdrop" role="presentation">
          <div
            className="section-modal"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-labelledby="writing-submit-confirm-title"
          >
            <p className="practice-buffer-eyebrow">Xác nhận nộp bài viết</p>
            <h2 id="writing-submit-confirm-title">Hoàn thành và nộp bài viết?</h2>
            <p>Sau khi nộp thành công, bạn không thể sửa nội dung bài viết này.</p>
            <div className="section-modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={busy || finalizingWriting}
                onClick={() => setShowWritingSubmitConfirm(false)}
              >
                Tiếp tục chỉnh sửa
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={busy || finalizingWriting || writingRecoveryBlocked || !isOnline || !writingText.trim()}
                onClick={async () => {
                  const accepted = await onSaveWriting?.(writingText, true)
                  if (accepted !== false) setShowWritingSubmitConfirm(false)
                }}
              >
                {busy || finalizingWriting ? 'Đang nộp…' : 'Xác nhận nộp bài viết'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {submitConfirmMode ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="submit-confirm-title">
            <p className="practice-buffer-eyebrow">Xác nhận nộp bài</p>
            <h2 id="submit-confirm-title">Nộp bài và khóa phiên thi?</h2>
            <p>Sau khi máy chủ xác nhận, bạn không thể sửa hoặc ghi âm lại câu trả lời.</p>
            <div className="section-modal-actions">
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setSubmitConfirmMode(null)}>
                Kiểm tra lại
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={busy || writingRecoveryBlocked || !isOnline || pendingTurnDraftsCount > 0}
                onClick={() => {
                  const mode = submitConfirmMode
                  setSubmitConfirmMode(null)
                  if (mode === 'final-section') void onAdvanceSection?.(false)
                  else void onSubmit(false)
                }}
              >
                Xác nhận nộp bài
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
