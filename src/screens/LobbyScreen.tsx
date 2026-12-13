import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatExamTimeRange, formatRoomLab, normalizeShiftStatus } from '../utils/formatters'

interface LobbyScreenProps {
  ticket: StudentWorkstationTicket
  offlineDraftAvailable: boolean
  hasCompleteDraft: boolean
  refreshingTicket?: boolean
  busy?: boolean
  mediaCacheState?: 'idle' | 'caching' | 'ready' | 'error'
  onStart: () => Promise<void>
  onResumeSubmit: () => Promise<void>
  onRefreshTicket?: () => Promise<void>
  onRetryMediaCache?: () => void
  onReturnToSignIn?: () => void
}

const SHIFT_STATUS_LABELS: Record<string, string> = {
  scheduled: 'Chưa mở ca',
  in_progress: 'Đang diễn ra',
  completed: 'Đã kết thúc',
  cancelled: 'Đã hủy',
}

function formatShiftStatusLabel(status: string): string {
  return SHIFT_STATUS_LABELS[status.trim().toLowerCase()] ?? status
}

function formatStudentWorkStatus(ticket: StudentWorkstationTicket, hasPendingDraft: boolean): string {
  if (ticket.status === 'LOCKED') return 'Bài thi đang bị khóa'
  if (['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'].includes(ticket.status)) return 'Đã nộp bài'
  if (hasPendingDraft) return 'Đang chờ đồng bộ'
  if (ticket.status === 'IN_PROGRESS') return 'Sẵn sàng vào thi'
  return 'Chưa bắt đầu'
}

export function LobbyScreen({
  ticket,
  offlineDraftAvailable,
  hasCompleteDraft,
  refreshingTicket = false,
  busy = false,
  mediaCacheState = 'ready',
  onStart,
  onResumeSubmit,
  onRefreshTicket,
  onRetryMediaCache,
  onReturnToSignIn,
}: LobbyScreenProps) {
  const normalizedShiftStatus = normalizeShiftStatus(ticket.shiftStatus)
  const isShiftTerminated = normalizedShiftStatus === 'completed' || normalizedShiftStatus === 'cancelled'
  const isWaitingForProctorAttendance = ticket.status === 'SCHEDULED'
  const isWaitingForExamPublish =
    isShiftTerminated ||
    ticket.questions.length === 0 ||
    normalizedShiftStatus !== 'in_progress' ||
    ticket.isExamPublished === false
  const roomLabel = formatRoomLab(ticket.roomLab)
  const canReturnToSignIn = !ticket.examStartedAt && !offlineDraftAvailable && !hasCompleteDraft

  return (
    <section aria-labelledby="lobby-heading">
      <div className="ticket-hero">
        <div className="ticket-hero-copy">
          <span className="ticket-kicker">Phòng chờ thí sinh</span>
          <h2 id="lobby-heading">{ticket.sessionTitle}</h2>
          <p>{ticket.shiftName} · {formatExamTimeRange(ticket.startTime, ticket.endTime)}</p>
        </div>
        <div className="seat-badge" aria-label={`Phòng thi ${roomLabel}, số ghế ${ticket.seatNumber}`}>
          <span>Số ghế</span>
          <strong>{ticket.seatNumber}</strong>
          <span>{roomLabel}</span>
        </div>
      </div>

      <div className="ticket-body">
        <div className="meta-grid meta-grid-compact">
          <div className="meta-tile">
            <span>Trạng thái bài làm</span>
            <strong>
              {isWaitingForProctorAttendance
                ? 'Đang chờ Giám thị điểm danh'
                : formatStudentWorkStatus(ticket, offlineDraftAvailable)}
            </strong>
          </div>
        </div>

        {isShiftTerminated ? (
          <div className="rules-note" role="alert">
            <strong>{normalizedShiftStatus === 'cancelled' ? 'Ca thi đã bị hủy.' : 'Ca thi đã kết thúc.'}</strong>
          </div>
        ) : mediaCacheState === 'error' ? (
          <div className="rules-note" role="alert">
            <strong>Không thể tải âm thanh. Hãy thử lại hoặc báo Giám thị.</strong>
          </div>
        ) : isWaitingForProctorAttendance ? (
          <div className="rules-note" role="status">
            <strong>Đã hoàn tất kiểm tra thiết bị.</strong> Vui lòng chờ Giám thị điểm danh.
          </div>
        ) : isWaitingForExamPublish ? (
          <div className="rules-note" role="status">
            <strong>Ca thi chưa bắt đầu.</strong> Vui lòng chờ Giám thị.
          </div>
        ) : (
          <div className="rules-note">
            <strong>Lưu ý phòng thi:</strong> Không chuyển đổi cửa sổ hoặc thoát toàn màn hình trong lúc làm bài.
            Mọi hành động có dấu hiệu vi phạm sẽ được ghi lại.
          </div>
        )}

        <div className="action-bar">
          {canReturnToSignIn && onReturnToSignIn ? (
            <button className="btn btn-secondary" type="button" onClick={onReturnToSignIn} disabled={busy}>
              Quay về đăng nhập
            </button>
          ) : null}
          {!isShiftTerminated && mediaCacheState === 'error' && onRetryMediaCache ? (
            <button className="btn btn-secondary" type="button" onClick={onRetryMediaCache}>
              Thử tải lại âm thanh
            </button>
          ) : null}
          {(isWaitingForProctorAttendance || isWaitingForExamPublish) && !isShiftTerminated && onRefreshTicket ? (
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy || refreshingTicket}
              onClick={onRefreshTicket}
            >
              {refreshingTicket ? 'Đang kiểm tra đề…' : 'Làm mới trạng thái đề'}
            </button>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={busy || isWaitingForProctorAttendance || isWaitingForExamPublish || mediaCacheState === 'caching' || mediaCacheState === 'error'}
            onClick={hasCompleteDraft ? onResumeSubmit : onStart}
          >
            {isShiftTerminated
              ? `Ca thi ${formatShiftStatusLabel(ticket.shiftStatus).toLowerCase()}`
              : isWaitingForProctorAttendance
                ? 'Đang chờ Giám thị điểm danh…'
                : isWaitingForExamPublish
                ? 'Đang chờ mở ca & phát đề…'
                : mediaCacheState === 'caching'
                  ? 'Đang chuẩn bị bài thi…'
                  : hasCompleteDraft
                    ? 'Tiếp tục hoàn tất bài →'
                    : 'Bắt đầu làm bài →'}
          </button>
        </div>
      </div>
    </section>
  )
}
