import { scheduleSnapshots, syncOffset } from '../services/loss-prevention'
import { WritingHistoryManager, writingSaveState } from '../utils/writing-history'
import { ExamIcon } from '../components/ExamIcon'
import { useExamText } from '../i18n/exam'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnnotatableText, HighlightToggle, useSectionNotes } from '../features/reading-annotation'
import { sectionEntries, SectionNavigation, SectionReview, type SectionTarget } from '../components/SectionNavigation'
import { DialogTransition } from '../components/DialogTransition'
import { ItemSelector } from '../components/ItemSelector'
import { QuestionStimulusPanel } from '../components/QuestionStimulusPanel'
import { TtsFormattedText } from '../components/TtsFormattedText'
import { QuestionMediaPanel } from '../components/QuestionMediaPanel'
import { RecordingReview } from '../components/RecordingReview'
import { recordingPolicy, type RecordedTake } from '../utils/recording-policy'
import { VoiceAnswerPanel } from '../components/VoiceAnswerPanel'
import { WritingAnswerPanel } from '../components/WritingAnswerPanel'
import { loadWritingDraft } from '../services/offline-draft'
import type { ActiveFollowUpState } from '../types/kiosk.types'
import type { KioskQuestionItem, StudentWorkstationTicket } from '../types/official-exam.types'
import { ExamOutline } from '../components/ExamOutline'
import { ExamSessionInfo } from '../components/ExamSessionInfo'
import { ExamWorkSurfaces } from '../components/ExamWorkSurfaces'
import { useExamDialogFocus } from '../hooks/useExamDialogFocus'
import { resolveQuestionImageUrl } from '../utils/question-image'
import { RoleplayCard } from '../components/RoleplayCard'
import { TimedRoleplay, type DialogueActions } from '../components/TimedRoleplay'
import { questionPresentation } from '../utils/question-presentation'
import { PenPrompt } from '../components/PenPrompt'
import { isTimedRoleplay, presentationKind, resolveQuestionPolicy } from '../utils/question-policy'
import { resolveEffectiveSlotMaxAudioPlays } from '../utils/audio-playback'
import { parseClozeSegments } from '../utils/archetype-formatting'
import { parseRoleplayCueCardConfig } from '../utils/authoring-config'
import { isStrictSlotTimersSection, isWritingDraftFinalized, requiresSectionAdvanceConfirmation } from '../utils/section-runtime'
import { evaluateTranscriptEdit } from '../utils/transcript-diff'

export const WRITING_LOCAL_DEBOUNCE_MS = 500
export const WRITING_SERVER_SYNC_INTERVAL_MS = 15_000
const EMPTY_SUBMITTED_ITEM_IDS: string[] = []
const QUESTION_KIND_LABELS: Record<string, [string, string]> = {
  STANDARD: ['Vấn đáp', 'Oral response'],
  CUE_CARD_MULTI: ['Thẻ câu hỏi', 'Cue card'],
  EXTENDED_DISCUSSION: ['Thảo luận mở rộng', 'Extended discussion'],
  ORAL_STANDARD: ['Vấn đáp', 'Oral response'],
  STIMULUS_MULTI_ORAL: ['Phân tích ngữ liệu', 'Stimulus analysis'],
  ORAL_CLOZE_READ_ALOUD: ['Đọc và hoàn thành', 'Read and complete'],
  ORAL_REPRODUCTION: ['Thuật lại nội dung', 'Oral reproduction'],
  AUDIO_PROMPT_ORAL: ['Nghe và trả lời', 'Listen and respond'],
  TEXT_WRITING: ['Bài viết', 'Writing'],
}

interface ExamScreenProps extends DialogueActions {
  conversation?: ReturnType<typeof import('../hooks/useRoleplaySession').useRoleplaySession>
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
  slotRemainingSeconds?: number | null
  isOnline?: boolean
  apiConnected?: boolean
  pendingTurnDraftsCount?: number
  transcriptReviewPending: boolean
  transcriptBufferRemaining: number
  activeQuestionItemId?: string | null
  submittedQuestionItemIds?: string[]
  submittedItemAnswers?: Record<string, string>
  isTakeSyncing?: (id: string, item?: string) => boolean
  hasPendingTake?: (id: string, item?: string) => boolean
  recordedTake?: RecordedTake
  recoveryPanel?: React.ReactNode
  attemptsLeft?: number
  onSendReview?: () => void
  onChooseTake?: (takeNumber: number, finalize: boolean) => void
  onToggleRecording: () => void
  onTranscript: (value: string) => void
  onRestoreOriginalTranscript: () => void
  onComplete: () => Promise<void>
  onSubmit: (allowIncomplete?: boolean) => Promise<void>
  onAdvanceSection?: (confirmUnanswered: boolean) => Promise<void>
  sealedWriting?: boolean
  writingTransition?: boolean
  onSelectQuestion?: (questionId: string, itemId?: string) => void
  onSelectQuestionItem?: (questionItemId: string) => void
  onSaveWritingLocal?: (text: string, resolvingVersion?: number) => Promise<void>
  acknowledgedWritingHash?: string
  onSaveWriting?: (text: string, finalize: boolean) => Promise<boolean | void>
  hasWritingDraft?: (questionId: string, itemId: string | null) => boolean
  onWritingTextChange?: (text: string) => void
  activeRecordingQuestionId?: string | null
  onCommitMediaPlay?: (objectKey: string) => Promise<void>
  onPlayItemAudio?: (item: KioskQuestionItem) => Promise<void>
  onPlayMedia?: (objectKey: string) => Promise<string | undefined | void>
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
  dialogueApi, onVoiceStart, onVoiceEnd, onFinishConversation, onRetryConversation, onAudioSettled, noiseFloor,
  conversation,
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
  apiConnected = true,
  pendingTurnDraftsCount = 0,
  transcriptReviewPending,
  transcriptBufferRemaining,
  activeQuestionItemId = null,
  submittedQuestionItemIds = EMPTY_SUBMITTED_ITEM_IDS,
  submittedItemAnswers = {},
  isTakeSyncing, hasPendingTake, recordedTake, recoveryPanel, attemptsLeft, onSendReview, onChooseTake,
  onToggleRecording,
  onTranscript,
  onRestoreOriginalTranscript,
  onComplete,
  onSubmit,
  onAdvanceSection,
  writingTransition, sealedWriting,
  onSelectQuestion,
  onSelectQuestionItem,
  onSaveWritingLocal,
  acknowledgedWritingHash,
  onSaveWriting,
  hasWritingDraft,
  onWritingTextChange,
  activeRecordingQuestionId, onPlayItemAudio, onCommitMediaPlay, onPlayMedia,
  onAdvanceSlot,
  onEmergencyExit,
}: ExamScreenProps) {
  const t = useExamText()
  const partLabel = t('Phần', 'Part')
  const taskLabel = t('Bài', 'Task')
  const totalQuestions = ticket.questions.length
  const allMainCompleted = completedMainCount >= totalQuestions && !activeFollowUp && !generatingFollowUp
  const questionPolicy = resolveQuestionPolicy(question, ticket)
  const isWriting = question.gradingMode === 'TEXT_RUBRIC' || question.archetypeCode === 'TEXT_WRITING'
  const strictSlotId = isStrictSlotTimersSection(ticket) ? ticket.activeSlotId : null
  const kind = presentationKind(question)
  const [scale, setScale] = useState(100)
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => setCollapsed(false), [question.questionId])
  const reading = kind === 'READING_MULTI_ORAL'
  const listening = kind === 'LISTENING_SPEAKING'
  const roleplay = kind === 'AI_ROLEPLAY' || question.archetypeCode === 'AI_ROLEPLAY'
  const timed = isTimedRoleplay(question)
  const roleCard = useMemo(() => parseRoleplayCueCardConfig(question.authoringConfigJson), [question.authoringConfigJson])
  const turn = (roleplay && conversation?.number) || (activeFollowUp?.followUpIndex ?? 0) + 1
  const finishedConversation = roleplay && (conversation?.phase === 'complete' ||
    conversation?.needsAttention(question.questionId) || (!conversation?.phase && !activeFollowUp && completedMainIds.includes(question.questionId)))
  const turns = 1 + (activeFollowUp?.maxFollowUpQuestions ?? questionPolicy.maxFollowUpQuestions)
  const history = roleplay && !timed ? (ticket.followUps ?? []).filter(f => f.questionId === question.questionId)
    .sort((a,b) => a.followUpIndex - b.followUpIndex) : []
  const presentation = useMemo(
    () => questionPresentation(question.authoringConfigJson, question.items?.length ?? 0),
    [question.authoringConfigJson, question.items?.length],
  )
  const audioOnly = kind === 'AUDIO_QA'
  const wordItems = kind === 'READ_ALOUD_CLOZE' && Boolean(question.items?.length)
  const passageCloze = wordItems && /\[\d+:[A-Za-z'-]*_+\]/.test(question.content)
  const questionLabel = wordItems ? t('Từ', 'Word') : t('Câu', 'Question')
  const cardNavigation = Boolean(question.items?.length) && (reading || listening || (question.archetypeCode === 'STIMULUS_MULTI_ORAL' && kind !== 'CUE_CARD_MULTI'))
  const specializedItems = wordItems || reading || listening || audioOnly || kind === 'CUE_CARD_MULTI' || question.archetypeCode === 'STIMULUS_MULTI_ORAL'
  const centered = !wordItems && !transcriptReviewPending && (audioOnly || kind === 'READ_ALOUD_CLOZE' || kind === 'ORAL_REPRODUCTION' || question.archetypeCode === 'ORAL_REPRODUCTION')
  const hasAudioPrompt = Boolean((question.audioObjectKey || audioOnly) && onPlayMedia)
  const study = useSectionNotes()
  const [notes, setNotes] = useState<Record<string, string>>({})
  useEffect(() => setNotes({}), [ticket.id, ticket.activeSectionId])
  const noteKey = [ticket.id, question.structureSlotId ?? question.questionId].join(':')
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
  const reviewingItem = Boolean(onSelectQuestion && !strictSlotId && activeSubItem && submittedItemIds.has(activeSubItem.id))
  const itemDraft = activeSubItem?.savedWritingDraft ??
    (question.savedWritingDraft?.questionItemId === (activeSubItem?.id ?? null) ? question.savedWritingDraft : null)
  const currentQuestionCompleted = !activeFollowUp && (completedMainIds.includes(question.questionId) || (isWriting && (reviewingItem || isWritingDraftFinalized(itemDraft))))
  const [submittedWriting, setSubmittedWriting] = useState<Record<string, string>>({})
  const answerInteractionCompleted = !activeFollowUp && !generatingFollowUp &&
    (currentQuestionCompleted || allQuestionItemsCompleted || reviewingItem)
  const policy = recordingPolicy(question, activeSubItem?.id ?? null, activeFollowUp?.followUpIndex ?? 0,
    answerInteractionCompleted, recordedTake)
  if (attemptsLeft !== undefined) policy.remaining = Math.min(policy.remaining, attemptsLeft)
  const reviewTake = !recording && !transcriptReviewPending && !generatingFollowUp &&
    (policy.reviewing || answerInteractionCompleted || policy.count > 0)
  const itemSelectionBusy = busy || recording || transcribing || generatingFollowUp || transcriptReviewPending
  const [writingText, setWritingText] = useState(itemDraft?.writtenAnswerText ?? '')
  const writingHistory = useMemo(() => new WritingHistoryManager(), [ticket.id, ticket.activeSectionId])
  const writingRecoveryKey = JSON.stringify([ticket.id, question.questionId, activeQuestionItemId])
  const [writingRecovery, setWritingRecovery] = useState<{ key: string; status: 'loading' | 'ready' | 'error' } | null>(null)
  const [conflict, setConflict] = useState<{ key: string; version: number; local: string; remote: string }>()
  const [writingRecoveryAttempt, setWritingRecoveryAttempt] = useState(0)
  const writingRecoveryPending = isWriting && !currentQuestionCompleted &&
    (writingRecovery?.key !== writingRecoveryKey || writingRecovery.status === 'loading')
  const writingRecoveryFailed = isWriting && !currentQuestionCompleted &&
    writingRecovery?.key === writingRecoveryKey && writingRecovery.status === 'error'
  const writingRecoveryBlocked = writingRecoveryPending || writingRecoveryFailed
  const [writingStatus, setWritingStatus] = useState<'local' | 'syncing' | 'synced'>(
    itemDraft ? 'synced' : 'local',
  )
  const [writingSaveMessage, setWritingSaveMessage] = useState('')
  const [savingWritingLocal, setSavingWritingLocal] = useState(false)
  const writingSaveScopeRef = useRef('')
  writingSaveScopeRef.current = writingRecoveryKey
  const writingTextRef = useRef(writingText)
  const lastLocalSavedTextRef = useRef(itemDraft?.writtenAnswerText ?? '')
  const lastServerSyncedTextRef = useRef<string | null>(itemDraft?.writtenAnswerText ?? '')
  const onSaveWritingLocalRef = useRef(onSaveWritingLocal)
  const onSaveWritingRef = useRef(onSaveWriting)
  const onWritingTextChangeRef = useRef(onWritingTextChange)
  const [failedPrompt, setFailedPrompt] = useState<string>()
  const [playingMedia, setPlayingMedia] = useState(false)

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
  const activeSlotQuestions = strictSlotId
    ? ticket.questions.filter((candidate) => candidate.structureSlotId === strictSlotId)
    : []
  const countUnansweredQuestions = (questions: typeof ticket.questions) => questions.reduce((count, candidate) => {
    if (candidate.items?.length) {
      return count + candidate.items.filter((item) => !submittedItemIds.has(item.id)).length
    }
    return count + (completedMainIds.includes(candidate.questionId) ? 0 : 1)
  }, 0)
  const unansweredInSection = countUnansweredQuestions(activeSectionQuestions)
  const unansweredInCurrentScope = strictSlotId
    ? countUnansweredQuestions(activeSlotQuestions)
    : unansweredInSection
  const [showAdvanceConfirm, setShowAdvanceConfirm] = useState(false)
  const [submitConfirmMode, setSubmitConfirmMode] = useState<'submit' | 'final-section' | null>(null)
  const [showWritingSubmitConfirm, setShowWritingSubmitConfirm] = useState(false)
  const screenRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (wordItems) screenRef.current?.querySelectorAll?.('.vocabulary-list [aria-current], .passage-cloze [aria-current]').forEach(el=>el.scrollIntoView?.({ block: 'nearest' }))
  }, [wordItems, question.questionId, activeSubItem?.id])
  const [pendingJump, setPendingJump] = useState<SectionTarget | null>(null)
  const confirmingJump = !!pendingJump && transcriptReviewPending
  useEffect(() => {
    if (!transcriptReviewPending) setPendingJump(null)
  }, [transcriptReviewPending])
  const confirmationOpen = conflict?.key === writingRecoveryKey || confirmingJump || showAdvanceConfirm || showWritingSubmitConfirm || submitConfirmMode !== null
  useExamDialogFocus(screenRef, confirmationOpen)
  const activeSectionDefinition = ticket.sections?.find(
    (section) => section.sectionId === activeSectionState?.sectionId,
  )
  const isFinalSection = Boolean(
    activeSectionState &&
      activeSectionState.sectionOrderIndex ===
        Math.max(...(ticket.sections?.map((section) => section.orderIndex) ?? [activeSectionState.sectionOrderIndex])),
  )
  const freeNavigation = Boolean(onSelectQuestion && !strictSlotId && activeSectionState?.status === 'IN_PROGRESS')
  const entries = freeNavigation
    ? sectionEntries(activeSectionQuestions, completedMainIds.filter(id => !conversation?.isOpen(id)), submittedItemIds,
        activeSectionDefinition?.slotIds, (id, item) => !!conversation?.isOpen(id) || !!hasPendingTake?.(id, item), isTakeSyncing,
        conversation?.needsAttention, conversation?.status)
    : []
  const currentEntry = entries.find(entry =>
    entry.questionId === question.questionId && entry.itemId === activeSubItem?.id)
  // The transition saves pending answers first. Keep navigation tied to confirmed saves.
  const reviewEntries = (showAdvanceConfirm || submitConfirmMode) ? entries.filter(entry => {
    if (entry.saved) return false
    if (entry === currentEntry && (transcriptReviewPending || recording)) return false
    if (entry === currentEntry && isWriting && !writingRecoveryBlocked) return !sealedWriting && !writingText.trim()
    return !hasWritingDraft?.(entry.questionId, entry.itemId ?? null)
  }) : []
  const taskEntries = entries.filter(entry => entry.slot === currentEntry?.slot)
  const itemOffset = taskEntries.findIndex(entry => entry.questionId === question.questionId)
  const savedLocation = currentEntry && `${taskLabel} ${currentEntry.slot} · ${questionLabel} ${currentEntry.number}`
  const interactionBusy = busy || recording || playingMedia || generatingFollowUp || transcribing ||
    savingWritingLocal || finalizingWriting || writingRecoveryBlocked
  const navigationBusy = interactionBusy || !!conversation?.locked
  const requestJump = (target: SectionTarget) => {
    if (!freeNavigation || navigationBusy) return
    if (transcriptReviewPending) setPendingJump(target)
    else onSelectQuestion?.(target.questionId, target.itemId)
  }
  const selectItem = freeNavigation
    ? (itemId: string) => requestJump({ questionId: question.questionId, itemId })
    : onSelectQuestionItem
  const sectionTransitionBusy =
    !!conversation?.pending ||
    recording || playingMedia || (freeNavigation && navigationBusy) ||
    writingRecoveryBlocked ||
    transcribing ||
    generatingFollowUp ||
    (busy && !answerInteractionCompleted)
  const configuredSlotIndex = activeSectionDefinition?.slotIds?.indexOf(question.structureSlotId ?? '') ?? -1
  const currentSlot = ticket.slotStates?.find(
    (slot) => slot.slotId === (strictSlotId ?? question.structureSlotId),
  )
  const maxAudioPlays = resolveEffectiveSlotMaxAudioPlays(currentSlot, question)
  const remainingAudioPlays = maxAudioPlays == null ? null :
    currentSlot?.remainingAudioPlays ?? Math.max(0, maxAudioPlays - (currentSlot?.audioPlayCount ?? 0))
  const hideStimulus = question.archetypeCode === 'STIMULUS_MULTI_ORAL' && question.keepStimulusVisible === false &&
    (recording || answerInteractionCompleted || question.items?.some(item => submittedItemIds.has(item.id)))
  const audioKey = audioOnly && hasSubItems ? activeSubItem?.promptTtsAudioKey : question.audioObjectKey
  const slotOrder = currentSlot?.slotOrderInSection ?? (configuredSlotIndex >= 0 ? configuredSlotIndex + 1 : undefined)
  const activeSectionSlots = ticket.slotStates?.filter(
    (slot) => slot.sectionId === ticket.activeSectionId,
  ) ?? []
  const isLastSlotInSection = Boolean(
    slotOrder && activeSectionSlots.length > 0 && slotOrder === Math.max(...activeSectionSlots.map((slot) => slot.slotOrderInSection)),
  )
  const finishesExam = isFinalSection && (!strictSlotId || isLastSlotInSection)
  const advanceSlotLabel = finishesExam ? t('Nộp bài →', 'Submit exam →') : isLastSlotInSection ? t('Hoàn thành Phần →', 'Finish part →') : t('Sang Bài kế tiếp →', 'Next task →')
  const needsAdvanceWarning = recording || transcriptReviewPending || requiresSectionAdvanceConfirmation(unansweredInCurrentScope)

  const editEval =
    allowsTranscriptEdit && transcriptReviewPending
      ? evaluateTranscriptEdit(initialTranscript, transcript)
      : null
  const isEditExceeded = editEval?.isExceeded === true

  const safeBufferTotal = questionPolicy.transcriptBufferSeconds || 60
  const bufferProgressPercent = Math.max(0, Math.min(100, (transcriptBufferRemaining / safeBufferTotal) * 100))

  const canUseSpaceShortcut =
    !playingMedia &&
    !((reading || listening || question.archetypeCode === 'STIMULUS_MULTI_ORAL') && !hasSubItems) &&
    !confirmationOpen &&
    !isWriting &&
    (!allMainCompleted || recording) &&
    (!reviewTake || recording) &&
    !transcriptReviewPending &&
    !generatingFollowUp &&
    !busy &&
    !transcribing

  const savedWritingDraftText = itemDraft?.writtenAnswerText ?? ''
  const savedWritingDraftVersion = itemDraft?.draftVersion ?? 0
  const hasSavedWritingDraft = Boolean(itemDraft)

  useEffect(() => {
    if (currentQuestionCompleted) return
    let cancelled = false
    const serverText = savedWritingDraftText
    const serverVersion = savedWritingDraftVersion
    writingTextRef.current = serverText
    lastLocalSavedTextRef.current = serverText
    lastServerSyncedTextRef.current = serverText
    setWritingText(serverText)
    setWritingSaveMessage('')
    setWritingStatus(hasSavedWritingDraft ? 'synced' : 'local')
    if (!isWriting) return
    setConflict(undefined)
    setWritingRecovery({ key: writingRecoveryKey, status: 'loading' })
    void loadWritingDraft(ticket.id, question.questionId, activeQuestionItemId)
      .then((localDraft) => {
        if (cancelled) return
        if (localDraft && localDraft.draftVersion === serverVersion && localDraft.writtenAnswerText !== serverText) {
          if (!localDraft.sealedAt) {
            setConflict({ key: writingRecoveryKey, version: serverVersion, local: localDraft.writtenAnswerText, remote: serverText })
          }
          throw new Error('VERSION_CONFLICT')
        }
        const newer = localDraft && localDraft.draftVersion > serverVersion ? localDraft : null
        const saved = newer?.writtenAnswerText ?? serverText
        const editorText = writingHistory.editorText(writingRecoveryKey, saved)
        if (newer) {
          // A local conflict resolution still needs an ACK even when it selected the server text.
          const acknowledged = acknowledgedWritingHash === newer.contentHash
          lastServerSyncedTextRef.current = acknowledged ? saved : null
          setWritingStatus(acknowledged ? 'synced' : 'local')
        }
        writingTextRef.current = editorText
        lastLocalSavedTextRef.current = editorText
        setWritingText(editorText)
        onWritingTextChangeRef.current?.(editorText)
        setWritingRecovery({ key: writingRecoveryKey, status: 'ready' })
      })
      .catch(() => {
        if (!cancelled) setWritingRecovery({ key: writingRecoveryKey, status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [activeQuestionItemId, isWriting, question.questionId, ticket.id, currentQuestionCompleted, writingRecoveryAttempt])

  const autosave = useRef<ReturnType<typeof scheduleSnapshots> | null>(null)
  useEffect(() => {
    if (sealedWriting || !isWriting || !onSaveWritingLocal || writingRecoveryBlocked || currentQuestionCompleted) return
    let cancelled = false
    const scheduler = scheduleSnapshots(() => {
      const snapshot = writingTextRef.current
      void onSaveWritingLocalRef.current?.(snapshot).then(() => {
        if (cancelled) return
        lastLocalSavedTextRef.current = snapshot
        if (snapshot !== writingTextRef.current) return
        setWritingSaveMessage(t('Đã lưu trên máy · ', 'Saved on this device · ') + new Date().toLocaleTimeString())
        const acknowledged = lastServerSyncedTextRef.current
        setWritingStatus(current => writingSaveState(snapshot, acknowledged, current === 'syncing'))
      }).catch(() => {
        if (cancelled) return
        setWritingSaveMessage(t('Không lưu được trên máy. Kiểm tra dung lượng và báo giám thị.', 'Local save failed. Check storage and notify your proctor.'))
      })
    }, WRITING_LOCAL_DEBOUNCE_MS)
    autosave.current = scheduler
    return () => {
      cancelled = true
      scheduler.cancel()
      autosave.current = null
    }
  }, [sealedWriting, isWriting, writingRecoveryKey, writingRecoveryBlocked, currentQuestionCompleted])

  useEffect(() => {
    if (sealedWriting || !isWriting || !onSaveWriting || !isOnline || writingRecoveryBlocked || currentQuestionCompleted) return
    let cancelled = false
    let syncing = false
    const sync = () => {
      const snapshot = writingTextRef.current
      if (syncing || writingSaveState(snapshot, lastServerSyncedTextRef.current) === 'synced') return
      syncing = true
      setWritingStatus('syncing')
      void onSaveWritingRef.current?.(snapshot, false)
        .then((synced) => {
          if (cancelled) return
          lastLocalSavedTextRef.current = snapshot
          if (synced !== false) {
            lastServerSyncedTextRef.current = snapshot.trimEnd()
            setWritingStatus(writingSaveState(writingTextRef.current, lastServerSyncedTextRef.current))
          } else {
            setWritingStatus('local')
          }
        })
        .catch(() => {
          if (!cancelled) setWritingStatus('local')
        }).finally(() => { syncing = false })
    }
    let timer: number | undefined
    const first = window.setTimeout(() => {
      sync()
      timer = window.setInterval(sync, WRITING_SERVER_SYNC_INTERVAL_MS)
    }, syncOffset(writingRecoveryKey))
    return () => {
      cancelled = true
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [sealedWriting, writingRecoveryKey, hasSavedWritingDraft, isOnline, isWriting, question.questionId, writingRecoveryBlocked, currentQuestionCompleted])

  async function saveWritingDraftOnRequest(): Promise<void> {
    if (!isWriting || writingRecoveryBlocked || currentQuestionCompleted || savingWritingLocal) return
    const scope = writingRecoveryKey
    const snapshot = writingTextRef.current
    setSavingWritingLocal(true)
    setWritingSaveMessage(t('Đang lưu bản nháp trên máy…', 'Saving draft on this device…'))
    try {
      if (!onSaveWritingLocalRef.current) throw new Error(t('Không thể lưu bản nháp trên máy.', 'Could not save the draft on this device.'))
      await onSaveWritingLocalRef.current(snapshot)
      if (writingSaveScopeRef.current !== scope) return
      lastLocalSavedTextRef.current = snapshot
      setWritingStatus(writingSaveState(writingTextRef.current, lastServerSyncedTextRef.current))
      setWritingSaveMessage(snapshot === writingTextRef.current
        ? t('Đã lưu bản nháp trên máy. ', 'Draft saved on this device. ') + new Date().toLocaleTimeString(t('vi-VN', 'en-US'))
        : t('Đã lưu bản trước trên máy. Nội dung mới tiếp tục được lưu tự động.', 'Previous draft saved on this device. New changes will be saved automatically.'))
    } catch {
      if (writingSaveScopeRef.current === scope) setWritingSaveMessage(t('Chưa lưu được bản nháp trên máy.', 'Could not save the draft on this device.'))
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
  }, [canUseSpaceShortcut, onToggleRecording])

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
  const hasQuestionImage = !hideStimulus && Boolean(resolvedImageUrl) && (!activeFollowUp || keepImageForFollowUp)
  const [imageLoadFailed, setImageLoadFailed] = useState(false)

  useEffect(() => {
    setImageLoadFailed(false)
  }, [displayedImageQuestion?.questionId, resolvedImageUrl])

  useEffect(() => {
    if (!showAdvanceConfirm && !submitConfirmMode && !confirmingJump) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || sectionTransitionBusy) return
      setPendingJump(null)
      setShowAdvanceConfirm(false)
      setSubmitConfirmMode(null)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [sectionTransitionBusy, showAdvanceConfirm, submitConfirmMode, confirmingJump])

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
    if (finishesExam) {
      setSubmitConfirmMode('final-section')
      return
    }
    if (freeNavigation) {
      setShowAdvanceConfirm(true)
      return
    }
    if (needsAdvanceWarning) {
      setShowAdvanceConfirm(true)
      return
    }
    if (strictSlotId && onAdvanceSlot) {
      void onAdvanceSlot(false)
      return
    }
    void onAdvanceSection(false)
  }

  const showSectionAdvance = hasSections && activeSectionState?.status === 'IN_PROGRESS' && onAdvanceSection
  const showSlotAdvance = !hasSections && strictSlotId && onAdvanceSlot
  const returnTask = freeNavigation && !conversation?.isOpen(question.questionId)
    ? entries.find(entry => conversation?.isOpen(entry.questionId)) : undefined
  const backToConversation = () => {
    setShowAdvanceConfirm(false)
    setSubmitConfirmMode(null)
    if (returnTask && conversation?.interrupted) requestJump(returnTask)
  }
  const nextTask = !returnTask && freeNavigation && taskEntries.length && taskEntries.every(e => e.saved)
    ? entries.find(e => !e.saved && e.slot > (currentEntry?.slot ?? 0)) ?? entries.find(e => !e.saved)
    : undefined
  const advanceControls = (showSectionAdvance || showSlotAdvance) && (
    <div className="exam-advance" data-next={Boolean(nextTask)}>
      {returnTask ? <button className="section-advance-btn" type="button" disabled={navigationBusy}
        onClick={() => requestJump(returnTask)}>
        {t(`Quay lại hội thoại · Bài ${returnTask.slot}`, `Return to conversation · Task ${returnTask.slot}`)}
      </button> : null}
      {(!returnTask || conversation?.interrupted) && <button className="section-advance-btn" type="button" disabled={sectionTransitionBusy}
        onClick={showSectionAdvance ? requestSectionAdvance : () => void onAdvanceSlot?.(false)}>
        {strictSlotId || finishesExam ? advanceSlotLabel : freeNavigation ? t('Hoàn thành phần →', 'Finish part →') : t('Hoàn thành và sang phần tiếp →', 'Finish and continue →')}
      </button>}
      {nextTask && <button type="button" className="section-advance-btn" disabled={navigationBusy}
        onClick={() => requestJump(nextTask)}>{t('Bài tiếp theo', 'Next task')} →</button>}
    </div>
  )

  const kindLabel = QUESTION_KIND_LABELS[kind ?? ''] ?? QUESTION_KIND_LABELS[question.archetypeCode ?? '']
  const promptLabel = wordItems ? t('Từ cần đọc', 'Words to read')
    : roleplay ? t('Đóng vai tình huống (Role-Play)', 'Role-play')
    : reading ? t('Bài đọc', 'Reading')
    : listening ? t('Bài nghe', 'Listening')
    : isWriting ? t('Đề bài', 'Writing prompt')
    : activeFollowUp ? t('Câu hỏi phụ', 'Follow-up question')
    : kindLabel ? t(...kindLabel) : t('Trả lời bằng giọng nói', 'Oral response')
  const annotatable = passageCloze || !hideStimulus && !wordItems && !audioOnly && kind !== 'ORAL_REPRODUCTION' && question.archetypeCode !== 'ORAL_REPRODUCTION' && (!activeFollowUp || roleplay)
  const prompt = hideStimulus
    ? <p>{t('Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị.', 'The passage is hidden while you answer.')}</p>
    : wordItems
    ? <div className="vocabulary-list" style={{ '--word-length': Math.max(8, ...(question.items ?? []).map(item => item.promptText.length)) } as React.CSSProperties} lang="en" role="group" aria-label={promptLabel}>
        {question.items?.map(item => <button key={item.id} type="button"
          aria-current={item.id === activeSubItem?.id ? 'step' : undefined}
          disabled={itemSelectionBusy || playingMedia || (!freeNavigation && submittedItemIds.has(item.id))}
          onClick={() => selectItem?.(item.id)}>
          <span className="word-number">{item.orderIndex}</span><strong>{item.promptText}</strong>
          {hasPendingTake?.(question.questionId, item.id) && <span className="pending-dot" title={t('Chờ xác nhận', 'Pending confirmation')}>●</span>}
          {submittedItemIds.has(item.id) && <span className="word-saved" aria-label={t('Đã lưu', 'Saved')}><ExamIcon name="check" size={16} /></span>}
        </button>)}
      </div>
    : roleplay
    ? <div className="exam-roleplay-stage">
        <div className="exam-roleplay-cue-header">
          <strong>{t('Thẻ tình huống (Cue Card)', 'Role-play cue card')}</strong>
          {!timed && <span>{finishedConversation
            ? t(`Đã trả lời ${turn} lượt`, `Turns answered: ${turn}`)
            : <>{t('Lượt', 'Turn')} {turn} / {turns}</>}</span>}
        </div>
        {!timed && !finishedConversation && <small role="status">{conversation?.locked
          ? t('Hãy hoàn thành hội thoại trước khi chuyển bài.', 'Finish the conversation before switching tasks.')
          : conversation?.pending
            ? t('Có thể chuyển bài. Quay lại hội thoại khi có mạng.', 'You can switch tasks. Return to the conversation when online.')
            : t('Khi bắt đầu ghi âm, bạn cần hoàn thành hội thoại trước khi chuyển bài.', 'Once you start recording, finish the conversation before switching tasks.')}</small>}
        <RoleplayCard content={roleCard.scenario ?? question.content} presentation={{
          ...presentation, studentRole: presentation.studentRole ?? roleCard.studentRole ?? undefined,
          examinerRole: presentation.examinerRole ?? roleCard.aiRole ?? undefined,
          cues: presentation.cues ?? roleCard.talkingPoints,
        }} />
      </div>
    : kind === 'READ_ALOUD_CLOZE'
    ? <div className="exam-cloze-passage">
        <p>{t('Chỉ cần đọc số thứ tự kèm từ đã điền (ví dụ: one [từ], two [từ]...), không cần đọc lại cả đoạn văn — chú ý phát âm rõ âm cuối số nhiều/thì (-s/-es/-ed)', 'Read each number and its missing word only. Pronounce the endings clearly (-s/-es/-ed).')}</p>
        <p className="pen-cloze">{parseClozeSegments(question.content).map((segment,index) => segment.kind === 'blank'
          ? <span key={index} className="exam-cloze-chip">{segment.value}</span> : segment.value)}</p>
      </div>
    : <PenPrompt kind={kind} content={question.content} dialogue={(reading || (question.archetypeCode === 'STIMULUS_MULTI_ORAL' && kind !== 'LISTENING_SPEAKING' && kind !== 'CUE_CARD_MULTI')) && presentation.textFormat === 'dialogue'} />

  const passage = passageCloze && <div className="passage-cloze" lang="en">
    {question.content.trim().split(/\r?\n[ \t]*\r?\n/).map((text,part)=>
      <p key={part}>{text.split(/(\[\d+:[A-Za-z'-]*_+\])/).map(segment=>{
        const match = /^\[(\d+):([A-Za-z'-]*_+)\]$/.exec(segment)
        if (!match) return segment
        const item = question.items?.find(i => i.orderIndex === Number(match[1]))
        if (!item) return match[2]
        return <button type="button" key={item.id} data-saved={submittedItemIds.has(item.id)}
          aria-current={item.id === activeSubItem?.id ? 'step' : undefined}
          disabled={itemSelectionBusy || playingMedia || (!freeNavigation && submittedItemIds.has(item.id))}
          onClick={()=>selectItem?.(item.id)}>({item.orderIndex}) {match[2]}</button>
      })}</p>)}
  </div>

  return (
    <section data-word-items={wordItems} data-kind={kind} data-archetype={question.archetypeCode} data-centered={centered} data-scale={scale} data-collapsed={isWriting && collapsed} ref={screenRef} className={`practice-exam-shell ${isWriting ? 'is-writing-exam' : 'is-speaking-exam'}`} aria-label={t('Bài thi', 'Exam')}>
      <div className="exam-workspace">
        <ExamSessionInfo
          ticket={ticket}
          scale={scale}
          onTextScale={setScale}
          studentName={studentName}
          studentCode={studentCode}
          examRemainingSeconds={examRemainingSeconds}
          sectionRemainingSeconds={sectionRemainingSeconds}
          sharedSectionClock={freeNavigation}
          navigation={freeNavigation && <SectionNavigation showItemTabs={(!wordItems && !cardNavigation) || taskEntries.some(entry => entry.questionId !== question.questionId)} key={activeSectionState?.sectionId} entries={entries} disabled={navigationBusy}
          active={{ questionId: question.questionId, itemId: activeSubItem?.id }} onSelect={requestJump} />}
          slotRemainingSeconds={slotRemainingSeconds}
          workLocation={<>
            {activeSectionState ? <span>{partLabel} {activeSectionState.sectionOrderIndex}</span> : null}
            {slotOrder ? <span>{taskLabel} {slotOrder}</span> : null}
            <span>{timed ? t('Hội thoại', 'Conversation') : activeFollowUp ? t('Câu hỏi phụ', 'Follow-up question') : currentEntry ? `${questionLabel} ${currentEntry.number}/${taskEntries.length}` : hasSubItems ? `${questionLabel} ${Math.max(0, question.items?.findIndex((item) => item.id === activeQuestionItemId) ?? 0) + 1}/${question.items?.length}` : t('Câu hỏi chính', 'Main question')}</span>
          </>}
          hasSections={hasSections}
          isOnline={isOnline && apiConnected}
          pendingTurnDraftsCount={pendingTurnDraftsCount}
          onEmergencyExit={onEmergencyExit}
        >
          {hasSections ? <ExamOutline ticket={ticket} question={question} questionIndex={questionIndex} dialogueStatus={conversation?.status}
            activeQuestionItemId={activeQuestionItemId} sectionRemainingSeconds={sectionRemainingSeconds} /> : null}
        </ExamSessionInfo>
        <div className="exam-main-column" role="region" aria-label={t('Bài làm', 'Exam workspace')}>

      {/* ─── Clean White Main Stage ─── */}
      <div className="practice-exam-body">
        <ExamWorkSurfaces collapsed={(timed || isWriting) && collapsed} resizable={timed || isWriting || reading || listening || (question.archetypeCode === 'STIMULUS_MULTI_ORAL' && kind !== 'CUE_CARD_MULTI')}
          initialShare={timed ? 40 : isWriting ? 31 : reading ? 58 : listening ? 51 : question.archetypeCode === 'STIMULUS_MULTI_ORAL' && kind !== 'CUE_CARD_MULTI' ? (hasAudioPrompt ? 51 : 58) : 50}>
        {/* Question Block */}
        <article key={question.questionId} id="exam-question-pane" className={`practice-question-section ${hasQuestionImage ? 'has-image' : ''}`}>
          <div className="exam-card-heading">

            <span className={`exam-question-kind ${activeFollowUp ? 'is-followup' : ''}`}>
              {promptLabel}
              {wordItems && <span className="word-tally">{question.items?.filter(item => submittedItemIds.has(item.id)).length}/{question.items?.length} {t('đã lưu', 'saved')}</span>}
            </span>
            {annotatable && <HighlightToggle />}
            {(timed || isWriting) && !collapsed && <button type="button" className="writing-collapse" aria-expanded="true" aria-label={t('Thu gọn đề bài', 'Collapse prompt')} aria-controls="exam-question-pane" onClick={() => setCollapsed(true)}><ExamIcon name="doubleChevron" size={18} style={{ transform: 'rotate(180deg)' }} /></button>}
          </div>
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
            {activeFollowUp && !audioOnly && !roleplay ? (
              <div className="practice-parent-context">
                <span className="practice-parent-context-label">
                  {t('Ngữ cảnh câu hỏi chính', 'Main question')} #{questionIndex + 1}
                </span>
                <strong><TtsFormattedText text={question.title} /></strong>
                <p><TtsFormattedText text={question.content} /></p>
              </div>
            ) : null}

            {passageCloze ? <AnnotatableText documentId={question.questionId}>{passage}</AnnotatableText> : wordItems ? prompt : activeFollowUp && !audioOnly && !roleplay ? (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={activeFollowUp.prompt} /></h2>
                </div>
              </>
            ) : (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading">{audioOnly ? (activeSubItem ? `${questionLabel} ${currentEntry?.number ?? activeSubItem.orderIndex}` : t('Câu hỏi âm thanh', 'Audio question')) : <TtsFormattedText text={question.title} />}</h2>
                </div>

                {!audioOnly && activeSubItem?.promptTtsAudioKey && onPlayItemAudio &&
                  <button type="button" className="btn btn-secondary" disabled={playingMedia || itemSelectionBusy || remainingAudioPlays === 0}
                    onClick={async () => {
                      if (remainingAudioPlays === 0) return
                      setFailedPrompt(undefined)
                      setPlayingMedia(true)
                      try { await onPlayItemAudio(activeSubItem) }
                      catch { setFailedPrompt(activeSubItem.id) }
                      finally { setPlayingMedia(false) }
                    }}>{t('Nghe câu hỏi', 'Play question')}</button>}
                {failedPrompt && failedPrompt === activeSubItem?.id &&
                  <p role="alert">{t('Không thể phát âm thanh. Vui lòng báo Giám thị.', 'Unable to play audio. Please contact your proctor.')}</p>}
                {audioOnly && !audioKey && <p role="alert">{t('Thiếu âm thanh câu hỏi.', 'Question audio is missing.')}</p>}
                {hasStimulusPanel ? (
                  <QuestionStimulusPanel
                    playbackId={question.questionId}
                    key={JSON.stringify([question.questionId, audioKey])}
                    remainingPlays={remainingAudioPlays}
                    maxPlays={maxAudioPlays}
                    audioObjectKey={audioKey}
                    audioOnly={audioOnly}
                    items={specializedItems ? [] : question.items}
                    activeItemId={activeSubItem?.id}
                    submittedItemIds={submittedItemIds}
                    submittedItemAnswers={submittedItemAnswers}
                    playingMedia={playingMedia}
                    interactionBusy={freeNavigation ? navigationBusy : itemSelectionBusy || playingMedia || busy}
                    audioBusy={playingMedia || recording || transcribing || generatingFollowUp || busy}
                    onCommitMediaPlay={onCommitMediaPlay}
                    onPlayMedia={onPlayMedia}
                    onPlayingChange={setPlayingMedia}
                    onSelectItem={selectItem}
                  />
                ) : null}
                {(kind === 'ORAL_REPRODUCTION' || question.archetypeCode === 'ORAL_REPRODUCTION') && <p>{t('Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính bằng lời nói.', 'Your essay is hidden. Summarize its main point aloud.')}</p>}
                {annotatable
                  ? <AnnotatableText documentId={question.questionId}>{prompt}</AnnotatableText>
                  : prompt}
                {!audioOnly && !hideStimulus && !question.imageUrl && question.imageDescription ? (
                  <p className="field-hint" style={{ marginTop: '0.6rem' }}>
                    {t('Mô tả hình:', 'Image description:')} <TtsFormattedText text={question.imageDescription} />
                  </p>
                ) : null}
              </>
            )}
          </div>
          {((listening && question.allowNotepad) || (question.archetypeCode === 'STIMULUS_MULTI_ORAL' && !reading && kind !== 'CUE_CARD_MULTI' && question.allowNotepad)) && (
            <details key={noteKey} className="pen-notes">
              <summary>{t('Ghi chú cá nhân', 'Personal notes')}</summary>
              <textarea aria-label={t('Ghi chú cá nhân', 'Personal notes')} maxLength={5000} spellCheck={false}
                disabled={study?.loading}
                value={(study?.notes ?? notes)[noteKey] ?? ''} onChange={event => {
                  const value = event.currentTarget.value
                  if (study) study.writeNote(noteKey, value)
                  else setNotes(previous => ({ ...previous, [noteKey]: value }))
                }} />
            </details>
          )}
        </article>

        {/* ─── Answer Interaction Area ─── */}
        <div className="answer-column">
        <div id="exam-answer-pane" className="practice-answer-stage">
          {history.map(entry => <div key={entry.submissionId} className="role-turn">
            {entry.followUpPrompt && <p><TtsFormattedText text={entry.followUpPrompt} /></p>}
            <strong>{t('Lượt', 'Turn')} {entry.followUpIndex + 1}</strong>
            <p>{entry.transcriptWhisper?.trim() || t('Đã ghi nhận câu trả lời.', 'Answer recorded.')}</p>
          </div>)}
          {roleplay && !timed && activeFollowUp && <div className="role-turn" key={activeFollowUp.followUpIndex}>
            <strong>{presentation.examinerRole ?? roleCard.aiRole ?? t('Giám khảo AI', 'AI examiner')} · {t('Lượt', 'Turn')} {turn} / {turns}</strong>
            <p><TtsFormattedText text={activeFollowUp.prompt} /></p>
          </div>}
          {passageCloze && <div className="passage-word-list">{prompt}</div>}
          {wordItems && activeSubItem && (
            <div className="vocabulary-focus">
              <span>{questionLabel} {activeSubItem.orderIndex} / {question.items?.length}</span>
              <strong className="vocabulary-current" lang="en">{activeSubItem.promptText}</strong>
            </div>
          )}
          {specializedItems && !wordItems && activeSubItem && !activeFollowUp && (freeNavigation || !answerInteractionCompleted || reading || listening) &&
            <ItemSelector cardNavigation={cardNavigation} key={question.questionId} items={question.items ?? []} active={activeSubItem}
              groups={presentation.groups} audioOnly={audioOnly} saved={submittedItemIds}
              sectionOffset={freeNavigation && itemOffset >= 0 ? itemOffset : undefined}
              disabled={freeNavigation ? navigationBusy : itemSelectionBusy || playingMedia || answerInteractionCompleted} onSelect={selectItem} />}
          {(reading || listening || question.archetypeCode === 'STIMULUS_MULTI_ORAL') && !hasSubItems &&
            <p role="alert" className="missing-items">{t('Đề chưa có câu hỏi con.', 'No questions are available for this task.')}</p>}
          {recoveryPanel}
          {timed && question.roleplayResponseMode ? (
            <TimedRoleplay key={ticket.id + ':' + question.questionId}
              dialogueApi={dialogueApi} onVoiceStart={onVoiceStart} onVoiceEnd={onVoiceEnd}
              onFinishConversation={onFinishConversation} noiseFloor={noiseFloor}
              onRetryConversation={onRetryConversation} onAudioSettled={onAudioSettled}
              ticketId={ticket.id} questionId={question.questionId} mode={question.roleplayResponseMode}
              role={presentation.examinerRole ?? roleCard.aiRole ?? t('Giám khảo AI', 'AI examiner')}
              session={conversation} reply={activeFollowUp} stream={recordingStream}
              finished={question.roleplayFinished} online={isOnline && apiConnected} recording={recording}
              disabled={busy || !!recoveryPanel || confirmationOpen || !!writingTransition}
              expired={examRemainingSeconds <= 0 || sectionRemainingSeconds <= 0 || (strictSlotId != null && slotRemainingSeconds === 0)} />
          ) : isWriting ? (
            <WritingAnswerPanel key={writingRecoveryKey}
              historyManager={writingHistory}
              historyKey={writingRecoveryKey}
              authoringConfigJson={question.authoringConfigJson}
              transitioning={writingTransition || conflict?.key === writingRecoveryKey}
              value={currentQuestionCompleted
                ? submittedWriting[writingRecoveryKey] ?? (activeSubItem && submittedItemAnswers?.[activeSubItem.id]) ?? savedWritingDraftText
                : writingRecoveryPending ? savedWritingDraftText : writingText}
              busy={busy}
              finalizing={finalizingWriting}
              sealed={sealedWriting}
              submitted={currentQuestionCompleted}
              syncState={writingStatus === 'synced' ? writingSaveState(writingText, lastServerSyncedTextRef.current) : writingStatus}
              saveMessage={writingSaveMessage}
              savingLocal={savingWritingLocal}
              onSaveLocal={() => void saveWritingDraftOnRequest()}
              recovering={writingRecoveryPending}
              recoveryFailed={writingRecoveryFailed && conflict?.key !== writingRecoveryKey}
              onRetryRecovery={() => setWritingRecoveryAttempt((attempt) => attempt + 1)}
              onChange={(nextValue) => {
                writingTextRef.current = nextValue
                setWritingText(nextValue)
                setWritingStatus('local')
                setWritingSaveMessage('')
                autosave.current?.change()
                onWritingTextChange?.(nextValue)
              }}
              onSubmit={() => setShowWritingSubmitConfirm(true)}
            />
          ) : roleplay && (conversation?.waiting || generatingFollowUp) ? (
            <div className="practice-complete-card" role="status">
              <h3>{conversation?.phase === 'sending'
                ? t('Đã lưu trên máy, đang chờ gửi.', 'Saved on this device. Waiting to send.')
                : t('Đang chuẩn bị câu hỏi tiếp theo…', 'Preparing the next question…')}</h3>
              {(!isOnline || !apiConnected) && <p>{t('Mất kết nối. Ứng dụng sẽ tự thử lại.', 'Offline. We’ll retry automatically.')}</p>}
            </div>
          ) : allMainCompleted && !hasSections && !policy.canChoose ? (
            <div className="practice-complete-card" role="status">
              <div className="practice-complete-icon" aria-hidden="true">
                ✓
              </div>
              <h3>{t(`Đã hoàn thành toàn bộ ${totalQuestions} câu hỏi`, `All questions completed (${totalQuestions})`)}</h3>
              <p>{t('Câu trả lời sẽ được khóa sau khi nộp.', 'Answers cannot be changed after submission.')}</p>
              <button
                className="practice-primary-btn"
                type="button"
                disabled={busy || conversation?.pending}
                onClick={() => setSubmitConfirmMode('submit')}
              >
                {busy ? t('Đang nộp bài…', 'Submitting exam…') : t('Nộp bài và khóa kiosk →', 'Submit exam and lock kiosk →')}
              </button>
            </div>
          ) : roleplay && conversation?.needsAttention(question.questionId) ? (
            <div className="practice-complete-card" role="status">
              <h3>{t('Đã nhận câu trả lời', 'Answer received')}</h3>
              <p>{conversation.phase === 'review'
                ? t('Hệ thống gặp lỗi khi tạo câu hỏi. Bản ghi đã được lưu để giảng viên hậu kiểm. Bạn có thể tiếp tục.',
                  'The next question is unavailable. Your recording is saved for review. You can continue.')
                : t('Chưa nhận được câu tiếp theo. Bạn có thể tiếp tục và báo Giám thị.',
                  'The next question could not be retrieved. You can continue and notify your proctor.')}</p>
            </div>
          ) : reviewTake ? (
            <div className="practice-complete-card" data-take-review={policy.canChoose}>
              {!policy.canChoose && <div className="practice-complete-icon" aria-hidden="true">✓</div>}
              <h3 role="status">
                {finishedConversation ? t('Đã hoàn thành hội thoại', 'Conversation completed')
                  : recordedTake?.syncing ? t('Đã lưu trên máy · Chờ xác nhận', 'Saved locally · Awaiting confirmation') : policy.isFinalized ? t('Đã chốt câu trả lời', 'Answer confirmed')
                  : policy.canChoose || policy.reviewing ? t('Đã ghi âm', 'Recorded')
                  : savedLocation ? `${t('Đã lưu', 'Saved')} ${savedLocation}` : t('Đã hoàn thành Bài', 'Task completed')}
              </h3>
              <RecordingReview key={JSON.stringify([question.questionId, activeSubItem?.id, turn])}
                policy={policy} busy={interactionBusy} onPlaying={setPlayingMedia}
                onRecord={onToggleRecording} onSend={onSendReview} onChooseTake={onChooseTake} />
              {!wordItems && taskEntries.length > 1 && <p>{taskEntries.filter(entry => entry.saved).length}/{taskEntries.length} {t('câu đã lưu', 'questions saved')}</p>}
            </div>
          ) : allowsTranscriptEdit && transcriptReviewPending && editEval ? (
            <div className="practice-buffer-panel" role="region" aria-label={t('Hiệu đính bản trả lời', 'Edit transcript')}>
              <div className="practice-buffer-header">
                <div>
                  <h3>{t('Kiểm tra câu trả lời', 'Review your answer')}</h3>
                  <p className="practice-buffer-desc">
                    {t('Tự động lưu khi hết giờ.', 'Your answer will be saved when time runs out.')}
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
                  aria-label={t(`Còn ${transcriptBufferRemaining} giây để hiệu đính`, `${transcriptBufferRemaining} seconds left to edit`)}
                >
                  {t('Còn', 'Time left')} {formatRecordingTimer(transcriptBufferRemaining)}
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
                  {t('Đã sửa:', 'Edited:')} {editEval.percent.toFixed(1)}% / 35%
                </span>
                {editEval.isManuallyEdited ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={onRestoreOriginalTranscript}
                    disabled={busy}
                  >
                    {t('Khôi phục bản gốc', 'Restore original')}
                  </button>
                ) : null}
              </div>

              <div className="transcript-feedback">
                {isEditExceeded ? (
                  <div className="banner banner-error" role="alert">
                    <span className="banner-badge" aria-hidden="true">
                      !
                    </span>
                    <span>
                      {t(`Mức chỉnh sửa (${editEval.percent.toFixed(1)}%) vượt giới hạn tối đa 35.0%.`,
                        `Your edits (${editEval.percent.toFixed(1)}%) exceed the 35% limit.`)}
                    </span>
                  </div>
                ) : null}
              </div>

              <textarea
                id="transcript"
                className="practice-buffer-textarea"
                value={transcript}
                onChange={(event) => onTranscript(event.target.value)}
                rows={5}
                disabled={busy}
                placeholder={t('Nội dung nhận diện giọng nói…', 'Speech transcript…')}
                aria-label={t('Nội dung nhận diện câu trả lời', 'Answer transcript')}
              />

              <div className="practice-buffer-footer">

                <button
                  className="practice-primary-btn"
                  type="button"
                  disabled={busy || isEditExceeded}
                  onClick={onComplete}
                >
                  {busy ? t('Đang niêm phong & lưu…', 'Finalizing and saving…') : t('Xác nhận và lưu câu trả lời →', 'Confirm and save answer →')}
                </button>
              </div>
            </div>
          ) : recoveryPanel ? null : (
            <VoiceAnswerPanel
              retrying={policy.count > 0}
              remaining={policy.remaining}
              recording={recording}
              stream={recordingStream}
              pausedByTask={Boolean(recording && activeRecordingQuestionId && activeRecordingQuestionId !== question.questionId) || playingMedia || ((reading || listening || question.archetypeCode === 'STIMULUS_MULTI_ORAL') && !hasSubItems)}
              busy={busy}
              transcribing={transcribing}
              generatingFollowUp={generatingFollowUp}
              elapsedSeconds={recordingElapsedSeconds}
              allowsTranscriptEdit={allowsTranscriptEdit}
              onToggleRecording={onToggleRecording}
            />
          )}
        </div>
        {(timed || isWriting) && collapsed ? (
          <div className="writing-bottom-actions">
            <button type="button" className="writing-collapse writing-expand" aria-expanded="false"
              aria-label={t('Mở rộng đề bài', 'Expand prompt')} aria-controls="exam-question-pane"
              onClick={() => setCollapsed(false)}>
              <ExamIcon name="doubleChevron" size={18} />
            </button>
            {advanceControls}
          </div>
        ) : advanceControls}
        </div>
        </ExamWorkSurfaces>
      </div>
        </div>

      </div>

      {conflict?.key === writingRecoveryKey && !currentQuestionCompleted && <div className="section-modal-backdrop">
        <div className="section-modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title" tabIndex={-1}>
          <h2 id="conflict-title">{t('Chọn bản nháp để tiếp tục', 'Choose a draft to continue')}</h2>
          <div className="draft-conflict-list">
            {(['local', 'remote'] as const).map(origin => <div key={origin} className="draft-conflict-option">
              <p>
                {conflict[origin] || t('(Bản trống)', '(Empty draft)')}
              </p>
              <button
                type="button"
                className={origin === 'local' ? 'btn btn-primary' : 'btn btn-secondary'}
                disabled={busy || savingWritingLocal || writingTransition || !onSaveWritingLocal}
                onClick={async () => {
                  setSavingWritingLocal(true)
                  try {
                    await onSaveWritingLocal?.(conflict[origin], conflict.version)
                    if (writingSaveScopeRef.current === conflict.key) setWritingRecoveryAttempt(n => n + 1)
                  } catch {
                    setWritingSaveMessage(t('Chưa lưu được. Hãy báo giám thị.', 'Save failed. Notify your proctor.'))
                  } finally { setSavingWritingLocal(false) }
                }}>
                {origin === 'local' ? t('Dùng bản trên máy', 'Use device draft') : t('Dùng bản trên máy chủ', 'Use server draft')}
              </button>
            </div>)}
          </div>
          {writingSaveMessage && <p role="alert">{writingSaveMessage}</p>}
        </div>
      </div>}
      <DialogTransition>{confirmingJump && pendingJump ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="jump-title">
            <h2 id="jump-title">{t('Lưu câu trả lời trước khi chuyển?', 'Save your answer before switching?')}</h2>
            <p>{t('Sau khi lưu, bạn không thể tiếp tục chỉnh sửa nội dung này.', 'You cannot edit this answer after saving.')}</p>
            <div className="section-modal-actions">
              <button className="btn btn-ghost" type="button" onClick={() => setPendingJump(null)}>{t('Quay lại', 'Go back')}</button>
              <button className="section-advance-btn" type="button" disabled={navigationBusy || isEditExceeded}
                onClick={() => {
                  setPendingJump(null)
                  onSelectQuestion?.(pendingJump.questionId, pendingJump.itemId)
                }}>{t('Lưu và chuyển', 'Save and continue')}</button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>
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
              {strictSlotId && !isLastSlotInSection ? t('Xác nhận sang bài kế tiếp', 'Continue to next task') : t('Xác nhận hoàn thành phần', 'Confirm part completion')}
            </h2>
            {freeNavigation && <SectionReview entries={reviewEntries} />}
            <div className="section-modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={sectionTransitionBusy}
                onClick={backToConversation}
              >
                {conversation?.interrupted ? t('Quay lại hội thoại', 'Return to conversation') : t('Tiếp tục làm bài', 'Continue exam')}
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={sectionTransitionBusy}
                onClick={() => {
                  setShowAdvanceConfirm(false)
                  if (strictSlotId && onAdvanceSlot) {
                    void onAdvanceSlot(true)
                  } else {
                    void onAdvanceSection?.(true)
                  }
                }}
              >
                {conversation?.interrupted ? t('Vẫn kết thúc', 'Finish anyway') : strictSlotId && !isLastSlotInSection ? t('Xác nhận sang bài kế tiếp', 'Continue to next task') : t('Xác nhận hoàn thành phần', 'Confirm part completion')}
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
            <h2 id="writing-submit-confirm-title">{t('Hoàn thành và nộp bài viết?', 'Submit your writing?')}</h2>
            <div className="section-modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={busy || finalizingWriting}
                onClick={() => setShowWritingSubmitConfirm(false)}
              >
                {t('Tiếp tục chỉnh sửa', 'Continue editing')}
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={busy || finalizingWriting || writingRecoveryBlocked || !writingText.trim()}
                onClick={async () => {
                  const accepted = await onSaveWriting?.(writingText, true)
                  if (accepted !== false) {
                    setSubmittedWriting(previous => ({ ...previous, [writingRecoveryKey]: writingText }))
                    setShowWritingSubmitConfirm(false)
                  }
                }}
              >
                {busy || finalizingWriting ? t('Đang nộp…', 'Submitting…') : t('Xác nhận nộp bài viết', 'Submit writing')}
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>
      <DialogTransition>{submitConfirmMode ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby="submit-confirm-title">
            <h2 id="submit-confirm-title">{t('Xác nhận nộp bài?', 'Submit your exam?')}</h2>
            {freeNavigation && <SectionReview entries={reviewEntries} />}
            {pendingTurnDraftsCount > 0 && <p role="status">{pendingTurnDraftsCount} {t('câu đang chờ đồng bộ', pendingTurnDraftsCount === 1 ? 'answer pending sync' : 'answers pending sync')}</p>}
            <div className="section-modal-actions">
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={backToConversation}>
                {conversation?.interrupted ? t('Quay lại hội thoại', 'Return to conversation') : t('Kiểm tra lại', 'Review answers')}
              </button>
              <button
                className="section-advance-btn"
                type="button"
                disabled={busy || writingRecoveryBlocked}
                onClick={() => {
                  const mode = submitConfirmMode
                  setSubmitConfirmMode(null)
                  if (mode === 'submit') void onSubmit(false)
                  // Finalize per turn. The server closes the last Slot and Part atomically with submission.
                  else if (mode === 'final-section' && finishesExam) void onSubmit(true)
                }}
              >
                {conversation?.interrupted ? t('Vẫn kết thúc', 'Finish anyway') : t('Xác nhận nộp bài', 'Confirm submission')}
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>
    </section>
  )
}
