import { useExamText } from '../i18n/exam'

interface SubmittedScreenProps {
  isExitPending: boolean
  onExit: () => Promise<void>
}

export function SubmittedScreen({ isExitPending, onExit }: SubmittedScreenProps) {
  const t = useExamText()
  return (
    <section className="card state-card" aria-labelledby="submitted-heading">
      <div className="state-icon state-icon-success" aria-hidden="true">
        ✓
      </div>
      <div>
        <span className="badge badge-success">{t('Đã nộp bài thành công', 'Exam submitted')}</span>
      </div>
      <h2 id="submitted-heading">{t('Bài làm đã được lưu an toàn', 'Your answers have been saved')}</h2>
      <p>{t('Bài thi đã được tiếp nhận. Ứng dụng không hiển thị điểm; kết quả sẽ được nhà trường công bố theo quy định.', 'Your submission has been received. Your school will publish the results separately.')}</p>
      <div className="state-actions">
        <button className="btn btn-primary" type="button" onClick={onExit} disabled={isExitPending}>
          {isExitPending ? t('Đang đóng ứng dụng…', 'Closing application…') : t('Kết thúc phiên và đóng ứng dụng', 'End session and close application')}
        </button>
      </div>
    </section>
  )
}
