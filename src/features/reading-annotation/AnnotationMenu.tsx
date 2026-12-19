import { useExamText } from '../../i18n/exam'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { colors, type Color, type Annotation } from './ranges'

interface MenuProps {
  x: number
  y: number
  record: Annotation
  conflict: boolean
  existing: boolean
  save: (value: Annotation | null) => void
  close: () => void
}

export function AnnotationMenu({ x, y, record, conflict, existing, save, close }: MenuProps) {
  const t = useExamText()
  const menu = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [editing, setEditing] = useState(Boolean(record.note))

  // Native editing leaves the caret, undo history and IME composition in the browser.
  // Flush once on close (including navigation), never rebuild the passage for a keystroke.
  const draft = useRef(record)
  const deleted = useRef(false)
  const [color, setColor] = useState(record.color)
  useLayoutEffect(() => {
    if (editing) input.current?.focus({ preventScroll: true })
  }, [editing])

  useLayoutEffect(() => {
    function dismiss(event: Event) {
      if (!menu.current?.contains(event.target as Node)) close()
    }
    function escape(event: KeyboardEvent) {
      if (!event.isComposing && event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('scroll', dismiss, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('scroll', dismiss, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
      if (deleted.current) save(null)
      else if (draft.current !== record) save(draft.current)
    }
  }, [close, record, save])

  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    const { offsetWidth: width, offsetHeight: height } = el
    el.style.left = Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8)) + 'px'
    el.style.top = Math.max(8, y > height + 30 ? y - height - 22 : Math.min(y + 22, window.innerHeight - height - 8)) + 'px'
  }, [editing, x, y])

  return createPortal(<div ref={menu} role="dialog" aria-label={t('Đánh dấu văn bản', 'Highlight text')} className="annotation-menu">
    {conflict ? <span role="status">{t('Vùng chọn trùng với đoạn đã tô.', 'This selection overlaps an existing highlight.')}</span> : <>
      <div className="annotation-tools">
        {(Object.keys(colors) as Color[]).map(option => <button type="button" key={option}
          className={'annotation-color is-' + option} title={t(colors[option], option)} aria-label={t(colors[option], option)}
          aria-pressed={(editing || existing) && option === color}
          onClick={() => {
            draft.current = { ...draft.current, color: option }
            if (editing) {
              setColor(option)
              input.current?.focus({ preventScroll: true })
            } else close()
          }} />)}
        {!editing && <button type="button" aria-label={t('Ghi chú', 'Note')} title={t('Ghi chú', 'Note')} className="annotation-icon"
          onClick={() => { window.getSelection()?.removeAllRanges(); setEditing(true) }}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M17 3a2.8 2.8 0 0 1 4 4L12 16l-5 1 1-5zM15 5l4 4" />
          </svg>
        </button>}
        {existing && <button type="button" aria-label={t('Xóa', 'Delete')} title={t('Xóa', 'Delete')} className="annotation-icon annotation-delete"
          onClick={() => { deleted.current = true; close() }}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14M10 10v7M14 10v7" />
          </svg>
        </button>}
        {editing && <button type="button" onClick={close}>{t('Xong', 'Done')}</button>}
      </div>
      {editing && <textarea ref={input} aria-label={t('Ghi chú cho đoạn đã chọn', 'Note for selected text')} spellCheck={false}
        maxLength={5000} placeholder={t('Ghi chú', 'Note')} defaultValue={record.note}
        onInput={e => { draft.current = { ...draft.current, note: e.currentTarget.value } }} />}
    </>}
  </div>, document.body)
}
