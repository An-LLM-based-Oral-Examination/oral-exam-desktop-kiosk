import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'

/** Keep exam shortcuts and focus outside the background while a confirmation is open. */
export function useExamDialogFocus(root: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return
    const dialogs = root.current?.querySelectorAll<HTMLElement>('[role="dialog"]')
    const dialog = Array.from(dialogs ?? []).find(candidate => !candidate.closest?.('[inert]'))
    const workspace = root.current?.querySelector<HTMLElement>('.exam-workspace')
    if (!dialog) return
    const previousFocus = document.activeElement as HTMLElement | null
    const previousInert = workspace?.inert ?? false
    if (workspace) workspace.inert = true
    const getControls = () => Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((control) => control.getClientRects().length > 0)
    const focusFirst = () => (getControls()[0] ?? dialog).focus()
    focusFirst()
    const keepFocus = (event: FocusEvent) => {
      if (!dialog.contains(event.target as Node)) focusFirst()
    }
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const controls = getControls()
      const first = controls[0] ?? dialog
      const last = controls.at(-1) ?? dialog
      if (!controls.length || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', trapTab, true)
    document.addEventListener('focusin', keepFocus)
    return () => {
      document.removeEventListener('keydown', trapTab, true)
      document.removeEventListener('focusin', keepFocus)
      if (workspace) workspace.inert = previousInert
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [open, root])
}
