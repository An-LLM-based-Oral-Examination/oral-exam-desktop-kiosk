import { ExamIcon } from './ExamIcon'

interface WritingAnswerPanelProps {
  value: string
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

export function WritingAnswerPanel({ value, busy, finalizing, submitted, syncState = 'local', saveMessage = '', savingLocal = false, onSaveLocal, recovering = false, recoveryFailed = false, onRetryRecovery, onChange, onSubmit }: WritingAnswerPanelProps) {
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  return (
    <div className="v41-writing-panel">
      <div className="v41-writing-header"><div><ExamIcon name="write" size={18} /><strong>Bài viết</strong></div><span className="exam-word-count">{wordCount} từ</span></div>
      {recovering ? <p role="status">Đang khôi phục bài viết đã lưu trên máy.</p> : null}
      {recoveryFailed ? <div role="alert"><p>Chưa đọc được bài viết đã lưu trên máy. Dữ liệu hiện có chưa bị thay đổi.</p>
        <button type="button" className="btn btn-ghost" onClick={onRetryRecovery}>Thử khôi phục lại</button></div> : null}
      <textarea value={value} onChange={(event) => onChange(event.target.value)} disabled={finalizing || submitted || recovering || recoveryFailed}
        rows={5} spellCheck={false} autoCorrect="off" autoCapitalize="none" autoComplete="off"
        aria-label="Nội dung bài viết" />
      <div className="v41-writing-actions">
        <button className="btn btn-secondary" type="button" onClick={onSaveLocal}
          disabled={!onSaveLocal || savingLocal || busy || finalizing || submitted || recovering || recoveryFailed}>
          {savingLocal ? 'Đang lưu…' : 'Lưu bản nháp'}
        </button>
        <button className="practice-primary-btn" type="button"
          disabled={busy || finalizing || submitted || recovering || recoveryFailed || !value.trim()} onClick={onSubmit}>
          {submitted ? 'Đã nộp bài viết' : finalizing || busy ? 'Đang nộp…' : 'Hoàn thành bài viết →'}
        </button>
      </div>
      {saveMessage ? <p role="status" aria-live="polite">{saveMessage}</p> : null}
      {!recovering && !recoveryFailed && !submitted && (value.trim() || syncState !== "local") ? <p className={`exam-writing-sync is-${syncState}`} role="status">
        <span aria-hidden="true" />{syncState === 'synced' ? 'Bản nháp đã được đồng bộ.' : syncState === 'syncing' ? 'Đang đồng bộ bản nháp…' : value.trim() ? 'Bản nháp có thay đổi chưa đồng bộ.' : ''}
      </p> : null}
    </div>
  )
}
