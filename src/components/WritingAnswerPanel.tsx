import { WritingHistoryManager } from '../utils/writing-history'
import { useLayoutEffect, useRef, useState } from 'react'
import { evaluateWritingWordCount, parseWritingWordLimits } from '../utils/authoring-config'
import { useExamText } from '../i18n/exam'
import { ExamIcon } from './ExamIcon'

function snapshot(field: HTMLTextAreaElement) {
  return { text: field.value, start: field.selectionStart, end: field.selectionEnd }
}

interface WritingAnswerPanelProps {
  historyManager?: WritingHistoryManager
  historyKey?: string
  value: string
  authoringConfigJson?: unknown
  transitioning?: boolean
  busy: boolean
  finalizing: boolean
  submitted: boolean
  sealed?: boolean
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

export function WritingAnswerPanel({ historyManager, historyKey = '', value, authoringConfigJson, transitioning, busy, finalizing, submitted, sealed = false, syncState = 'local', saveMessage = '', savingLocal = false, onSaveLocal, recovering = false, recoveryFailed = false, onRetryRecovery, onChange, onSubmit }: WritingAnswerPanelProps) {
  const t = useExamText()
  const editor = useRef<HTMLTextAreaElement>(null)
  const [fallback] = useState(() => new WritingHistoryManager())
  const manager = historyManager ?? fallback
  const history = manager.status(historyKey, value)
  const locked = transitioning || finalizing || submitted || sealed || recovering || recoveryFailed
  const editingDraft = !submitted && !sealed && !recovering && !recoveryFailed
  const before = useRef<ReturnType<typeof snapshot> | null>(null)
  const restore = useRef<ReturnType<typeof snapshot> | null>(null)

  function applyHistory(command: 'undo' | 'redo') {
    if (locked || !editor.current) return
    editor.current.focus({ preventScroll: true })
    const next = manager.move(historyKey, value, command)
    if (!next) return
    before.current = null
    restore.current = next
    onChange(next.text)
  }

  const applyHistoryRef = useRef<(command: 'undo' | 'redo') => void>(() => undefined)
  applyHistoryRef.current = applyHistory

  useLayoutEffect(() => {
    const next = restore.current
    if (next && next.text === value) {
      editor.current?.setSelectionRange(next.start, next.end)
      restore.current = null
    }
  }, [value])

  useLayoutEffect(() => {
    const field = editor.current
    if (!field || locked) return
    // Native beforeinput exposes both the pre-edit selection and Chromium's history commands.
    function capture(event: InputEvent) {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault()
        applyHistoryRef.current(event.inputType === 'historyUndo' ? 'undo' : 'redo')
      } else {
        before.current = snapshot(event.target as HTMLTextAreaElement)
      }
    }
    field.addEventListener('beforeinput', capture)
    return () => field.removeEventListener('beforeinput', capture)
  }, [locked])

  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0
  const limits = parseWritingWordLimits(authoringConfigJson)
  const evaluation = evaluateWritingWordCount(wordCount, limits)
  const { minWords, maxWords } = limits
  const goal = minWords && maxWords ? `Target: ${minWords}–${maxWords} words`
    : minWords ? `Minimum: ${minWords} words`
    : maxWords ? `Maximum: ${maxWords} words`
    : ''
  const status = evaluation.status === 'under' ? `Below minimum by ${(minWords ?? 0) - wordCount}`
    : evaluation.status === 'over' ? `Above target by ${wordCount - (maxWords ?? 0)}`
    : evaluation.status === 'met' ? 'Target met'
    : ''
  return (
    <div className="v41-writing-panel">
      <div className="v41-writing-header"><div><ExamIcon name="write" size={18} /><strong>{t('Bài viết', 'Your essay')}</strong>
          <span className="essay-history">
            {(['undo', 'redo'] as const).map(command => {
              const label = command === 'undo' ? t('Hoàn tác', 'Undo') : t('Làm lại', 'Redo')
              return <button key={command} type="button" disabled={locked || !history[command]}
                title={label} aria-label={label} onMouseDown={event => event.preventDefault()}
                onClick={() => applyHistory(command)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6v3" />
                </svg>
              </button>
            })}
          </span>
        </div>
        <div className="exam-word-metrics">
          <span className="exam-word-count">{wordCount} {t('từ', wordCount === 1 ? 'word' : 'words')}</span>
          {evaluation.targetLabel && <span>{t(evaluation.targetLabel, goal)}</span>}
          {evaluation.statusLabel && <span className={`exam-word-status is-${evaluation.status}`}>{t(evaluation.statusLabel, status)}</span>}
        </div></div>
      <textarea ref={editor} value={value} disabled={locked} onFocus={() => manager.resume(historyKey, value)}
        onKeyDown={event => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || !event.ctrlKey) return
          const key = event.key.toLowerCase()
          if (key !== 'z' && key !== 'y') return
          event.preventDefault()
          applyHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo')
        }}
        onCompositionStart={() => manager.resume(historyKey, value)}
        onChange={event => {
          const after = snapshot(event.currentTarget)
          const previous = before.current?.text === value ? before.current : { text: value, start: value.length, end: value.length }
          before.current = null
          manager.record(historyKey, previous, after, (event.nativeEvent as InputEvent)?.inputType ?? 'unknown')
          onChange(after.text)
        }}
        rows={5} spellCheck={false} autoCorrect="off" autoCapitalize="none" autoComplete="off"
        aria-label={t('Nội dung bài viết', 'Essay text')} />
      <div className="v41-writing-actions">
        <button className="btn btn-secondary" type="button" onClick={onSaveLocal}
          disabled={!onSaveLocal || savingLocal || busy || locked}>
          {savingLocal ? t('Đang lưu…', 'Saving…') : t('Lưu bản nháp', 'Save draft')}
        </button>
        <button className="practice-primary-btn" type="button"
          disabled={busy || locked || !value.trim()} onClick={onSubmit}>
          {submitted ? t('Đã nộp bài viết', 'Essay submitted')
            : sealed ? t('Đã lưu trên máy', 'Saved on this device')
            : finalizing ? t('Đang nộp…', 'Submitting…')
            : t('Hoàn thành bài viết →', 'Finish essay →')}
        </button>
      </div>
      <div className="essay-feedback">
        {recovering ? <p role="status">{t('Đang khôi phục bài viết đã lưu trên máy.', 'Restoring your local draft.')}</p> : null}
        {recoveryFailed ? <div role="alert"><p>{t('Chưa đọc được bài viết đã lưu trên máy. Dữ liệu hiện có chưa bị thay đổi.', 'Unable to read your local draft. Your existing data is unchanged.')}</p>
          <button type="button" className="btn btn-ghost" onClick={onRetryRecovery}>{t('Thử khôi phục lại', 'Retry recovery')}</button></div> : null}
        {sealed && !submitted && !recovering && !recoveryFailed && <p role="status">
          {t('Bài viết đã khóa và sẽ tự động gửi. Bạn có thể tiếp tục làm bài.', 'Your essay is locked and will be sent automatically. You can continue.')}
        </p>}
        {editingDraft && saveMessage ? <p role="status" aria-live="polite">{saveMessage}</p> : null}
        {editingDraft && (value.trim() || syncState !== "local") ? <p className={`exam-writing-sync is-${syncState}`} role="status">
          <span aria-hidden="true" />{syncState === 'synced' ? t('Bản nháp đã được đồng bộ.', 'Draft synced.') : syncState === 'syncing' ? t('Đang đồng bộ bản nháp…', 'Syncing draft…') : value.trim() ? t('Bản nháp có thay đổi chưa đồng bộ.', 'Your draft has unsynced changes.') : ''}
        </p> : null}
      </div>
    </div>
  )
}
