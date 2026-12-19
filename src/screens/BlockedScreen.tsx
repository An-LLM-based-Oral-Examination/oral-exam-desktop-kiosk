import { useExamText, useExamMessage } from '../i18n/exam'
import type { BlockReason } from '../types/kiosk.types'

interface BlockedScreenProps {
  blurCount: number
  reason: BlockReason
  detailMessage?: string
  checkingStatus: boolean
  onCheckStatus: () => Promise<void>
  onReturnToSignIn: () => void
}

export function BlockedScreen({
  blurCount,
  reason,
  detailMessage,
  checkingStatus,
  onCheckStatus,
  onReturnToSignIn,
}: BlockedScreenProps) {
  const t = useExamText()
  const localize = useExamMessage()
  const badgeText =
    reason === 'BYOD_CONFLICT'
      ? t('Thiết bị không khớp', 'Device mismatch')
      : reason === 'SERVER_LOCKED'
        ? t('Phiên thi đã được khóa từ hệ thống', 'Session locked by the system')
        : blurCount > 0
          ? t(`Đình chỉ an ninh · ${blurCount} lần mất tiêu điểm`, `Security suspension · Focus loss count: ${blurCount}`)
          : t('Đình chỉ an ninh', 'Security suspension')

  const heading =
    reason === 'BYOD_CONFLICT'
      ? t('Thiết bị không khớp phiên thi', 'Device does not match this exam session')
      : reason === 'SERVER_LOCKED'
        ? t('Phiên thi đã tạm dừng', 'Exam paused')
        : t('Phiên thi đã bị tạm khóa', 'Exam temporarily locked')

  return (
    <section className="card state-card" aria-labelledby="blocked-heading">
      <div className="state-icon state-icon-danger" aria-hidden="true">
        !
      </div>
      <div>
        <span className="badge badge-danger">{badgeText}</span>
      </div>
      <h2 id="blocked-heading">{heading}</h2>
      <p>
        {detailMessage ? localize(detailMessage) :
          t('Phiên thi đã tạm khóa do phát hiện vi phạm môi trường thi. Vui lòng giữ nguyên trạng thái máy và báo ngay cho Giám thị.', 'Your exam was locked due to an exam environment violation. Leave your device as it is and notify the proctor immediately.')}
      </p>
      <div className="state-actions">
        <button className="btn btn-primary" type="button" onClick={onCheckStatus} disabled={checkingStatus}>
          {checkingStatus ? t('Đang kiểm tra trạng thái…', 'Checking status…') : t('Kiểm tra lại trạng thái vé', 'Check ticket status')}
        </button>
        <button className="btn btn-secondary" type="button" onClick={onReturnToSignIn} disabled={checkingStatus}>
          {t('Quay về đăng nhập', 'Back to sign-in')}
        </button>
      </div>
    </section>
  )
}
