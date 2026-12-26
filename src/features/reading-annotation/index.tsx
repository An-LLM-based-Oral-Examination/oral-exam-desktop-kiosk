import { createPortal } from 'react-dom'
import { useExamText } from '../../i18n/exam'
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { AnnotationMenu } from './AnnotationMenu'
import { loadStudy, saveStudy } from './study-cache'
import { colors, edit, intersects, restoreRanges, selectionSpan, type Annotation } from './ranges'

interface AnnotationState {
  loading: boolean
  notes: Record<string, string>
  writeNote: (key: string, value: string) => void
  enabled: boolean
  toggle: () => void
  documents: Map<string, Annotation[]>
  update: (key: string, value: Annotation[]) => void
}

const SectionNotes = createContext<AnnotationState | null>(null)
const empty: Annotation[] = []

// The parent keys this provider to the ticket and active section, never the question or item.
export function useSectionNotes() { return useContext(SectionNotes) }

export function SectionAnnotationProvider({ children, ticketId, sectionId = null }: {
  children: ReactNode; ticketId?: string; sectionId?: string | null
}) {
  const t = useExamText()
  const [enabled, setEnabled] = useState(true)
  const [loading, setLoading] = useState(Boolean(ticketId))
  const [failed, setFailed] = useState(false)
  const current = useRef({ documents: new Map<string, Annotation[]>(), notes: {} as Record<string, string> })
  const [snapshot, setSnapshot] = useState(current.current)
  useLayoutEffect(() => {
    if (!ticketId) return
    let cancelled = false
    void loadStudy(ticketId, sectionId).then(data => {
      if (cancelled || !data) return
      current.current = { documents: new Map(data.documents), notes: data.notes }
      setSnapshot(current.current)
    }).catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [ticketId, sectionId])
  const publish = useCallback((next: typeof current.current) => {
    current.current = next
    setSnapshot(next)
    if (ticketId) void saveStudy(ticketId, sectionId, { documents: [...next.documents], notes: next.notes })
      .then(() => setFailed(false), () => setFailed(true))
  }, [ticketId, sectionId])
  const update = useCallback((key: string, value: Annotation[]) => {
    publish({ ...current.current, documents: new Map(current.current.documents).set(key, value) })
  }, [publish])
  const writeNote = useCallback((key: string, value: string) => {
    publish({ ...current.current, notes: { ...current.current.notes, [key]: value } })
  }, [publish])
  return <SectionNotes.Provider value={{ ...snapshot, loading, writeNote, enabled: enabled && !loading, toggle: () => setEnabled(value => !value), update }}>
    {children}
    {failed && <span role="status" className="study-cache-warning">{t('Ghi chú có thể không khôi phục được.', 'Notes may not be restored.')}</span>}
  </SectionNotes.Provider>
}

export function HighlightToggle() {
  const t = useExamText()
  const state = useContext(SectionNotes)
  if (!state) return null
  return <button className="annotation-toggle" type="button" role="switch" aria-checked={state.enabled}
    title={t('Bôi đen văn bản để tô màu hoặc ghi chú.', 'Select text to highlight it or add a note.')} onClick={state.toggle}>
    <span aria-hidden="true" /> {t('Highlight nội dung', 'Highlight text')}
  </button>
}

interface MenuState { x: number; y: number; record: Annotation; conflict: boolean }

export function AnnotatableText({ documentId, children }: { documentId: string; children: ReactNode }) {
  const state = useContext(SectionNotes)
  const records = state?.documents.get(documentId) ?? empty
  const root = useRef<HTMLDivElement>(null)
  const ranges = useRef(new Map<Annotation, Range>())
  const [menu, setMenu] = useState<MenuState | null>(null)

  useLayoutEffect(() => { setMenu(null) }, [documentId, state?.enabled])

  useLayoutEffect(() => {
    if (!root.current || !records.length) return
    const active = restoreRanges(root.current, records)
    ranges.current = active
    // One visible passage in the exam. Paint native ranges without modifying React's text tree.
    const names: string[] = []
    function paint(name: string, items: Range[]) {
      if (!items.length) return
      CSS.highlights.set(name, new Highlight(...items))
      names.push(name)
    }
    for (const color of Object.keys(colors)) {
      paint('exam-' + color, [...active].filter(([r]) => r.color === color).map(([, range]) => range))
    }
    paint('exam-note', [...active].filter(([r]) => r.note.trim()).map(([, range]) => range))
    return () => {
      for (const name of names) CSS.highlights.delete(name)
      active.clear()
    }
  }, [records, documentId])

  const close = useCallback(() => setMenu(null), [])
  const update = state?.update
  const record = menu?.record
  const save = useCallback((value: Annotation | null) => {
    if (record && update) {
      window.getSelection()?.removeAllRanges()
      update(documentId, edit(records, record, value))
    }
  }, [documentId, records, record, update])

  const bubble = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  const hovered = useRef<Annotation | null>(null)
  const hide = useCallback(() => {
    window.clearTimeout(hoverTimer.current)
    hovered.current = null
    if (bubble.current) bubble.current.hidden = true
  }, [])
  useLayoutEffect(() => {
    function wheel(event: WheelEvent) {
      const el = bubble.current
      if (!el || el.hidden || el.firstElementChild!.scrollHeight <= el.firstElementChild!.clientHeight) return
      event.preventDefault()
      el.firstElementChild!.scrollTop += event.deltaY
    }
    const node = root.current
    const scroll = (e: Event) => { if (e.target !== bubble.current) hide() }
    node?.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', hide)
    return () => {
      hide()
      node?.removeEventListener('wheel', wheel)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', hide)
    }
  }, [hide, records, documentId])

  function hover(event: MouseEvent<HTMLDivElement>) {
    if (menu || event.buttons) return hide()
    for (const [item, range] of ranges.current) {
      if (!item.note.trim()) continue
      const box = Array.from(range.getClientRects()).find(r => event.clientX >= r.left && event.clientX <= r.right &&
        event.clientY >= r.top && event.clientY <= r.bottom)
      if (!box) continue
      if (hovered.current === item) return
      hide()
      hovered.current = item
      hoverTimer.current = window.setTimeout(() => {
        const el = bubble.current
        if (!el) return
        el.firstElementChild!.textContent = item.note
        el.hidden = false
        el.firstElementChild!.scrollTop = 0
        const above = box.top > el.offsetHeight + 20
        el.dataset.above = String(above)
        el.style.left = Math.max(10, Math.min(innerWidth - el.offsetWidth - 10, box.left + (box.width - el.offsetWidth) / 2)) + 'px'
        el.style.top = (above ? box.top - el.offsetHeight - 10 : Math.min(innerHeight - el.offsetHeight - 10, box.bottom + 10)) + 'px'
      }, 200)
      return
    }
    hide()
  }

  function select(event: MouseEvent<HTMLDivElement>) {
    if (!state || event.button !== 0) return
    const { clientX: x, clientY: y } = event
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed) {
      if (!state.enabled) return
      const span = selectionSpan(event.currentTarget, selection.getRangeAt(0))
      if (!span) return
      const existing = records.find(item => intersects(item, span))
      const conflict = !!existing && (existing.start !== span.start || existing.end !== span.end)
      setMenu({ x, y, record: existing ?? { ...span, color: 'yellow', note: '' }, conflict })
      return
    }
    for (const [record, range] of ranges.current) {
      if (Array.from(range.getClientRects()).some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) {
        setMenu({ x, y, record, conflict: false })
        return
      }
    }
  }

  return <>
    <div ref={root} className="annotation-text" onMouseMove={hover} onMouseLeave={hide} onMouseDown={hide} onMouseUp={select}>{children}</div>
    {typeof document !== 'undefined' && records.some(r => r.note.trim()) &&
      createPortal(<div ref={bubble} role="tooltip" className="note-bubble" hidden><div /></div>, document.body)}
    {menu && state && <AnnotationMenu key={documentId} {...menu}
      existing={records.some(r => r.start === menu.record.start)}
      close={close} save={save} />}
  </>
}
