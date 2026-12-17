import { useEffect, useMemo, useRef, useState } from 'react'
import { DialogTransition } from '../components/DialogTransition'
import { ItemSelector } from '../components/ItemSelector'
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
import { questionPresentation } from '../utils/question-presentation'
import { PenPrompt } from '../components/PenPrompt'
import { presentationKind, resolveQuestionPolicy } from '../utils/question-policy'
import {
  isStrictSlotTimersSection,
  isWritingDraftFinalized,
  requiresSectionAdvanceConfirmation,
} from '../utils/section-runtime'
import { evaluateTranscriptEdit } from '../utils/transcript-diff'

export const WRITING_LOCAL_DEBOUNCE_MS = 3_000
export const WRITING_SERVER_SYNC_INTERVAL_MS = 45_000
const EMPTY_SUBMITTED_ITEM_IDS: string[] = []
const EMPTY_SUBMITTED_ITEM_ANSWERS: Record<string, string> = {}
const QUESTION_KIND_LABELS: Record<string, string> = {
  STANDARD: 'Vấn đáp',
  CUE_CARD_MULTI: 'Thẻ câu hỏi',
  EXTENDED_DISCUSSION: 'Thảo luận mở rộng',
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
  recordingStream?: MediaStream | null
  recording: boolean
  recordingElapsedSeconds: number
  transcribing: boolean
  busy: boolean
  finalizingWriting?: boolean
  blurCount: number
  remainingSeconds: number
  examRemainingSeconds?: number
  sectionRemainingSeconds?: number
  serverNowMs?: number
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
  onSelectQuestion?: (questionIndex: number) => void
  onSelectQuestionItem?: (questionItemId: string) => void
  activeRecordingQuestionId?: string | null
  onSaveWritingLocal?: (text: string) => Promise<void>
  onSaveWriting?: (text: string, finalize: boolean) => Promise<boolean | void>
  onWritingTextChange?: (text: string) => void
  onPlayMedia?: (objectKey: string) => Promise<string | undefined | void>
  onCommitMediaPlay?: (objectKey: string) => Promise<void>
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
  recordingStream,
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
  submittedItemAnswers = EMPTY_SUBMITTED_ITEM_ANSWERS,
  onToggleRecording,
  onTranscript,
  onRestoreOriginalTranscript,
  onComplete,
  onSubmit,
  onAdvanceSection,
  onSelectQuestion,
  onSelectQuestionItem,
  activeRecordingQuestionId = null,
  onSaveWritingLocal,
  onSaveWriting,
  onWritingTextChange,
  onPlayMedia,
  onCommitMediaPlay,
  onPlayItemAudio,
  onAdvanceSlot,
  onEmergencyExit,
}: ExamScreenProps) {
  const totalQuestions = ticket.questions.length
  const allMainCompleted = completedMainCount >= totalQuestions && !activeFollowUp && !generatingFollowUp
  const questionPolicy = resolveQuestionPolicy(question, ticket)
  const isWriting = question.gradingMode === 'TEXT_RUBRIC' || question.archetypeCode === 'TEXT_WRITING'
  const kind = presentationKind(question)
  const [scale, setScale] = useState(100)
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => setCollapsed(false), [question.questionId])
  const reading = kind === 'READING_MULTI_ORAL'
  const listening = kind === 'LISTENING_SPEAKING'
  const roleplay = kind === 'AI_ROLEPLAY' || question.archetypeCode === 'AI_ROLEPLAY'
  const presentation = useMemo(
    () => questionPresentation(question.authoringConfigJson, question.items?.length ?? 0),
    [question.authoringConfigJson, question.items?.length],
  )
  const audioOnly = kind === 'AUDIO_QA' || question.archetypeCode === 'AUDIO_PROMPT_ORAL'
  const specializedItems = reading || listening || audioOnly || kind === 'CUE_CARD_MULTI'
  const centered = !transcriptReviewPending && (audioOnly || kind === 'READ_ALOUD_CLOZE' || kind === 'ORAL_REPRODUCTION')
  const hasSubItems = Boolean(question.items?.length)
  const activeSubItem = hasSubItems
    ? (question.items?.find((item) => item.id === activeQuestionItemId) ?? question.items?.[0] ?? null)
    : null
  const audioKey = audioOnly && hasSubItems
    ? (activeSubItem?.promptTtsAudioKey ?? null)
    : (question.audioObjectKey ?? null)
  const hasAudioPrompt = Boolean((audioKey || audioOnly) && onPlayMedia)
  const hasStimulusPanel =
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' ||
    question.archetypeCode === 'AUDIO_PROMPT_ORAL' ||
    hasSubItems ||
    hasAudioPrompt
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
  const activeWritingDraft = (hasSubItems ? activeSubItem?.savedWritingDraft : question.savedWritingDraft) ?? null
  const savedWritingDraftText = activeWritingDraft?.writtenAnswerText ?? ''
  const savedWritingDraftVersion = activeWritingDraft?.draftVersion ?? 0
  const hasSavedWritingDraft = Boolean(activeWritingDraft)
  const activeSubItemSavedAnswer = activeSubItem ? (submittedItemAnswers[activeSubItem.id] ?? '') : ''
  const isCurrentWritingTargetSubmitted =
    currentQuestionCompleted ||
    isWritingDraftFinalized(activeWritingDraft) ||
    Boolean(activeSubItem && submittedItemIds.has(activeSubItem.id))
  const initialTargetWritingText = isCurrentWritingTargetSubmitted
    ? savedWritingDraftText || activeSubItemSavedAnswer
    : savedWritingDraftText
  const [writingText, setWritingText] = useState(initialTargetWritingText)
  const writingRecoveryKey = JSON.stringify([ticket.id, question.questionId, activeQuestionItemId])
  const [writingRecovery, setWritingRecovery] = useState<{ key: string; status: 'loading' | 'ready' | 'error' } | null>(null)
  const [writingRecoveryAttempt, setWritingRecoveryAttempt] = useState(0)
  const writingRecoveryPending = isWriting && !isCurrentWritingTargetSubmitted &&
    (writingRecovery?.key !== writingRecoveryKey || writingRecovery.status === 'loading')
  const writingRecoveryFailed = isWriting && !isCurrentWritingTargetSubmitted &&
    writingRecovery?.key === writingRecoveryKey && writingRecovery.status === 'error'
  const writingRecoveryBlocked = writingRecoveryPending || writingRecoveryFailed
  const [writingStatus, setWritingStatus] = useState<'local' | 'syncing' | 'synced'>(
    isCurrentWritingTargetSubmitted || hasSavedWritingDraft ? 'synced' : 'local',
  )
  const [writingSaveMessage, setWritingSaveMessage] = useState('')
  const [savingWritingLocal, setSavingWritingLocal] = useState(false)
  const writingSaveScopeRef = useRef('')
  writingSaveScopeRef.current = writingRecoveryKey
  const writingTextRef = useRef(writingText)
  const lastRecoveredScopeRef = useRef(writingRecoveryKey)
  const lastLocalSavedTextRef = useRef(initialTargetWritingText)
  const lastServerSyncedTextRef = useRef(initialTargetWritingText)
  const onSaveWritingLocalRef = useRef(onSaveWritingLocal)
  const onSaveWritingRef = useRef(onSaveWriting)
  const onWritingTextChangeRef = useRef(onWritingTextChange)
  const [playingMedia, setPlayingMedia] = useState(false)
  const [playingItemAudioId, setPlayingItemAudioId] = useState<string | null>(null)
  const [itemAudioErrors, setItemAudioErrors] = useState<Record<string, string>>({})
  const [revealedFallbackItemIds, setRevealedFallbackItemIds] = useState<Record<string, boolean>>({})
  const [notepadByKey, setNotepadByKey] = useState<Record<string, string>>({})
  const [notepadOpen, setNotepadOpen] = useState(false)

  const notepadKey = `${ticket.id}:${question.structureSlotId ?? question.questionId}`
  const notepadValue = notepadByKey[notepadKey] ?? ''
  const updateNotepadValue = (nextText: string) => {
    setNotepadByKey((current) => ({ ...current, [notepadKey]: nextText }))
  }

  useEffect(() => {
    setNotepadByKey({})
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

  const hasStrictSlotTimers = isStrictSlotTimersSection(ticket)
  const activeSectionState = ticket.sectionStates?.find((state) => state.sectionId === ticket.activeSectionId)
    ?? ticket.sectionStates?.find((state) => state.status === 'IN_PROGRESS')
  const currentSlot = ticket.slotStates?.find(
    (slot) => slot.slotId === (hasStrictSlotTimers ? (ticket.activeSlotId ?? question.structureSlotId) : question.structureSlotId),
  )

  const isAudioPromptOral = question.archetypeCode === 'AUDIO_PROMPT_ORAL' || audioOnly
  const isClozeReadAloud = question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' || kind === 'READ_ALOUD_CLOZE'
  const isOralReproduction = question.archetypeCode === 'ORAL_REPRODUCTION'
  const isAiRoleplay = roleplay || question.archetypeCode === 'AI_ROLEPLAY'
  const isStimulusHiddenAfterPrep =
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' &&
    question.keepStimulusVisible === false &&
    (recording || answerInteractionCompleted || submittedItemIds.size > 0)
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
        [item.id]: 'Không phát được âm thanh câu hỏi. Vui lòng thử nghe lại hoặc báo Giám thị.',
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
  const unansweredInCurrentScope = hasStrictSlotTimers && ticket.activeSlotId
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
    transcribing ||
    generatingFollowUp ||
    (busy && !answerInteractionCompleted)
  const configuredSlotIndex = activeSectionDefinition?.slotIds?.indexOf(question.structureSlotId ?? '') ?? -1
  const slotOrder = currentSlot?.slotOrderInSection ?? (configuredSlotIndex >= 0 ? configuredSlotIndex + 1 : undefined)
  const activeSectionSlots = ticket.slotStates?.filter(
    (slot) => slot.sectionId === ticket.activeSectionId,
  ) ?? []
  const isLastSlotInSection = Boolean(
    slotOrder && activeSectionSlots.length > 0 && slotOrder === Math.max(...activeSectionSlots.map((slot) => slot.slotOrderInSection)),
  )
  const finishesExam = isFinalSection && (!hasStrictSlotTimers || !ticket.activeSlotId || isLastSlotInSection)
  const advanceSlotLabel = finishesExam ? 'Nộp bài →' : isLastSlotInSection ? 'Hoàn thành Phần →' : 'Sang Bài kế tiếp →'
  const needsAdvanceWarning = recording || transcriptReviewPending || requiresSectionAdvanceConfirmation(unansweredInCurrentScope)
  const navigationBusy =
    recording ||
    transcribing ||
    generatingFollowUp ||
    transcriptReviewPending ||
    (busy && !answerInteractionCompleted) ||
    Boolean(activeFollowUp)

  const editEval =
    allowsTranscriptEdit && transcriptReviewPending
      ? evaluateTranscriptEdit(initialTranscript, transcript)
      : null
  const isEditExceeded = editEval?.isExceeded === true

  const safeBufferTotal = questionPolicy.transcriptBufferSeconds || 60
  const bufferProgressPercent = Math.max(0, Math.min(100, (transcriptBufferRemaining / safeBufferTotal) * 100))

  const canUseSpaceShortcut =
    !playingMedia &&
    !((reading || listening) && !hasSubItems) &&
    !confirmationOpen &&
    !isWriting &&
    !allMainCompleted &&
    !answerInteractionCompleted &&
    !transcriptReviewPending &&
    !generatingFollowUp &&
    !busy &&
    !transcribing

  useEffect(() => {
    let cancelled = false
    const scopeChanged = lastRecoveredScopeRef.current !== writingRecoveryKey
    lastRecoveredScopeRef.current = writingRecoveryKey
    const serverText = savedWritingDraftText
    const serverVersion = savedWritingDraftVersion
    const targetText = isCurrentWritingTargetSubmitted
      ? (serverText || activeSubItemSavedAnswer || (scopeChanged ? '' : writingTextRef.current))
      : serverText
    writingTextRef.current = targetText
    lastLocalSavedTextRef.current = targetText
    lastServerSyncedTextRef.current = targetText
    setWritingText(targetText)
    setWritingSaveMessage('')
    setWritingStatus(isCurrentWritingTargetSubmitted || hasSavedWritingDraft ? 'synced' : 'local')
    if (isCurrentWritingTargetSubmitted || !isWriting) return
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
  }, [activeQuestionItemId, isWriting, question.questionId, ticket.id, isCurrentWritingTargetSubmitted, writingRecoveryAttempt])

  useEffect(() => {
    if (!isWriting || !onSaveWritingLocal || writingRecoveryBlocked || isCurrentWritingTargetSubmitted) return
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
          setWritingSaveMessage('Đã lưu trên máy · ' + new Date().toLocaleTimeString('vi-VN'))
          setWritingStatus((current) => (current === 'syncing' ? current : 'local'))
        })
        .catch(() => {
          if (!cancelled) setWritingSaveMessage('Lưu trên máy thất bại.')
        })
    }, WRITING_LOCAL_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [hasSavedWritingDraft, isWriting, question.questionId, activeQuestionItemId, writingText, writingRecoveryBlocked, isCurrentWritingTargetSubmitted])

  useEffect(() => {
    if (!isWriting || !onSaveWriting || !isOnline || writingRecoveryBlocked || isCurrentWritingTargetSubmitted) return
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
  }, [hasSavedWritingDraft, isOnline, isWriting, question.questionId, activeQuestionItemId, writingRecoveryBlocked, isCurrentWritingTargetSubmitted])

  async function saveWritingDraftOnRequest(): Promise<void> {
    if (!isWriting || writingRecoveryBlocked || isCurrentWritingTargetSubmitted || savingWritingLocal) return
    const scope = writingRecoveryKey
    const snapshot = writingTextRef.current
    setSavingWritingLocal(true)
    setWritingSaveMessage('Đang lưu bản nháp trên máy…')
    try {
      if (!onSaveWritingLocalRef.current) throw new Error('Không thể lưu bản nháp trên máy.')
      await onSaveWritingLocalRef.current(snapshot)
      if (writingSaveScopeRef.current !== scope) return
      lastLocalSavedTextRef.current = snapshot
      setWritingStatus(snapshot === lastServerSyncedTextRef.current ? 'synced' : 'local')
      setWritingSaveMessage(snapshot === writingTextRef.current
        ? 'Đã lưu bản nháp trên máy. ' + new Date().toLocaleTimeString('vi-VN')
        : 'Đã lưu bản trước trên máy. Nội dung mới tiếp tục được lưu tự động.')
    } catch {
      if (writingSaveScopeRef.current === scope) setWritingSaveMessage('Chưa lưu được bản nháp trên máy.')
    } finally {
      setSavingWritingLocal(false)
    }
  }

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
      onToggleRecording()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [canUseSpaceShortcut, recording, onToggleRecording])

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
    if (!showAdvanceConfirm && !submitConfirmMode) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || sectionTransitionBusy) return
      setShowAdvanceConfirm(false)
      setSubmitConfirmMode(null)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [sectionTransitionBusy, showAdvanceConfirm, submitConfirmMode])

  useEffect(() => {
    if (!showWritingSubmitConfirm) return
    if (isCurrentWritingTargetSubmitted) {
      setShowWritingSubmitConfirm(false)
      return
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy && !finalizingWriting) setShowWritingSubmitConfirm(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [busy, isCurrentWritingTargetSubmitted, finalizingWriting, showWritingSubmitConfirm])

  const requestSectionAdvance = () => {
    if (!onAdvanceSection || sectionTransitionBusy) return
    if (finishesExam) {
      setSubmitConfirmMode('final-section')
      return
    }
    if (needsAdvanceWarning) {
      setShowAdvanceConfirm(true)
      return
    }
    if (hasStrictSlotTimers && ticket.activeSlotId && onAdvanceSlot) {
      void onAdvanceSlot(false)
      return
    }
    void onAdvanceSection(false)
  }

  const showSectionAdvance = hasSections && activeSectionState?.status === 'IN_PROGRESS' && onAdvanceSection
  const showSlotAdvance = !hasSections && hasStrictSlotTimers && ticket.activeSlotId && onAdvanceSlot
  const advanceControls = (showSectionAdvance || showSlotAdvance) && (
    <div className={listening ? 'listening-advance' : 'section-completion-bar'}>
      {!listening && (
        <div>
          <strong>{showSectionAdvance ? activeSectionDefinition?.title ?? `Phần ${activeSectionState?.sectionOrderIndex}` : 'Bài hiện tại'}</strong>
          {sectionTransitionBusy && <span role="status">{writingRecoveryBlocked ? 'Đang khôi phục bài viết.' : generatingFollowUp ? 'Đang chuẩn bị câu hỏi phụ.' : 'Đang xử lý câu trả lời…'}</span>}
        </div>
      )}
      <button className="section-advance-btn" type="button" disabled={sectionTransitionBusy}
        onClick={showSectionAdvance ? requestSectionAdvance : () => void onAdvanceSlot?.(false)}>
        {(hasStrictSlotTimers && ticket.activeSlotId) || finishesExam ? advanceSlotLabel : 'Hoàn thành và sang phần tiếp →'}
      </button>
    </div>
  )

  return (
    <section data-kind={kind} data-centered={centered} data-scale={scale} data-collapsed={isWriting && collapsed} ref={screenRef} className={`practice-exam-shell ${isWriting ? 'is-writing-exam' : 'is-speaking-exam'}`} aria-label="Bài thi">
      <div className="exam-workspace">
        <ExamSessionInfo
          ticket={ticket}
          scale={scale}
          onTextScale={() => setScale(value => value === 100 ? 115 : value === 115 ? 130 : 100)}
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
          {hasSections ? (
            <ExamOutline
              ticket={ticket}
              question={question}
              questionIndex={questionIndex}
              activeQuestionItemId={activeQuestionItemId}
              sectionRemainingSeconds={sectionRemainingSeconds}
              onSelectQuestion={!hasStrictSlotTimers ? onSelectQuestion : undefined}
              navigationDisabled={navigationBusy}
            />
          ) : null}
        </ExamSessionInfo>
        <div className="exam-main-column" role="region" aria-label="Bài làm">

      {/* ─── Clean White Main Stage ─── */}
      <div className="practice-exam-body">
        {recordingEvidenceNotice ? <p className="recording-evidence-notice" role="status">{recordingEvidenceNotice}</p> : null}
        {hasSections && !hasStrictSlotTimers && activeSectionQuestions.length > 1 && onSelectQuestion ? (
          <nav className="exam-part-nav" aria-label="Chuyển câu trong phần">
            {activeSectionQuestions.map((partQuestion, partIdx) => {
              const targetIndex = ticket.questions.findIndex((candidate) => candidate.questionId === partQuestion.questionId)
              const isPartQuestionCurrent = partQuestion.questionId === question.questionId
              const isPartQuestionCompleted = Boolean(
                partQuestion.items?.length
                  ? partQuestion.items.every(
                      (item) => submittedItemIds.has(item.id) || isWritingDraftFinalized(item.savedWritingDraft),
                    )
                  : completedMainIds.includes(partQuestion.questionId) ||
                    isWritingDraftFinalized(partQuestion.savedWritingDraft),
              )
              return (
                <button
                  key={partQuestion.questionId}
                  type="button"
                  className={`exam-part-nav-btn ${isPartQuestionCurrent ? 'is-current' : ''} ${isPartQuestionCompleted ? 'is-completed' : ''}`}
                  disabled={navigationBusy || targetIndex < 0}
                  aria-current={isPartQuestionCurrent ? 'step' : undefined}
                  onClick={() => {
                    if (targetIndex >= 0 && !isPartQuestionCurrent) {
                      onSelectQuestion(targetIndex)
                    }
                  }}
                >
                  <span>Câu {partIdx + 1}</span>
                  {isPartQuestionCompleted ? <span className="exam-part-nav-done" aria-label="Đã trả lời">✓</span> : null}
                </button>
              )
            })}
          </nav>
        ) : null}
        <ExamWorkSurfaces collapsed={isWriting && collapsed} resizable={isWriting || reading || listening}
          initialShare={isWriting ? 31 : reading ? 58 : listening ? 51 : 50}>
        {/* Question Block */}
        <article key={question.questionId} id="exam-question-pane" className={`practice-question-section ${hasQuestionImage ? 'has-image' : ''}`}>
          <div className="exam-card-heading">

            <span className={`exam-question-kind ${activeFollowUp ? 'is-followup' : ''}`}>
              {isAiRoleplay ? QUESTION_KIND_LABELS.AI_ROLEPLAY : reading ? 'Bài đọc' : listening ? 'Bài nghe' : isWriting ? 'Đề bài' : activeFollowUp ? 'Câu hỏi phụ' : QUESTION_KIND_LABELS[kind ?? ''] ?? QUESTION_KIND_LABELS[question.archetypeCode ?? ''] ?? 'Trả lời bằng giọng nói'}
            </span>
          </div>
          {isOralReproduction ? (
            <div className="exam-archetype-notice is-reproduction" role="note">
              Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính bằng lời nói.
            </div>
          ) : null}
          {isClozeReadAloud ? (
            <div className="exam-archetype-notice is-cloze" role="note">
              Chỉ cần đọc số thứ tự kèm từ đã điền (ví dụ: one [từ], two [từ]...), không cần đọc lại cả đoạn văn — chú ý phát âm rõ âm cuối số nhiều/thì (-s/-es/-ed)
            </div>
          ) : null}
          {!audioOnly && hasQuestionImage && resolvedImageUrl ? (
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
            key={question.questionId}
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
                {!audioOnly ? (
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
                ) : null}
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={activeFollowUp.prompt} /></h2>
                </div>
              </>
            ) : (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading">{audioOnly ? (activeSubItem ? `Câu ${activeSubItem.orderIndex}` : 'Câu hỏi âm thanh') : <TtsFormattedText text={question.title} />}</h2>
                </div>
                {isStimulusHiddenAfterPrep ? (
                  <div className="exam-stimulus-hidden-notice" role="status">
                    Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị
                  </div>
                ) : question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? (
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
                  <PenPrompt kind={kind} content={question.content} dialogue={reading && presentation.textFormat === 'dialogue'} />
                )}

                {audioOnly && !audioKey && <p role="alert">Thiếu âm thanh câu hỏi.</p>}
                {hasStimulusPanel ? (
                  <QuestionStimulusPanel
                    key={`${question.questionId}:${activeSubItem?.id ?? ''}:${audioKey ?? 'none'}`}
                    remainingPlays={effectiveRemainingAudioPlays}
                    maxPlays={effectiveMaxAudioPlays}
                    audioPlayCount={effectiveAudioPlayCount}
                    maxAudioPlays={effectiveMaxAudioPlays}
                    remainingAudioPlays={effectiveRemainingAudioPlays}
                    audioObjectKey={audioKey}
                    audioOnly={audioOnly}
                    items={specializedItems ? [] : question.items}
                    activeItemId={activeSubItem?.id}
                    submittedItemIds={submittedItemIds}
                    submittedItemAnswers={submittedItemAnswers}
                    playingMedia={playingMedia}
                    interactionBusy={itemSelectionBusy || playingMedia || busy}
                    audioBusy={recording || transcribing || generatingFollowUp || busy}
                    isAudioPromptOral={isAudioPromptOral}
                    hideItemPromptByDefault={hideItemPromptByDefault}
                    playingItemAudioId={playingItemAudioId}
                    itemAudioErrors={itemAudioErrors}
                    revealedFallbackItemIds={revealedFallbackSet}
                    onPlayMedia={onPlayMedia}
                    onCommitMediaPlay={onCommitMediaPlay}
                    onPlayingChange={setPlayingMedia}
                    onPlayItemAudio={onPlayItemAudio ? handlePlayItemAudio : undefined}
                    onRevealItemFallback={audioOnly || isAudioPromptOral ? undefined : handleRevealItemFallback}
                    onSelectItem={onSelectQuestionItem}
                  />
                ) : null}
                {!audioOnly && !isStimulusHiddenAfterPrep && !question.imageUrl && question.imageDescription ? (
                  <p className="field-hint" style={{ marginTop: '0.6rem' }}>
                    Mô tả hình: <TtsFormattedText text={question.imageDescription} />
                  </p>
                ) : null}
              </>
            )}

            {!listening && question.allowNotepad === true ? (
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
                    onChange={(event) => updateNotepadValue(event.target.value)}
                  />
                </div>
              </section>
            ) : null}
          </div>
        </article>

        {/* ─── Answer Interaction Area ─── */}
        <div className={listening ? 'listening-column' : 'answer-column'}>
        <div id="exam-answer-pane" className="practice-answer-stage">
          {isWriting && <button type="button" className="writing-collapse" aria-expanded={!collapsed}
            aria-controls="exam-question-pane" onClick={() => setCollapsed(value => !value)}>
            {collapsed ? 'Hiện đề' : 'Ẩn đề'}
          </button>}
          {specializedItems && activeSubItem && !activeFollowUp && (!answerInteractionCompleted || reading || listening) &&
            <ItemSelector key={question.questionId} items={question.items ?? []} active={activeSubItem}
              groups={presentation.groups} audioOnly={audioOnly} saved={submittedItemIds}
              disabled={itemSelectionBusy || playingMedia || answerInteractionCompleted} onSelect={onSelectQuestionItem} />}
          {activeSubItem && !activeFollowUp && !answerInteractionCompleted && audioOnly ? (
            <div className="exam-active-prompt">
              <span>Đang trả lời · Câu {activeSubItem.orderIndex}</span>
              <p className="exam-active-audio-hint">
                {audioKey
                  ? 'Nghe âm thanh câu hỏi ở khung bên trái trước khi ghi âm câu trả lời.'
                  : 'Thiếu âm thanh cho câu hỏi này. Vui lòng báo Giám thị.'}
              </p>
            </div>
          ) : null}
          {(reading || listening) && !hasSubItems &&
            <p role="alert" className="missing-items">Đề chưa có câu hỏi con.</p>}
          {listening && question.allowNotepad === true && (
            <details
              key={notepadKey}
              className="pen-notes"
              open={notepadOpen}
              onToggle={(event) => setNotepadOpen(event.currentTarget.open)}
            >
              <summary>Ghi chú cá nhân (không chấm điểm)</summary>
              <textarea
                aria-label="Ghi chú cá nhân (không chấm điểm)"
                maxLength={5000}
                spellCheck={false}
                autoComplete="off"
                placeholder="Ghi chú ý chính tại đây. Nội dung này chỉ dùng cho bạn và không được chấm điểm…"
                value={notepadValue}
                onChange={(event) => updateNotepadValue(event.currentTarget.value)}
              />
            </details>
          )}
          {isWriting ? (
            <WritingAnswerPanel
              value={writingText}
              authoringConfigJson={question.authoringConfigJson}
              busy={busy}
              finalizing={finalizingWriting}
              submitted={isCurrentWritingTargetSubmitted}
              syncState={writingStatus === 'synced' && writingText !== lastServerSyncedTextRef.current ? 'local' : writingStatus}
              saveMessage={writingSaveMessage}
              savingLocal={savingWritingLocal}
              onSaveLocal={() => void saveWritingDraftOnRequest()}
              recovering={writingRecoveryPending}
              recoveryFailed={writingRecoveryFailed}
              onRetryRecovery={() => setWritingRecoveryAttempt((attempt) => attempt + 1)}
              onChange={(nextValue) => {
                writingTextRef.current = nextValue
                setWritingText(nextValue)
                setWritingStatus('local')
                setWritingSaveMessage('')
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
              <p>Câu trả lời sẽ được khóa sau khi nộp.</p>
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
                    Tự động lưu khi hết giờ.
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
                    Mức chỉnh sửa ({editEval.percent.toFixed(1)}%) vượt giới hạn tối đa 35.0%.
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
              stream={recordingStream}
              pausedByTask={
                playingMedia ||
                ((reading || listening) && !hasSubItems) ||
                Boolean(recording && activeRecordingQuestionId && activeRecordingQuestionId !== question.questionId)
              }
              busy={busy}
              transcribing={transcribing}
              generatingFollowUp={generatingFollowUp}
              elapsedSeconds={recordingElapsedSeconds}
              allowsTranscriptEdit={allowsTranscriptEdit}
              onToggleRecording={onToggleRecording}
            />
          )}
        </div>
        {listening && advanceControls}
        </div>
        </ExamWorkSurfaces>
        {!listening && advanceControls}
      </div>
        </div>

      </div>

      <DialogTransition>{showAdvanceConfirm ? (
        <div className="section-modal-backdrop" role="presentation">
          <div
            className="section-modal"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-labelledby="section-confirm-title"
          >
            <h2 id="section-confirm-title">
              {hasStrictSlotTimers && ticket.activeSlotId
                ? (isLastSlotInSection ? 'Xác nhận hoàn thành Phần' : 'Xác nhận sang Bài kế tiếp')
                : `Xác nhận hoàn thành phần ${activeSectionDefinition?.title ?? activeSectionState?.sectionOrderIndex ?? ''}`}
            </h2>
            {isWriting && hasStrictSlotTimers && ticket.activeSlotId ? (
              <p>Nội dung bài viết hiện tại sẽ được lưu và nộp trước khi hoàn thành Phần. Nếu chưa lưu được, hệ thống sẽ giữ bạn ở màn hình này.</p>
            ) : null}
            {recording || transcriptReviewPending ? <p>Câu trả lời đang làm sẽ được lưu trước khi chuyển. Các câu chưa trả lời sẽ được bỏ qua.</p> : <p>Các câu chưa trả lời sẽ được bỏ qua khi bạn xác nhận.</p>}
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
                  if (hasStrictSlotTimers && ticket.activeSlotId && onAdvanceSlot) {
                    void onAdvanceSlot(true)
                  } else {
                    void onAdvanceSection?.(true)
                  }
                }}
              >
                {hasStrictSlotTimers && ticket.activeSlotId
                  ? (isLastSlotInSection ? 'Xác nhận hoàn thành Phần' : 'Xác nhận sang Bài kế tiếp')
                  : 'Xác nhận hoàn thành phần'}
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>
      <DialogTransition>{showWritingSubmitConfirm ? (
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
      ) : null}</DialogTransition>
      <DialogTransition>{submitConfirmMode ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="submit-confirm-title">
            <p className="practice-buffer-eyebrow">Xác nhận nộp bài</p>
            <h2 id="submit-confirm-title">Nộp bài và khóa phiên thi?</h2>
            <ul className="submission-breakdown">
              {(ticket.sections ?? []).map(section => {
                const questions = ticket.questions.filter(q => q.sectionId === section.sectionId)
                const total = questions.reduce((sum, q) => sum + (q.items?.length || 1), 0)
                return <li key={section.sectionId}>{section.title}<strong>{total - countUnansweredQuestions(questions)}/{total}</strong></li>
              })}
            </ul>
            {pendingTurnDraftsCount > 0 && <p role="status">{pendingTurnDraftsCount} câu đang chờ đồng bộ</p>}
            {submitConfirmMode === 'final-section' && needsAdvanceWarning && (
              <p>Nội dung đang làm sẽ được lưu trước khi nộp. Các câu bỏ trống sẽ không có điểm.</p>
            )}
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
                  if (mode === 'submit') void onSubmit(false)
                  else if (mode === 'final-section' && finishesExam) {
                    if (hasStrictSlotTimers && ticket.activeSlotId && onAdvanceSlot) void onAdvanceSlot(needsAdvanceWarning)
                    else void onAdvanceSection?.(needsAdvanceWarning)
                  }
                }}
              >
                Xác nhận nộp bài
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>
    </section>
  )
}
