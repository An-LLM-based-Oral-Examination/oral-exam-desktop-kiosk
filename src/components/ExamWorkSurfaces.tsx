import { useExamText } from '../i18n/exam'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExamIcon } from './ExamIcon'

const DEFAULT_SHARE = 50
const HANDLE_WIDTH = 14

export function getExamSplitBounds(width: number) {
  if (width <= 960) return { min: 24, max: 72 }
  return { min: Math.max(24, 260 / width * 100), max: Math.min(72, (width - 320 - HANDLE_WIDTH) / width * 100) }
}

export function clampExamSplitShare(share: number, width: number) {
  const { min, max } = getExamSplitBounds(width)
  return Math.min(max, Math.max(min, Number.isFinite(share) ? share : DEFAULT_SHARE))
}

/** Presentation-only split sizing. Answer state and persistence remain in ExamScreen. */
export function ExamWorkSurfaces({ resizable, collapsed = false, initialShare = DEFAULT_SHARE, children }: { resizable: boolean; collapsed?: boolean; initialShare?: number; children: readonly [ReactNode, ReactNode] }) {
  const t = useExamText()
  const rootRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<number | null>(null)
  const [share, setShare] = useState(initialShare)
  const [width, setWidth] = useState(0)
  const [dragging, setDragging] = useState(false)
  const bounds = getExamSplitBounds(width)

  useEffect(() => setShare(initialShare), [initialShare])

  useEffect(() => {
    if (!resizable || !rootRef.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const nextWidth = entry.contentRect.width
      setWidth(nextWidth)
      if (nextWidth > 960) setShare((current) => clampExamSplitShare(current, nextWidth))
    })
    observer.observe(rootRef.current)
    return () => observer.disconnect()
  }, [resizable])

  return <div ref={rootRef} className={`exam-work-surfaces ${resizable ? 'has-resizer' : ''} ${dragging ? 'is-resizing' : ''}`}
    style={resizable ? { gridTemplateColumns: `minmax(0, ${collapsed ? 0 : share}%) ${collapsed ? 0 : HANDLE_WIDTH}px minmax(320px, 1fr)` } : undefined}>
    {children[0]}
    <div className="exam-pane-resizer" hidden={!resizable} role="separator" aria-orientation="vertical"
      aria-label={t('Điều chỉnh độ rộng đề bài và câu trả lời', 'Resize the prompt and answer areas')} aria-controls="exam-question-pane exam-answer-pane"
      aria-valuemin={Math.floor(bounds.min)} aria-valuemax={Math.ceil(bounds.max)} aria-valuenow={Math.round(share)}
      aria-valuetext={t(`Độ rộng vùng đề ${Math.round(share)}%`, `Prompt width ${Math.round(share)}%`)}
      tabIndex={resizable ? 0 : -1}
      onDoubleClick={() => setShare(DEFAULT_SHARE)}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? 10 : 2
        setShare((current) => clampExamSplitShare(event.key === 'Home' ? bounds.min : event.key === 'End' ? bounds.max
          : current + (event.key === 'ArrowLeft' ? -step : step), width))
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || pointerRef.current !== null) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        pointerRef.current = event.pointerId
        setDragging(true)
      }}
      onPointerMove={(event) => {
        if (pointerRef.current !== event.pointerId || !rootRef.current) return
        const rect = rootRef.current.getBoundingClientRect()
        if (rect.width > 960) setShare(clampExamSplitShare((event.clientX - rect.left) / rect.width * 100, rect.width))
      }}
      onPointerUp={(event) => {
        if (pointerRef.current !== event.pointerId) return
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        pointerRef.current = null
        setDragging(false)
      }}
      onPointerCancel={(event) => {
        if (pointerRef.current !== event.pointerId) return
        pointerRef.current = null
        setDragging(false)
      }}
      onLostPointerCapture={(event) => {
        if (pointerRef.current !== event.pointerId) return
        pointerRef.current = null
        setDragging(false)
      }}>
      <span><ExamIcon name="grip" size={18} /></span>
    </div>
    {children[1]}
  </div>
}
