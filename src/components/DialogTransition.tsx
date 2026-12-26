import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'

/** Keep the previous dialog inert during its short exit animation. */
export function DialogTransition({ children }: { children: ReactElement | null }) {
  const last = useRef<ReactElement | null>(null)
  const [closing, setClosing] = useState<ReactElement | null>(null)
  useLayoutEffect(() => {
    if (children) {
      last.current = children
      return
    }
    if (!last.current) return
    setClosing(last.current)
    last.current = null
    const timer = window.setTimeout(() => setClosing(null), 160)
    return () => window.clearTimeout(timer)
  }, [children])

  return children ?? (closing && <div inert aria-hidden="true" className="dialog-exit">{closing}</div>)
}
