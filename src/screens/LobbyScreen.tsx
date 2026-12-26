import { useExamText } from '../i18n/exam'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatExamTimeRange, formatRoomLab, normalizeShiftStatus } from '../utils/formatters'

interface LobbyScreenProps {
  ticket: StudentWorkstationTicket
  nowMs?: number
  offlineDraftAvailable: boolean
  hasCompleteDraft: boolean
  microphoneReady?: boolean
  refreshingTicket?: boolean
  awaitingPaper?: boolean
  busy?: boolean
  mediaCacheState?: 'idle' | 'caching' | 'ready' | 'error'
  onStart: () => Promise<void>
  onResumeSubmit: () => Promise<void>
  onRefreshTicket?: () => Promise<void>
  onRetryMediaCache?: () => void
  onReturnToSignIn?: () => void
}

function formatStudentWorkStatus(t: ReturnType<typeof useExamText>, ticket: StudentWorkstationTicket, hasPendingDraft: boolean): string {
  if (ticket.status === 'LOCKED') return t('Bài thi đang bị khóa', 'Exam locked')
  if (['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'].includes(ticket.status)) return t('Đã nộp bài', 'Submitted')
  if (hasPendingDraft) return t('Đang chờ đồng bộ', 'Waiting to sync')
  if (ticket.status === 'IN_PROGRESS') return t('Sẵn sàng vào thi', 'Ready to start')
  return t('Chưa bắt đầu', 'Not started')
}

export function LobbyScreen({
  ticket,
  nowMs = Date.parse(ticket.serverTimeUtc),
  offlineDraftAvailable,
  hasCompleteDraft,
  microphoneReady = true,
  refreshingTicket = false,
  awaitingPaper = false,
  busy = false,
  mediaCacheState = 'ready',
  onStart,
  onResumeSubmit,
  onRefreshTicket,
  onRetryMediaCache,
  onReturnToSignIn,
}: LobbyScreenProps) {
  const t = useExamText()
  const normalizedShiftStatus = normalizeShiftStatus(ticket.shiftStatus)
  const isShiftTerminated = normalizedShiftStatus === 'completed' || normalizedShiftStatus === 'cancelled'
  const isWaitingForProctorAttendance = ticket.status === 'SCHEDULED'
  const secondsToStart = ticket.examStartedAt ? 0 : Math.max(0, Math.ceil((Date.parse(ticket.startTime) - nowMs) / 1000))
  const countdown = secondsToStart > 0 && Number.isFinite(secondsToStart)
    ? `${Math.floor(secondsToStart / 60)}:${String(secondsToStart % 60).padStart(2, '0')}` : null
  const isWaitingForExamPublish =
    secondsToStart !== 0 ||
    isShiftTerminated ||
    ticket.questions.length === 0 ||
    normalizedShiftStatus !== 'in_progress' ||
    ticket.isExamPublished === false
  const room = formatRoomLab(ticket.roomLab)
  const roomLabel = t(room, room.replace(/^Phòng thi$/i, 'Exam room').replace(/^Phòng\b/i, 'Room'))
  const canReturnToSignIn = !ticket.examStartedAt && !offlineDraftAvailable && !hasCompleteDraft
  const needsMic = !microphoneReady && !hasCompleteDraft
  const statusLabel = () => {
    if (isShiftTerminated) return normalizedShiftStatus === 'cancelled'
      ? t('Ca thi đã hủy', 'Session cancelled') : t('Ca thi đã kết thúc', 'Session ended')
    if (isWaitingForProctorAttendance) return t('Đang chờ Giám thị điểm danh', 'Waiting for proctor check-in')
    if (countdown) return t(`Bắt đầu sau ${countdown}`, `Starts in ${countdown}`)
    if (isWaitingForExamPublish) return t('Đang chờ mở ca & phát đề', 'Waiting for the exam to open')
    if (needsMic) return t('Cần kiểm tra lại mic', 'Microphone test required')
    if (mediaCacheState === 'error') return t('Chưa tải được âm thanh', 'Audio unavailable')
    if (mediaCacheState === 'caching') return t('Đang chuẩn bị bài thi', 'Preparing your exam')
    if (awaitingPaper) return t('Đang chờ tải đề', 'Waiting for exam content')
    return formatStudentWorkStatus(t, ticket, offlineDraftAvailable)
  }

  return (
    <section aria-labelledby="lobby-heading">
      <div className="ticket-hero">
        <div className="ticket-hero-copy">
          <span className="ticket-kicker">{t('Phòng chờ thí sinh', 'Exam waiting room')}</span>
          <h2 id="lobby-heading">{ticket.sessionTitle}</h2>
          <p>{ticket.shiftName} · {formatExamTimeRange(ticket.startTime, ticket.endTime)}</p>
        </div>
        <div className="seat-badge" aria-label={t(`Phòng thi ${roomLabel}, số ghế ${ticket.seatNumber}`, `${roomLabel}, seat ${ticket.seatNumber}`)}>
          <span>{t('Số ghế', 'Seat')}</span>
          <strong>{ticket.seatNumber}</strong>
          <span>{roomLabel}</span>
        </div>
      </div>

      <div className="ticket-body">
        <div className="meta-grid meta-grid-compact">
          <div className="meta-tile">
            <span>{t('Trạng thái bài làm', 'Exam status')}</span>
            <strong>{statusLabel()}</strong>
          </div>
        </div>

        {isShiftTerminated ? (
          <div className="rules-note" role="alert">
            <strong>{normalizedShiftStatus === 'cancelled' ? t('Ca thi đã bị hủy.', 'Exam session cancelled.') : t('Ca thi đã kết thúc.', 'Exam session ended.')}</strong>
          </div>
        ) : mediaCacheState === 'error' ? (
          <div className="rules-note" role="alert">
            <strong>{t('Không thể tải âm thanh. Hãy thử lại hoặc báo Giám thị.', 'Could not load audio. Try again or contact your proctor.')}</strong>
          </div>
        ) : needsMic ? (
          <div className="rules-note" role="status">{t('Vui lòng kiểm tra lại mic trước khi bắt đầu.', 'Test your microphone again before starting.')}</div>
        ) : isWaitingForProctorAttendance ? (
          <div className="rules-note" role="status">
            <strong>{t('Đã hoàn tất kiểm tra thiết bị.', 'Device checks complete.')}</strong>
          </div>
        ) : isWaitingForExamPublish ? (
          <div className="rules-note" role="status">
            <strong>{t('Ca thi chưa bắt đầu.', 'The exam session has not started.')}</strong>
          </div>
        ) : (
          <div className="rules-note">
            <strong>{t('Lưu ý phòng thi:', 'Exam rules')}</strong>{' '}
            {t('Không chuyển đổi cửa sổ hoặc thoát toàn màn hình trong lúc làm bài. Mọi hành động có dấu hiệu vi phạm sẽ được ghi lại.',
              'Do not switch windows or leave full screen during the exam. Suspected violations will be recorded.')}
          </div>
        )}

        {awaitingPaper && (
          <p role="status">
            {t('Đồng hồ thi vẫn chạy.', 'The exam clock is running.')} {busy
              ? t('Đang tải đề…', 'Loading exam…')
              : t('Chưa tải được đề. Hãy thử lại hoặc báo Giám thị.', 'Could not load the exam. Try again or contact your proctor.')}
          </p>
        )}
        <div className="action-bar">
          {!awaitingPaper && canReturnToSignIn && onReturnToSignIn ? (
            <button className="btn btn-secondary" type="button" onClick={onReturnToSignIn} disabled={busy}>
              {t('Quay về đăng nhập', 'Back to sign-in')}
            </button>
          ) : null}
          {!isShiftTerminated && mediaCacheState === 'error' && onRetryMediaCache ? (
            <button className="btn btn-secondary" type="button" onClick={onRetryMediaCache}>
              {t('Thử tải lại âm thanh', 'Reload audio')}
            </button>
          ) : null}
          {(isWaitingForProctorAttendance || isWaitingForExamPublish) && !isShiftTerminated && onRefreshTicket ? (
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy || refreshingTicket}
              onClick={onRefreshTicket}
            >
              {refreshingTicket ? t('Đang kiểm tra đề…', 'Checking exam…') : t('Làm mới trạng thái đề', 'Refresh exam status')}
            </button>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy || needsMic || isWaitingForProctorAttendance || isWaitingForExamPublish || mediaCacheState === 'caching' || mediaCacheState === 'error'}
            onClick={hasCompleteDraft ? onResumeSubmit : onStart}
          >
            {isShiftTerminated
              ? (normalizedShiftStatus === 'cancelled' ? t('Ca thi đã hủy', 'Session cancelled') : t('Ca thi đã kết thúc', 'Session ended'))
              : isWaitingForProctorAttendance
                ? t('Đang chờ Giám thị điểm danh…', 'Waiting for proctor check-in…')
                : countdown
                ? t('Chờ đến giờ thi', 'Waiting for start time')
                : isWaitingForExamPublish
                ? t('Đang chờ mở ca & phát đề…', 'Waiting for the exam to open…')
                : mediaCacheState === 'caching'
                  ? t('Đang chuẩn bị bài thi…', 'Preparing your exam…')
                  : hasCompleteDraft
                    ? t('Tiếp tục hoàn tất bài →', 'Resume submission →')
                    : awaitingPaper ? t('Tải lại đề →', 'Reload exam →') : t('Bắt đầu làm bài →', 'Start exam →')}
          </button>
        </div>
      </div>
    </section>
  )
}
