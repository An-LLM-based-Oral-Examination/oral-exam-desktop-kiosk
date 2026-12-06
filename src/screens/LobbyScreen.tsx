import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatDateTime, formatRoomLab, normalizeShiftStatus } from '../utils/formatters'

interface LobbyScreenProps {
  ticket: StudentWorkstationTicket
  offlineDraftAvailable: boolean
  hasCompleteDraft: boolean
  refreshingTicket?: boolean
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

export function LobbyScreen({
  ticket,
  offlineDraftAvailable,
  hasCompleteDraft,
  refreshingTicket = false,
  mediaCacheState = 'ready',
  onStart,
  onResumeSubmit,
  onRefreshTicket,
  onRetryMediaCache,
  onReturnToSignIn,
}: LobbyScreenProps) {
  const normalizedShiftStatus = normalizeShiftStatus(ticket.shiftStatus)
  const isShiftTerminated = normalizedShiftStatus === 'completed' || normalizedShiftStatus === 'cancelled'
  const isWaitingForExamPublish =
    isShiftTerminated ||
    ticket.questions.length === 0 ||
    normalizedShiftStatus !== 'in_progress' ||
    ticket.isExamPublished === false
  const roomLabel = formatRoomLab(ticket.roomLab)

  return (
    <section aria-labelledby="lobby-heading">
      <div className="ticket-hero">
        <div className="ticket-hero-copy">
          <span className="ticket-kicker">Phòng chờ thí sinh</span>
          <h2 id="lobby-heading">{ticket.sessionTitle}</h2>
          <p>
            {ticket.shiftName} · {formatDateTime(ticket.startTime)} – {formatDateTime(ticket.endTime)}
          </p>
        </div>
        <div className="seat-badge" aria-label={`Phòng thi ${roomLabel}, số ghế ${ticket.seatNumber}`}>
          <span>Số ghế</span>
          <strong>{ticket.seatNumber}</strong>
          <span>{roomLabel}</span>
        </div>
      </div>

      <div className="ticket-body">
        <div className="meta-grid">
          <div className="meta-tile">
            <span>Mã đề</span>
            <strong>{ticket.examCode?.trim() || 'Đang cấp phát'}</strong>
          </div>
          <div className="meta-tile">
            <span>Số lượng câu hỏi</span>
            <strong>
              {ticket.questions.length > 0 ? `${ticket.questions.length} câu hỏi` : 'Đang chờ phát đề'}
            </strong>
          </div>
          <div className="meta-tile">
            <span>Bản sao lưu cục bộ</span>
            <strong>{offlineDraftAvailable ? 'Đã khôi phục bản nháp' : 'Sẵn sàng lưu an toàn'}</strong>
          </div>
        </div>

        {isShiftTerminated ? (
          <div className="rules-note" role="alert">
            <strong>Ca thi không còn mở ({formatShiftStatusLabel(ticket.shiftStatus)}):</strong> Không thể bắt
            đầu làm bài cho ca thi này. Vui lòng báo Giám thị hoặc Cán bộ Khảo thí.
          </div>
        ) : mediaCacheState === 'error' ? (
          <div className="rules-note" role="alert">
            <strong>Chưa tải được ngữ liệu âm thanh của đề thi:</strong> Vui lòng kiểm tra kết nối mạng và nhấn{' '}
            <em>Thử tải lại âm thanh</em>. Nếu vẫn lỗi, hãy báo Giám thị hoặc Cán bộ Khảo thí.
          </div>
        ) : isWaitingForExamPublish ? (
          <div className="rules-note" role="status">
            <strong>Đã điểm danh thành công:</strong> Ca thi đang ở trạng thái chờ mở hoặc chưa công bố bộ đề
            ({formatShiftStatusLabel(ticket.shiftStatus)}). Hệ thống đang tự động kiểm tra định kỳ để nhận đề ngay
            khi Cán bộ Khảo thí mở ca.
          </div>
        ) : (
          <div className="rules-note">
            <strong>Lưu ý phòng thi:</strong> Không chuyển đổi cửa sổ hoặc thoát toàn màn hình trong lúc làm
            bài. Sau khi nộp bài, hệ thống tự niêm phong âm thanh và không hiển thị điểm tại máy thi.
          </div>
        )}

        <div className="action-bar">
          {(isShiftTerminated || mediaCacheState === 'error') && onReturnToSignIn ? (
            <button className="btn btn-secondary" type="button" onClick={onReturnToSignIn}>
              Quay về đăng nhập
            </button>
          ) : null}
          {!isShiftTerminated && mediaCacheState === 'error' && onRetryMediaCache ? (
            <button className="btn btn-secondary" type="button" onClick={onRetryMediaCache}>
              Thử tải lại âm thanh
            </button>
          ) : null}
          {isWaitingForExamPublish && !isShiftTerminated && onRefreshTicket ? (
            <button
              className="btn btn-secondary"
              type="button"
              disabled={refreshingTicket}
              onClick={onRefreshTicket}
            >
              {refreshingTicket ? 'Đang kiểm tra đề…' : 'Làm mới trạng thái đề'}
            </button>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={isWaitingForExamPublish || mediaCacheState === 'caching' || mediaCacheState === 'error'}
            onClick={hasCompleteDraft ? onResumeSubmit : onStart}
          >
            {isShiftTerminated
              ? `Ca thi ${formatShiftStatusLabel(ticket.shiftStatus).toLowerCase()}`
              : isWaitingForExamPublish
                ? 'Đang chờ mở ca & phát đề…'
                : mediaCacheState === 'caching'
                  ? 'Đang tải ngữ liệu âm thanh…'
                  : hasCompleteDraft
                    ? 'Gửi lại bản nháp đã lưu →'
                    : 'Bắt đầu làm bài →'}
          </button>
        </div>
      </div>
    </section>
  )
}
