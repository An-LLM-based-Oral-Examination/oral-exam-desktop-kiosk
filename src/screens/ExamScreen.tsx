import { useEffect, useMemo, useRef, useState } from 'react'
import { QuestionStimulusPanel } from '../components/QuestionStimulusPanel'
import { TtsFormattedText } from '../components/TtsFormattedText'
import { QuestionMediaPanel } from '../components/QuestionMediaPanel'
import { VoiceAnswerPanel } from '../components/VoiceAnswerPanel'
import { WritingAnswerPanel } from '../components/WritingAnswerPanel'
import { loadWritingDraft } from '../services/offline-draft'
import type { ActiveFollowUpState } from '../types/kiosk.types'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatDuration, formatRoomLab } from '../utils/formatters'
import { resolveQuestionImageUrl } from '../utils/question-image'
import { resolveQuestionPolicy } from '../utils/question-policy'
import { requiresSectionAdvanceConfirmation } from '../utils/section-runtime'
import { evaluateTranscriptEdit } from '../utils/transcript-diff'

export const WRITING_LOCAL_DEBOUNCE_MS = 3_000
export const WRITING_SERVER_SYNC_INTERVAL_MS = 45_000
const EMPTY_SUBMITTED_ITEM_IDS: string[] = []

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
  onAdvanceSlot?: (confirmUnanswered: boolean) => Promise<void>
  onEmergencyExit: () => void
}

function countDisplayedQuestions(question: StudentWorkstationTicket['questions'][number]): number {
  return question.items?.length || 1
}

function formatConfiguredDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null
  if (seconds % 60 === 0) return `${seconds / 60} phút`
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`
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
  const answerInteractionCompleted = currentQuestionCompleted || allQuestionItemsCompleted
  const itemSelectionBusy = busy || recording || transcribing || generatingFollowUp || transcriptReviewPending
  const [writingText, setWritingText] = useState(question.savedWritingDraft?.writtenAnswerText ?? '')
  const [, setWritingStatus] = useState<'local' | 'syncing' | 'synced'>(
    question.savedWritingDraft ? 'synced' : 'local',
  )
  const writingTextRef = useRef(writingText)
  const lastLocalSavedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const lastServerSyncedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const onSaveWritingLocalRef = useRef(onSaveWritingLocal)
  const onSaveWritingRef = useRef(onSaveWriting)
  const onWritingTextChangeRef = useRef(onWritingTextChange)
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
  const examTimerUrgencyClass =
    examRemainingSeconds <= 60 ? 'is-danger' : examRemainingSeconds <= 300 ? 'is-warning' : ''
  const hasSections = Boolean(ticket.sections?.length && ticket.sectionStates?.length)
  const activeSectionState = ticket.sectionStates?.find(
    (state) => state.sectionId === ticket.activeSectionId || state.status === 'IN_PROGRESS',
  )
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(
    activeSectionState?.sectionId ?? null,
  )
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
  const activeSectionDefinition = ticket.sections?.find(
    (section) => section.sectionId === activeSectionState?.sectionId,
  )
  const isFinalSection = Boolean(
    activeSectionState &&
      activeSectionState.sectionOrderIndex ===
        Math.max(...(ticket.sections?.map((section) => section.orderIndex) ?? [activeSectionState.sectionOrderIndex])),
  )
  const sectionTransitionBusy =
    recording ||
    transcribing ||
    generatingFollowUp ||
    transcriptReviewPending ||
    (busy && !answerInteractionCompleted)
  const slotOrder = ticket.slotStates?.find(
    (slot) => slot.slotId === ticket.activeSlotId || slot.status === 'IN_PROGRESS',
  )?.slotOrderInSection
  const activeSectionSlots = ticket.slotStates?.filter(
    (slot) => slot.sectionId === ticket.activeSectionId,
  ) ?? []
  const isLastSlotInSection = Boolean(
    slotOrder && activeSectionSlots.length > 0 && slotOrder === Math.max(...activeSectionSlots.map((slot) => slot.slotOrderInSection)),
  )
  const advanceSlotLabel = isLastSlotInSection ? 'Hoàn thành Phần →' : 'Sang Bài kế tiếp →'

  useEffect(() => {
    if (activeSectionState?.sectionId) setExpandedSectionId(activeSectionState.sectionId)
  }, [activeSectionState?.sectionId])

  const editEval =
    allowsTranscriptEdit && transcriptReviewPending
      ? evaluateTranscriptEdit(initialTranscript, transcript)
      : null
  const isEditExceeded = editEval?.isExceeded === true

  const safeBufferTotal = questionPolicy.transcriptBufferSeconds || 60
  const bufferProgressPercent = Math.max(0, Math.min(100, (transcriptBufferRemaining / safeBufferTotal) * 100))

  const canUseSpaceShortcut =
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
    let cancelled = false
    const serverText = savedWritingDraftText
    const serverVersion = savedWritingDraftVersion
    writingTextRef.current = serverText
    lastLocalSavedTextRef.current = serverText
    lastServerSyncedTextRef.current = serverText
    setWritingText(serverText)
    setWritingStatus(hasSavedWritingDraft ? 'synced' : 'local')
    onWritingTextChangeRef.current?.(serverText)

    if (!isWriting) return
    void loadWritingDraft(ticket.id, question.questionId, activeQuestionItemId)
      .then((localDraft) => {
        if (cancelled || !localDraft) return
        if (localDraft.draftVersion > serverVersion && localDraft.writtenAnswerText !== serverText) {
          writingTextRef.current = localDraft.writtenAnswerText
          lastLocalSavedTextRef.current = localDraft.writtenAnswerText
          setWritingText(localDraft.writtenAnswerText)
          setWritingStatus('local')
          onWritingTextChangeRef.current?.(localDraft.writtenAnswerText)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [activeQuestionItemId, isWriting, question.questionId, ticket.id])

  useEffect(() => {
    if (!isWriting || !onSaveWritingLocal) return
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
  }, [hasSavedWritingDraft, isWriting, question.questionId, writingText])

  useEffect(() => {
    if (!isWriting || !onSaveWriting || !isOnline) return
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
  }, [hasSavedWritingDraft, isOnline, isWriting, question.questionId])

  useEffect(() => {
    if (!isWriting) return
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
  }, [isOnline, isWriting, question.questionId])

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
  const hasQuestionImage = Boolean(resolvedImageUrl) && (!activeFollowUp || keepImageForFollowUp)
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
    <section className="practice-exam-shell" aria-label="Bài thi">
      <div className="exam-workspace">
        <aside className="exam-sidebar" aria-label="Thông tin phiên thi">
          <section className="exam-sidebar-group">
            <h2>Thông tin kỳ thi</h2>
            <dl>
              <div><dt>Ca thi</dt><dd>{ticket.shiftName}</dd></div>
              <div><dt>Phòng</dt><dd>{formatRoomLab(ticket.roomLab)}</dd></div>
            </dl>
          </section>
          <section className="exam-sidebar-group">
            <h2>Môn thi</h2>
            <dl>
              <div><dt>Tên môn</dt><dd>{ticket.courseName || ticket.sessionTitle}</dd></div>
              <div><dt>Mã môn</dt><dd>{ticket.courseCode || '—'}</dd></div>
            </dl>
          </section>
          <section className="exam-sidebar-group">
            <h2>Thông tin sinh viên</h2>
            <dl>
              <div><dt>Họ và tên</dt><dd>{studentName || 'Sinh viên'}</dd></div>
              <div><dt>MSSV</dt><dd>{studentCode || '—'}</dd></div>
            </dl>
          </section>
          <section className={`exam-total-time ${examTimerUrgencyClass}`} role="timer" aria-label="Tổng thời gian còn lại của bài thi">
            <span>Thời gian toàn bài</span>
            <strong>{formatDuration(examRemainingSeconds)}</strong>
          </section>
          <div className="exam-sidebar-actions">
            <div className={`exam-sync-state ${isOnline ? 'is-online' : 'is-offline'}`} role="status">
              {isOnline ? 'Đã kết nối' : 'Mất kết nối — bài làm vẫn được lưu'}
            </div>
            <button
              className="exam-emergency-exit"
              type="button"
              title="Chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị"
              aria-label="Thoát khẩn cấp — Chỉ dành cho Cán bộ Khảo thí"
              onClick={onEmergencyExit}
            >
              Thoát khẩn cấp
            </button>
          </div>
        </aside>

        <div className="exam-main-column">
      {hasSections ? (
        <nav className="section-stepper" aria-label={`Cấu trúc đề thi gồm ${ticket.sections?.length ?? 0} phần`}>
          {ticket.sections?.map((section) => {
            const state = ticket.sectionStates?.find((candidate) => candidate.sectionId === section.sectionId)
            const status = state?.status ?? 'NOT_STARTED'
            const sectionQuestions = ticket.questions.filter((candidate) => candidate.sectionId === section.sectionId)
            const configuredSlotIds = section.slotIds ?? []
            const inferredSlotIds = sectionQuestions.reduce<string[]>((slotIds, candidate) => {
              const slotId = candidate.structureSlotId
              if (slotId && !slotIds.includes(slotId)) slotIds.push(slotId)
              return slotIds
            }, [])
            const slotIds = configuredSlotIds.length > 0 ? configuredSlotIds : inferredSlotIds
            const tasks = slotIds.map((slotId, taskIndex) => {
              const questions = sectionQuestions.filter((candidate) => candidate.structureSlotId === slotId)
              const questionCount = questions.reduce((count, candidate) => count + countDisplayedQuestions(candidate), 0)
              const currentQuestionIndex = questions.findIndex((candidate) => candidate.questionId === question.questionId)
              const questionsBeforeCurrent = currentQuestionIndex > 0
                ? questions
                    .slice(0, currentQuestionIndex)
                    .reduce((count, candidate) => count + countDisplayedQuestions(candidate), 0)
                : 0
              const currentQuestionItemIndex = question.items?.length
                ? Math.max(0, question.items.findIndex((item) => item.id === activeQuestionItemId))
                : 0
              const currentQuestionNumber = currentQuestionIndex >= 0
                ? questionsBeforeCurrent + currentQuestionItemIndex + 1
                : null
              const followUpCount = questions.reduce(
                (count, candidate) => count + (candidate.hasFollowUp ? Math.max(0, candidate.maxFollowUpQuestions ?? 0) : 0),
                0,
              )
              const slotState = ticket.slotStates?.find((candidate) => candidate.slotId === slotId)
              return {
                slotId,
                taskIndex,
                questionCount,
                followUpCount,
                durationLabel: formatConfiguredDuration(slotState?.allocatedSeconds),
                isCurrent: ticket.activeSlotId === slotId,
                currentQuestionNumber,
              }
            })
            const ungroupedQuestions = sectionQuestions.filter((candidate) => !candidate.structureSlotId)
            if (ungroupedQuestions.length > 0 || tasks.length === 0) {
              tasks.push({
                slotId: `section-${section.sectionId}`,
                taskIndex: tasks.length,
                questionCount: ungroupedQuestions.reduce(
                  (count, candidate) => count + countDisplayedQuestions(candidate),
                  0,
                ),
                followUpCount: ungroupedQuestions.reduce(
                  (count, candidate) => count + (candidate.hasFollowUp ? Math.max(0, candidate.maxFollowUpQuestions ?? 0) : 0),
                  0,
                ),
                durationLabel: null,
                isCurrent: section.sectionId === activeSectionState?.sectionId && !ticket.activeSlotId,
                currentQuestionNumber: sectionQuestions.some((candidate) => candidate.questionId === question.questionId)
                  ? questionIndex + 1
                  : null,
              })
            }
            const totalQuestionCount = tasks.reduce((count, task) => count + task.questionCount, 0)
            const isExpanded = expandedSectionId === section.sectionId
            const statusLabel =
              status === 'COMPLETED'
                ? 'Đã hoàn thành'
                : status === 'TIMED_OUT'
                  ? 'Hết giờ'
                  : status === 'IN_PROGRESS'
                    ? 'Đang làm'
                    : 'Chưa mở'
            return (
              <section
                key={section.sectionId}
                className={`section-step is-${status.toLowerCase().replace('_', '-')}`}
                aria-current={status === 'IN_PROGRESS' ? 'step' : undefined}
              >
                <span className="section-step-index">{section.orderIndex}</span>
                <span className="section-step-content">
                  <button
                    className="section-step-toggle"
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={`section-outline-${section.sectionId}`}
                    onClick={() => setExpandedSectionId(isExpanded ? null : section.sectionId)}
                  >
                    <span className="section-step-heading">
                      <strong>Phần {section.orderIndex}/{ticket.sections?.length} · {section.title}</strong>
                      <small>
                        {section.durationMinutes > 0 ? `${section.durationMinutes} phút · ` : ''}
                        {status === 'IN_PROGRESS' ? `Còn ${formatDuration(sectionRemainingSeconds)}` : statusLabel}
                      </small>
                    </span>
                    <span className={`section-chevron ${isExpanded ? 'is-expanded' : ''}`} aria-hidden="true">⌄</span>
                  </button>
                  <span className="section-step-summary">
                    {tasks.length} bài · {totalQuestionCount} câu
                  </span>
                  <span
                    id={`section-outline-${section.sectionId}`}
                    className={`section-task-disclosure ${isExpanded ? 'is-expanded' : ''}`}
                    aria-hidden={!isExpanded}
                  >
                    <span className="section-task-list">
                      {tasks.map((task) => (
                        <span
                          className={`section-task-summary ${task.isCurrent ? 'is-current' : ''}`}
                          key={task.slotId}
                        >
                          <b>Bài {task.taskIndex + 1}</b>
                          <span>{task.questionCount} câu</span>
                          {task.durationLabel ? <span>{task.durationLabel}</span> : null}
                          {task.followUpCount > 0 ? <small>Có thể có {task.followUpCount} câu hỏi phụ</small> : null}
                          {task.isCurrent && task.currentQuestionNumber ? (
                            <em>Câu {task.currentQuestionNumber}/{task.questionCount}</em>
                          ) : null}
                        </span>
                      ))}
                    </span>
                  </span>
                </span>
              </section>
            )
          })}
        </nav>
      ) : null}

      {/* ─── Clean White Main Stage ─── */}
      <div className="practice-exam-body">
        {/* Question Block */}
        <article className={`practice-question-section ${hasQuestionImage ? 'has-image' : ''}`}>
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
            {activeFollowUp ? (
              <div className="practice-parent-context">
                <span className="practice-parent-context-label">
                  Ngữ cảnh câu hỏi chính #{questionIndex + 1}
                </span>
                <strong><TtsFormattedText text={question.title} /></strong>
                <p><TtsFormattedText text={question.content} /></p>
              </div>
            ) : null}

            {activeFollowUp ? (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={activeFollowUp.prompt} /></h2>
                  {slotRemainingSeconds !== null ? (
                    <span className={`question-time-badge ${slotRemainingSeconds <= 15 ? 'is-danger' : slotRemainingSeconds <= 60 ? 'is-warning' : ''}`} role="timer">
                      Còn {formatDuration(slotRemainingSeconds)}
                    </span>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <div className="practice-question-heading-row">
                  <h2 className="practice-question-heading"><TtsFormattedText text={question.title} /></h2>
                  {slotRemainingSeconds !== null ? (
                    <span className={`question-time-badge ${slotRemainingSeconds <= 15 ? 'is-danger' : slotRemainingSeconds <= 60 ? 'is-warning' : ''}`} role="timer">
                      Còn {formatDuration(slotRemainingSeconds)}
                    </span>
                  ) : null}
                </div>
                <p className="practice-question-prompt"><TtsFormattedText text={question.content} /></p>
                {hasStimulusPanel ? (
                  <QuestionStimulusPanel
                    audioObjectKey={question.audioObjectKey}
                    items={question.items}
                    activeItemId={activeSubItem?.id}
                    submittedItemIds={submittedItemIds}
                    submittedItemAnswers={submittedItemAnswers}
                    playingMedia={playingMedia}
                    interactionBusy={itemSelectionBusy || playingMedia || busy}
                    onPlayMedia={onPlayMedia ? async (objectKey) => {
                      setPlayingMedia(true)
                      try {
                        await onPlayMedia(objectKey)
                      } finally {
                        setPlayingMedia(false)
                      }
                    } : undefined}
                    onSelectItem={onSelectQuestionItem}
                  />
                ) : null}
                {!question.imageUrl && question.imageDescription ? (
                  <p className="field-hint" style={{ marginTop: '0.6rem' }}>
                    Mô tả hình: <TtsFormattedText text={question.imageDescription} />
                  </p>
                ) : null}
              </>
            )}
          </div>
        </article>

        {/* ─── Answer Interaction Area ─── */}
        <div className="practice-answer-stage">
          {isWriting ? (
            <WritingAnswerPanel
              value={writingText}
              busy={busy}
              finalizing={finalizingWriting}
              submitted={currentQuestionCompleted}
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
              onToggleRecording={onToggleRecording}
            />
          )}
        </div>

        {hasSections && activeSectionState?.status === 'IN_PROGRESS' && onAdvanceSection ? (
          <div className="section-completion-bar">
            <div>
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
                disabled={busy || finalizingWriting || !isOnline || !writingText.trim()}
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
          <div className="section-modal" role="dialog" aria-modal="true" aria-labelledby="submit-confirm-title">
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
                disabled={busy || !isOnline || pendingTurnDraftsCount > 0}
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
