import { useExamText } from '../i18n/exam'

interface WaitingTicketScreenProps {
  studentName: string
  busy: boolean
  onRetry: () => Promise<void>
  onReturnToSignIn?: () => void
}

export function WaitingTicketScreen({
  studentName,
  busy,
  onRetry,
  onReturnToSignIn,
}: WaitingTicketScreenProps) {
  const t = useExamText()
  return (
    <section className="card state-card" aria-labelledby="waiting-heading">
      <div className="state-icon state-icon-warning" aria-hidden="true">
        ⏳
      </div>
      <div>
        <span className="badge badge-warning">{t('Đang chờ cấp vé thi', 'Waiting for exam ticket')}</span>
      </div>
      <h2 id="waiting-heading">{t('Chưa có vé thi khả dụng', 'No exam ticket available')}</h2>
      <p>
        {t('Xin chào', 'Hello')} <strong>{studentName || t('Sinh viên', 'Student')}</strong>,
        {' '}{t('tài khoản của bạn đã đăng nhập thành công nhưng hiện chưa có vé thi được phân bổ hoặc ca thi chưa đến giờ mở đề.',
          'you are signed in. Your exam ticket has not been assigned yet or the exam is not open.')}
      </p>
      <div className="state-actions">
        <button className="btn btn-primary" type="button" onClick={onRetry} disabled={busy}>
          {busy ? t('Đang kiểm tra…', 'Checking…') : t('Kiểm tra lại vé thi', 'Check for exam ticket')}
        </button>
        {onReturnToSignIn ? (
          <button className="btn btn-secondary" type="button" onClick={onReturnToSignIn} disabled={busy}>
            {t('Quay về đăng nhập', 'Back to sign-in')}
          </button>
        ) : null}
      </div>
    </section>
  )
}
