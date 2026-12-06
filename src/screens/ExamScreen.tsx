import { useEffect, useRef, useState } from 'react'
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

interface ExamScreenProps {
  ticket: StudentWorkstationTicket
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
}

const DIFFICULTY_LABELS: Record<string, { label: string; toneClass: string }> = {
  easy: { label: 'Dễ', toneClass: 'is-easy' },
  medium: { label: 'Trung bình', toneClass: 'is-medium' },
  hard: { label: 'Khó', toneClass: 'is-hard' },
}

function formatRecordingTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function ExamScreen({
  ticket,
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
  blurCount,
  remainingSeconds,
  examRemainingSeconds = remainingSeconds,
  sectionRemainingSeconds = remainingSeconds,
  slotRemainingSeconds = null,
  isOnline = true,
  pendingTurnDraftsCount = 0,
  transcriptReviewPending,
  transcriptBufferRemaining,
  activeQuestionItemId = null,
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
}: ExamScreenProps) {
  const totalQuestions = ticket.questions.length
  const progressPercent =
    totalQuestions > 0 ? Math.round((Math.min(completedMainCount, totalQuestions) / totalQuestions) * 100) : 0
  const allMainCompleted = completedMainCount >= totalQuestions && !activeFollowUp && !generatingFollowUp
  const questionPolicy = resolveQuestionPolicy(question, ticket)
  const isWriting = question.gradingMode === 'TEXT_RUBRIC' || question.archetypeCode === 'TEXT_WRITING'
  const hasAudioPrompt = Boolean(question.audioObjectKey && onPlayMedia)
  const hasSubItems = Boolean(question.items?.length)
  const hasNotepad = Boolean(question.allowNotepad)
  const hasStimulusPanel =
    question.archetypeCode === 'STIMULUS_MULTI_ORAL' ||
    question.archetypeCode === 'AUDIO_PROMPT_ORAL' ||
    hasSubItems ||
    hasAudioPrompt ||
    hasNotepad
  const activeSubItem = hasSubItems
    ? (question.items?.find((item) => item.id === activeQuestionItemId) ?? question.items?.[0] ?? null)
    : null
  const [writingText, setWritingText] = useState(question.savedWritingDraft?.writtenAnswerText ?? '')
  const [writingStatus, setWritingStatus] = useState<'local' | 'syncing' | 'synced'>(
    question.savedWritingDraft ? 'synced' : 'local',
  )
  const writingTextRef = useRef(writingText)
  const lastLocalSavedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const lastServerSyncedTextRef = useRef(question.savedWritingDraft?.writtenAnswerText ?? '')
  const onSaveWritingLocalRef = useRef(onSaveWritingLocal)
  const onSaveWritingRef = useRef(onSaveWriting)
  const onWritingTextChangeRef = useRef(onWritingTextChange)
  const [notepad, setNotepad] = useState('')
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
  const inputModeLabel = allowsTranscriptEdit ? 'Ghi âm & rà soát transcript' : 'Chỉ ghi âm giọng nói'
  const examTimerUrgencyClass =
    examRemainingSeconds <= 60 ? 'is-danger' : examRemainingSeconds <= 300 ? 'is-warning' : ''
  const sectionTimerUrgencyClass =
    sectionRemainingSeconds <= 15 ? 'is-danger' : sectionRemainingSeconds <= 60 ? 'is-warning' : ''
  const hasSections = Boolean(ticket.sections?.length && ticket.sectionStates?.length)
  const activeSectionState = ticket.sectionStates?.find(
    (state) => state.sectionId === ticket.activeSectionId || state.status === 'IN_PROGRESS',
  )
  const activeSectionQuestionIds = ticket.questions
    .filter((candidate) => candidate.sectionId === activeSectionState?.sectionId)
    .map((candidate) => candidate.questionId)
  const unansweredInSection = activeSectionQuestionIds.filter(
    (questionId) => !completedMainIds.includes(questionId),
  ).length
  const [showAdvanceConfirm, setShowAdvanceConfirm] = useState(false)
  const [submitConfirmMode, setSubmitConfirmMode] = useState<'submit' | 'final-section' | null>(null)
  const activeSectionDefinition = ticket.sections?.find(
    (section) => section.sectionId === activeSectionState?.sectionId,
  )
  const isFinalSection = Boolean(
    activeSectionState &&
      activeSectionState.sectionOrderIndex ===
        Math.max(...(ticket.sections?.map((section) => section.orderIndex) ?? [activeSectionState.sectionOrderIndex])),
  )
  const sectionTransitionBusy = busy || recording || transcribing || generatingFollowUp || transcriptReviewPending

  const difficultyKey = (question.difficulty ?? '').trim().toLowerCase()
  const difficultyMeta = DIFFICULTY_LABELS[difficultyKey] ?? {
    label: question.difficulty || 'Chuẩn',
    toneClass: 'is-neutral',
  }

  const editEval =
    allowsTranscriptEdit && transcriptReviewPending
      ? evaluateTranscriptEdit(initialTranscript, transcript)
      : null
  const isEditExceeded = editEval?.isExceeded === true

  const safeBufferTotal = questionPolicy.transcriptBufferSeconds || 60
  const bufferProgressPercent = Math.max(0, Math.min(100, (transcriptBufferRemaining / safeBufferTotal) * 100))

  const canUseSpaceShortcut =
    !isWriting && !allMainCompleted && !transcriptReviewPending && !generatingFollowUp && !busy && !transcribing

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
    setNotepad('')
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
  }, [hasSavedWritingDraft, isWriting, onSaveWritingLocal, question.questionId, writingText])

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
  }, [hasSavedWritingDraft, isOnline, isWriting, onSaveWriting, question.questionId])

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

  const resolvedImageUrl = resolveQuestionImageUrl(question.imageUrl, apiBaseUrl)
  const hasQuestionImage = Boolean(resolvedImageUrl) && !activeFollowUp
  const [imageLoadFailed, setImageLoadFailed] = useState(false)

  useEffect(() => {
    setImageLoadFailed(false)
  }, [question.questionId, resolvedImageUrl])

  useEffect(() => {
    if (!showAdvanceConfirm) return
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sectionTransitionBusy) setShowAdvanceConfirm(false)
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [sectionTransitionBusy, showAdvanceConfirm])

  const requestSectionAdvance = () => {
    if (!onAdvanceSection || sectionTransitionBusy) return
    if (requiresSectionAdvanceConfirmation(unansweredInSection)) {
      setShowAdvanceConfirm(true)
      return
    }
    if (isFinalSection) {
      setSubmitConfirmMode('final-section')
      return
    }
    void onAdvanceSection(false)
  }

  return (
    <section className="practice-exam-shell" aria-labelledby="exam-heading">
      {/* ─── Deep Navy Academic Header (matches PracticeSessionPage) ─── */}
      <header className="practice-exam-banner">
        <div className="practice-exam-banner-grid" aria-hidden="true" />
        <div className="practice-exam-banner-inner">
          <div className="practice-exam-banner-top">
            <div className="practice-exam-title-group">
              <p className="practice-exam-eyebrow">{ticket.sessionTitle}</p>
              <h1 id="exam-heading" className="practice-exam-title">
                {ticket.shiftName} · {formatRoomLab(ticket.roomLab)} · Ghế #{ticket.seatNumber}
              </h1>
            </div>

            <div className="practice-exam-banner-meta">
              <span className={`practice-network-pill ${isOnline ? 'is-online' : 'is-offline'}`} role="status">
                {isOnline ? 'Trực tuyến' : 'Ngoại tuyến'}
                {pendingTurnDraftsCount > 0 ? ` · ${pendingTurnDraftsCount} nháp chờ` : ''}
              </span>
              <span
                className={`practice-focus-pill ${blurCount > 0 ? 'is-alert' : ''}`}
                title="Tối đa 3 lần mất tiêu điểm — chạm lần thứ 4 hệ thống tự động khóa vé thi"
              >
                Mất tiêu điểm: {blurCount}/3
              </span>
              <span
                className={`practice-timer-pill ${examTimerUrgencyClass}`}
                role="timer"
                aria-label="Tổng thời gian còn lại của bài thi"
              >
                {hasSections ? 'Tổng đề · ' : 'Còn '}{formatDuration(examRemainingSeconds)}
              </span>
              {hasSections ? (
                <span
                  className={`practice-timer-pill ${sectionTimerUrgencyClass}`}
                  role="timer"
                  aria-label="Thời gian còn lại của phần đang làm"
                >
                  Phần {activeSectionState?.sectionOrderIndex ?? 1} · {formatDuration(sectionRemainingSeconds)}
                  {(activeSectionState?.carryOverSeconds ?? 0) > 0
                    ? ` (+${formatDuration(activeSectionState?.carryOverSeconds ?? 0)} dư)`
                    : ''}
                </span>
              ) : null}
              {slotRemainingSeconds !== null ? (
                <span className={`practice-timer-pill ${slotRemainingSeconds <= 15 ? 'is-danger' : slotRemainingSeconds <= 60 ? 'is-warning' : ''}`} role="timer">
                  Slot · {formatDuration(slotRemainingSeconds)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="practice-exam-progress-row">
            <span className="practice-exam-progress-label">
              Câu {Math.min(questionIndex + 1, Math.max(1, totalQuestions))}/{totalQuestions}
              {activeFollowUp
                ? ` · Đào sâu ${activeFollowUp.followUpIndex}/${activeFollowUp.maxFollowUpQuestions}`
                : ''}
            </span>
            <div
              className="practice-progress-segments"
              role="progressbar"
              aria-label="Tiến độ bài thi chính thức"
              aria-valuemin={0}
              aria-valuemax={totalQuestions}
              aria-valuenow={completedMainCount}
            >
              {Array.from({ length: Math.max(totalQuestions, 1) }).map((_, index) => {
                const stateClass =
                  index < completedMainCount
                    ? 'is-done'
                    : index === questionIndex
                      ? 'is-current'
                      : ''
                return <span key={index} className={`practice-progress-segment ${stateClass}`} />
              })}
            </div>
            <span className="practice-exam-progress-pct">{progressPercent}%</span>
          </div>
        </div>
      </header>

      {hasSections ? (
        <nav className="section-stepper" aria-label="Tiến độ các phần thi">
          {ticket.sections?.map((section) => {
            const state = ticket.sectionStates?.find((candidate) => candidate.sectionId === section.sectionId)
            const status = state?.status ?? 'NOT_STARTED'
            const statusLabel =
              status === 'COMPLETED'
                ? 'Đã hoàn thành'
                : status === 'TIMED_OUT'
                  ? 'Hết giờ'
                  : status === 'IN_PROGRESS'
                    ? 'Đang làm'
                    : 'Chưa mở'
            return (
              <button
                key={section.sectionId}
                className={`section-step is-${status.toLowerCase().replace('_', '-')}`}
                type="button"
                disabled
                aria-current={status === 'IN_PROGRESS' ? 'step' : undefined}
                title="Các phần được mở tuần tự và không thể quay lại"
              >
                <span className="section-step-index">{section.orderIndex}</span>
                <span>
                  <strong>{section.title}</strong>
                  <small>{statusLabel}</small>
                </span>
              </button>
            )
          })}
        </nav>
      ) : null}

      {/* ─── Clean White Main Stage ─── */}
      <div className="practice-exam-body">
        {/* Question Block */}
        <article className={`practice-question-section ${hasQuestionImage ? 'has-image' : ''}`}>
          {hasQuestionImage && resolvedImageUrl ? (
            <figure className="practice-question-figure">
              {!imageLoadFailed ? (
                <img
                  key={`${question.questionId}:${resolvedImageUrl}`}
                  src={resolvedImageUrl}
                  alt={question.imageDescription ?? `Hình minh họa cho ${question.title}`}
                  loading="lazy"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    setImageLoadFailed(true)
                  }}
                />
              ) : (
                <p className="field-hint" role="status">
                  Không thể tải hình minh họa{question.imageDescription ? ` (${question.imageDescription})` : '.'}
                </p>
              )}
              {question.imageDescription ? <figcaption>{question.imageDescription}</figcaption> : null}
            </figure>
          ) : null}

          <div className="practice-question-content-wrap">
            {activeFollowUp ? (
              <div className="practice-parent-context">
                <span className="practice-parent-context-label">
                  Ngữ cảnh câu hỏi chính #{questionIndex + 1}
                </span>
                <strong>{question.title}</strong>
                <p>{question.content}</p>
              </div>
            ) : null}

            <div className="practice-question-meta">
              <span className="practice-meta-eyebrow">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                </svg>
                {activeFollowUp
                  ? `Câu hỏi đào sâu của câu ${questionIndex + 1}`
                  : 'Thi chính thức'}
              </span>

              {!activeFollowUp ? (
                <span className={`practice-diff-pill ${difficultyMeta.toneClass}`}>
                  {difficultyMeta.label}
                </span>
              ) : (
                <span className="practice-followup-pill">
                  Đào sâu {activeFollowUp.followUpIndex}/{activeFollowUp.maxFollowUpQuestions}
                </span>
              )}

              {!activeFollowUp && question.bloomLevel ? (
                <span className="practice-neutral-pill">{question.bloomLevel}</span>
              ) : null}

              <span className="practice-mode-pill">{inputModeLabel}</span>
              {!activeFollowUp && question.questionTypeName ? (
                <span className="practice-neutral-pill">{question.questionTypeName}</span>
              ) : null}
              {!activeFollowUp && typeof question.maxPoints === 'number' ? (
                <span className="practice-neutral-pill">
                  Trọng số {question.maxPoints.toLocaleString('vi-VN')} điểm
                </span>
              ) : null}
            </div>

            {activeFollowUp ? (
              <>
                <h2 className="practice-question-heading">{activeFollowUp.prompt}</h2>
              </>
            ) : (
              <>
                <h2 className="practice-question-heading">{question.title}</h2>
                <p className="practice-question-prompt">{question.content}</p>
                {hasStimulusPanel ? (
                  <div className="v41-stimulus-panel">
                    {hasAudioPrompt ? (
                      <button
                        className="btn btn-secondary" type="button" disabled={playingMedia || busy}
                        onClick={() => {
                          setPlayingMedia(true)
                          void onPlayMedia?.(question.audioObjectKey as string).finally(() => setPlayingMedia(false))
                        }}
                      >
                        {playingMedia ? 'Đang phát…' : 'Phát ngữ liệu âm thanh'}
                      </button>
                    ) : null}
                    {hasSubItems ? (
                      <>
                        <div className="v41-item-tabs" role="tablist" aria-label="Các câu hỏi con">
                          {question.items?.map((item) => (
                            <button key={item.id} type="button" role="tab"
                              aria-selected={item.id === activeSubItem?.id}
                              className={item.id === activeSubItem?.id ? 'is-active' : ''}
                              disabled={item.id !== activeSubItem?.id}
                              onClick={() => onSelectQuestionItem?.(item.id)}>
                              Câu {item.orderIndex}
                            </button>
                          ))}
                        </div>
                        {activeSubItem?.promptText ? (
                          <p className="practice-question-prompt">
                            {activeSubItem.promptText}
                          </p>
                        ) : null}
                      </>
                    ) : null}
                    {hasNotepad ? (
                      <textarea className="v41-notepad" value={notepad} onChange={(event) => setNotepad(event.target.value)}
                        rows={4} aria-label="Ghi chú nháp" placeholder="Ghi chú nháp chỉ lưu trong màn hình này…" />
                    ) : null}
                  </div>
                ) : null}
                {!question.imageUrl && question.imageDescription ? (
                  <p className="field-hint" style={{ marginTop: '0.6rem' }}>
                    Mô tả hình: {question.imageDescription}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </article>

        {/* ─── Answer Interaction Area ─── */}
        <div className="practice-answer-stage">
          {isWriting ? (
            <div className="v41-writing-panel">
              <div className="v41-writing-header">
                <div><strong>Bài viết</strong><span>{writingText.trim() ? writingText.trim().split(/\s+/).length : 0} từ</span></div>
                <span aria-live="polite">
                  {writingStatus === 'syncing' ? 'Đang đồng bộ…' : writingStatus === 'synced' ? 'Đã đồng bộ máy chủ' : 'Đã lưu cục bộ'}
                </span>
              </div>
              <textarea
                value={writingText}
                onChange={(event) => {
                  const nextValue = event.target.value
                  writingTextRef.current = nextValue
                  setWritingText(nextValue)
                  setWritingStatus('local')
                  onWritingTextChange?.(nextValue)
                }}
                disabled={finalizingWriting}
                rows={16}
                aria-label="Nội dung bài viết"
                placeholder="Nhập nội dung bài viết tại đây…"
              />
              <div className="v41-writing-actions">
                <span>Ctrl+S để lưu. Nội dung được mã hóa trên thiết bị.</span>
                <button
                  className="practice-primary-btn"
                  type="button"
                  disabled={busy || finalizingWriting || !writingText.trim()}
                  onClick={() => void onSaveWriting?.(writingText, true)}
                >
                  {finalizingWriting || busy ? 'Đang lưu…' : 'Hoàn thành bài viết →'}
                </button>
              </div>
            </div>
          ) : generatingFollowUp ? (
            <div className="practice-status-card" role="status" aria-live="polite">
              <span className="practice-status-spinner" aria-hidden="true" />
              <div>
                <p className="practice-status-eyebrow">Hệ thống vấn đáp</p>
                <h3>Đang phân tích câu trả lời &amp; chuẩn bị câu hỏi tiếp theo…</h3>
                <p>Vui lòng giữ nguyên cửa sổ thi trong giây lát.</p>
              </div>
            </div>
          ) : allMainCompleted && !hasSections ? (
            <div className="practice-complete-card" role="status">
              <div className="practice-complete-icon" aria-hidden="true">
                ✓
              </div>
              <h3>Đã hoàn thành toàn bộ {totalQuestions} câu hỏi</h3>
              <p>
                Tất cả lượt trả lời đã được tải lên kho lưu trữ và niêm phong SHA-256. Nhấn nút bên dưới để
                nộp bài chính thức và khóa trạm thi.
              </p>
              <button
                className="practice-primary-btn"
                type="button"
                disabled={busy}
                onClick={() => setSubmitConfirmMode('submit')}
              >
                {busy ? 'Đang nộp bài…' : 'Nộp bài và khóa kiosk →'}
              </button>
            </div>
          ) : allowsTranscriptEdit && transcriptReviewPending && editEval ? (
            <div className="practice-buffer-panel" role="region" aria-label="Hiệu đính bản trả lời">
              <div className="practice-buffer-header">
                <div>
                  <p className="practice-buffer-eyebrow">Rà soát trước khi niêm phong</p>
                  <h3>Hiệu đính bản trả lời</h3>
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
                aria-label="Transcript câu trả lời"
              />

              <div className="practice-buffer-footer">
                <span className="practice-buffer-hint">
                  Âm thanh gốc đã được giữ lại để niêm phong SHA-256 cùng bản chữ đã hiệu đính.
                </span>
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
            <div className="practice-voice-stage">
              <button
                type="button"
                className={`practice-mic-orb ${recording ? 'is-recording' : ''} ${transcribing || busy ? 'is-busy' : ''}`}
                aria-pressed={recording}
                aria-label={recording ? 'Dừng ghi âm' : 'Bắt đầu ghi âm'}
                onClick={onToggleRecording}
                disabled={busy || transcribing || generatingFollowUp}
              >
                {transcribing || (busy && !recording) ? (
                  <span className="practice-mic-spinner" aria-hidden="true" />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    width="30"
                    height="30"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={recording ? 'is-pulsing' : ''}
                    aria-hidden="true"
                  >
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" x2="12" y1="19" y2="22" />
                  </svg>
                )}
                <span className="practice-mic-label">
                  {transcribing
                    ? 'Đang nhận diện'
                    : busy && !recording
                      ? 'Đang lưu…'
                      : recording
                        ? formatRecordingTimer(recordingElapsedSeconds)
                        : 'Ghi âm'}
                </span>
              </button>

              <p className="practice-mic-status" aria-live="polite">
                {recording
                  ? 'Nhấn để dừng ghi âm'
                  : transcribing
                    ? 'Đang nhận diện nội dung…'
                    : busy
                      ? 'Đang tải audio và niêm phong SHA-256…'
                      : 'Nhấn để bắt đầu ghi âm'}
              </p>

              <p className="practice-mic-hint">
                Nhấn nút hoặc phím <kbd>Space</kbd> để bật/tắt.{' '}
                {allowsTranscriptEdit
                  ? 'Dừng để rà soát transcript trước khi lưu.'
                  : 'Dừng để niêm phong và chuyển câu tiếp theo.'}
              </p>
            </div>
          )}
        </div>

        {hasSections && activeSectionState?.status === 'IN_PROGRESS' && onAdvanceSection ? (
          <div className="section-completion-bar">
            <div>
              <strong>{activeSectionDefinition?.title ?? `Phần ${activeSectionState.sectionOrderIndex}`}</strong>
              <span>
                {unansweredInSection > 0
                  ? `Còn ${unansweredInSection} câu chưa có câu trả lời.`
                  : 'Tất cả câu trong phần đã có câu trả lời.'}
              </span>
            </div>
            <button
              className="section-advance-btn"
              type="button"
              disabled={sectionTransitionBusy}
              onClick={requestSectionAdvance}
            >
              {sectionTransitionBusy
                ? 'Đang xử lý…'
                : isFinalSection
                  ? 'Hoàn thành phần cuối →'
                  : 'Hoàn thành và sang phần tiếp →'}
            </button>
          </div>
        ) : null}
        {ticket.activeSlotId && onAdvanceSlot ? (
          <div className="section-completion-bar">
            <div><strong>Slot hiện tại</strong><span>Hoàn thành Slot sẽ khóa câu trả lời trong Slot này.</span></div>
            <button className="section-advance-btn" type="button" disabled={sectionTransitionBusy}
              onClick={() => void onAdvanceSlot(false)}>Hoàn thành Slot →</button>
          </div>
        ) : null}
      </div>

      {showAdvanceConfirm ? (
        <div className="section-modal-backdrop" role="presentation">
          <div
            className="section-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="section-confirm-title"
            aria-describedby="section-confirm-description"
          >
            <p className="practice-buffer-eyebrow">Xác nhận khóa phần</p>
            <h2 id="section-confirm-title">Vẫn còn {unansweredInSection} câu chưa trả lời</h2>
            <p id="section-confirm-description">
              Các câu trống sẽ được ghi nhận 0 điểm. Sau khi hoàn thành, bạn không thể quay lại phần này;
              thời gian còn dư của phần này sẽ không được chuyển sang phần tiếp theo.
            </p>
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
                  void onAdvanceSection?.(true)
                }}
              >
                Xác nhận hoàn thành phần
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
