import { evaluateWritingWordCount, parseWritingWordLimits } from '../utils/authoring-config'
import { useExamText } from '../i18n/exam'
import { ExamIcon } from './ExamIcon'

interface WritingAnswerPanelProps {
  value: string
  authoringConfigJson?: unknown
  transitioning?: boolean
  busy: boolean
  finalizing: boolean
  submitted: boolean
  syncState?: 'local' | 'syncing' | 'synced'
  saveMessage?: string
  savingLocal?: boolean
  onSaveLocal?: () => void
  recovering?: boolean
  recoveryFailed?: boolean
  onRetryRecovery?: () => void
  onChange: (value: string) => void
  onSubmit: () => void
}

export function WritingAnswerPanel({ value, authoringConfigJson, transitioning, busy, finalizing, submitted, syncState = 'local', saveMessage = '', savingLocal = false, onSaveLocal, recovering = false, recoveryFailed = false, onRetryRecovery, onChange, onSubmit }: WritingAnswerPanelProps) {
  const t = useExamText()
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  const limits = parseWritingWordLimits(authoringConfigJson)
  const evaluation = evaluateWritingWordCount(wordCount, limits)
  const { minWords, maxWords } = limits
  const goal = minWords && maxWords ? `Target: ${minWords}–${maxWords} words`
    : minWords ? `Minimum: ${minWords} words` : `Maximum: ${maxWords} words`
  const status = evaluation.status === 'under' ? `Below minimum by ${(minWords ?? 0) - wordCount}`
    : evaluation.status === 'over' ? `Above target by ${wordCount - (maxWords ?? 0)}` : 'Target met'
  return (
    <div className="v41-writing-panel">
      <div className="v41-writing-header"><div><ExamIcon name="write" size={18} /><strong>{t('Bài viết', 'Your essay')}</strong></div>
        <div className="exam-word-metrics">
          <span className="exam-word-count">{wordCount} {t('từ', wordCount === 1 ? 'word' : 'words')}</span>
          {evaluation.targetLabel && <span>{t(evaluation.targetLabel, goal)}</span>}
          {evaluation.statusLabel && <span className={`exam-word-status is-${evaluation.status}`}>{t(evaluation.statusLabel, status)}</span>}
        </div></div>
      {recovering ? <p role="status">{t('Đang khôi phục bài viết đã lưu trên máy.', 'Restoring your local draft.')}</p> : null}
      {recoveryFailed ? <div role="alert"><p>{t('Chưa đọc được bài viết đã lưu trên máy. Dữ liệu hiện có chưa bị thay đổi.', 'Unable to read your local draft. Your existing data is unchanged.')}</p>
        <button type="button" className="btn btn-ghost" onClick={onRetryRecovery}>{t('Thử khôi phục lại', 'Retry recovery')}</button></div> : null}
      <textarea value={value} onChange={(event) => onChange(event.target.value)} disabled={transitioning || finalizing || submitted || recovering || recoveryFailed}
        rows={5} spellCheck={false} autoCorrect="off" autoCapitalize="none" autoComplete="off"
        aria-label={t('Nội dung bài viết', 'Essay text')} />
      <div className="v41-writing-actions">
        <button className="btn btn-secondary" type="button" onClick={onSaveLocal}
          disabled={!onSaveLocal || savingLocal || busy || finalizing || submitted || recovering || recoveryFailed}>
          {savingLocal ? t('Đang lưu…', 'Saving…') : t('Lưu bản nháp', 'Save draft')}
        </button>
        <button className="practice-primary-btn" type="button"
          disabled={busy || finalizing || submitted || recovering || recoveryFailed || !value.trim()} onClick={onSubmit}>
          {submitted ? t('Đã nộp bài viết', 'Essay submitted') : finalizing || busy ? t('Đang nộp…', 'Submitting…') : t('Hoàn thành bài viết →', 'Finish essay →')}
        </button>
      </div>
      {saveMessage ? <p role="status" aria-live="polite">{saveMessage}</p> : null}
      {!recovering && !recoveryFailed && !submitted && (value.trim() || syncState !== "local") ? <p className={`exam-writing-sync is-${syncState}`} role="status">
        <span aria-hidden="true" />{syncState === 'synced' ? t('Bản nháp đã được đồng bộ.', 'Draft synced.') : syncState === 'syncing' ? t('Đang đồng bộ bản nháp…', 'Syncing draft…') : value.trim() ? t('Bản nháp có thay đổi chưa đồng bộ.', 'Your draft has unsynced changes.') : ''}
      </p> : null}
    </div>
  )
}
