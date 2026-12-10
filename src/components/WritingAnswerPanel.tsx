interface WritingAnswerPanelProps {
  value: string
  busy: boolean
  finalizing: boolean
  submitted: boolean
  onChange: (value: string) => void
  onSubmit: () => void
}

export function WritingAnswerPanel({ value, busy, finalizing, submitted, onChange, onSubmit }: WritingAnswerPanelProps) {
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  return (
    <div className="v41-writing-panel">
      <div className="v41-writing-header"><div><strong>Bài viết</strong><span>{wordCount} từ</span></div></div>
      <textarea value={value} onChange={(event) => onChange(event.target.value)} disabled={finalizing || submitted}
        rows={5} spellCheck={false} autoCorrect="off" autoCapitalize="none" autoComplete="off"
        aria-label="Nội dung bài viết" placeholder="Nhập nội dung bài viết tại đây…" />
      <div className="v41-writing-actions">
        <span>Ctrl+S để lưu bản nháp.</span>
        <button className="practice-primary-btn" type="button"
          disabled={busy || finalizing || submitted || !value.trim()} onClick={onSubmit}>
          {submitted ? 'Đã nộp bài viết' : finalizing || busy ? 'Đang nộp…' : 'Hoàn thành bài viết →'}
        </button>
      </div>
    </div>
  )
}
