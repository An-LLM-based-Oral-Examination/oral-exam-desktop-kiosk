import { ExamIcon } from './ExamIcon'
import { evaluateWritingWordCount, parseWritingWordLimits } from '../utils/authoring-config'

interface WritingAnswerPanelProps {
  value: string
  authoringConfigJson?: string | Record<string, unknown> | null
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

export function WritingAnswerPanel({
  value,
  authoringConfigJson,
  busy,
  finalizing,
  submitted,
  syncState = 'local',
  saveMessage = '',
  savingLocal = false,
  onSaveLocal,
  recovering = false,
  recoveryFailed = false,
  onRetryRecovery,
  onChange,
  onSubmit,
}: WritingAnswerPanelProps) {
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  const wordLimits = parseWritingWordLimits(authoringConfigJson)
  const wordEvaluation = evaluateWritingWordCount(wordCount, wordLimits)

  return (
    <div className="v41-writing-panel">
      <div className="v41-writing-header">
        <div>
          <ExamIcon name="write" size={18} />
          <strong>Bài viết</strong>
        </div>
        <div className="exam-word-metrics">
          <span className="exam-word-count">{wordCount} từ</span>
          {wordEvaluation.targetLabel ? (
            <span className="exam-word-target">{wordEvaluation.targetLabel}</span>
          ) : null}
          {wordEvaluation.statusLabel ? (
            <span
              className={`exam-word-status is-${wordEvaluation.status}`}
              role="status"
            >
              {wordEvaluation.statusLabel}
            </span>
          ) : null}
        </div>
      </div>
      {recovering ? <p role="status">Đang khôi phục bài viết đã lưu trên máy. Vui lòng chờ trước khi nhập.</p> : null}
      {recoveryFailed ? (
        <div role="alert">
          <p>Chưa đọc được bài viết đã lưu trên máy. Hãy thử lại hoặc báo Giám thị; dữ liệu hiện có chưa bị thay đổi.</p>
          <button type="button" className="btn btn-ghost" onClick={onRetryRecovery}>Thử khôi phục lại</button>
        </div>
      ) : null}
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={finalizing || submitted || recovering || recoveryFailed}
        rows={5}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="off"
        aria-label="Nội dung bài viết"
        placeholder="Nhập nội dung bài viết tại đây…"
      />
      <div className="v41-writing-actions">
        <button
          className="btn btn-secondary"
          type="button"
          onClick={onSaveLocal}
          disabled={!onSaveLocal || savingLocal || busy || finalizing || submitted || recovering || recoveryFailed}
        >
          {savingLocal ? 'Đang lưu…' : 'Lưu bản nháp'}
        </button>
        <button
          className="practice-primary-btn"
          type="button"
          disabled={busy || finalizing || submitted || recovering || recoveryFailed || !value.trim()}
          onClick={onSubmit}
        >
          {submitted ? 'Đã nộp bài viết' : finalizing || busy ? 'Đang nộp…' : 'Hoàn thành bài viết →'}
        </button>
      </div>
      {saveMessage ? <p role="status" aria-live="polite">{saveMessage}</p> : null}
      {!recovering && !recoveryFailed && !submitted && (value.trim() || syncState !== 'local') ? (
        <p className={`exam-writing-sync is-${syncState}`} role="status">
          <span aria-hidden="true" />
          {syncState === 'synced'
            ? 'Bản nháp đã được đồng bộ.'
            : syncState === 'syncing'
              ? 'Đang đồng bộ bản nháp…'
              : value.trim()
                ? 'Bản nháp có thay đổi chưa đồng bộ.'
                : ''}
        </p>
      ) : null}
    </div>
  )
}
