import { screen, type BrowserWindow } from 'electron/main'
import { isAltTabLockEnabled, isTrustedRendererUrl, isWindowLockdownEnabled } from './config'

export type KioskSecurityEventType =
  | 'WINDOW_BLUR'
  | 'TAB_SWITCH'
  | 'FULLSCREEN_EXIT'
  | 'MULTI_MONITOR'
  | 'DISALLOWED_PROCESS'

export interface KioskSecurityEvent {
  eventType: KioskSecurityEventType
  details: string
  timestampUtc: string
}

export function getDisplayCount(): number {
  try {
    const displays = screen.getAllDisplays()
    return displays.length > 0 ? displays.length : 1
  } catch {
    return 1
  }
}

export function enforceKioskWindow(window: BrowserWindow): void {
  if (!isWindowLockdownEnabled() || window.isDestroyed()) return

  if (window.isMinimized()) window.restore()
  if (!window.isFullScreen()) window.setFullScreen(true)
  if (!window.isKiosk()) window.setKiosk(true)
  window.setAlwaysOnTop(true, 'screen-saver')
  window.focus()
}

export function configureWindowSecurity(
  window: BrowserWindow,
  electronDirectory: string,
  emitSecurityEvent: (event: KioskSecurityEvent) => void,
  platform: NodeJS.Platform = process.platform,
  shouldEnforceWindow: () => boolean = () => true,
  shouldBlockKeyboardShortcuts: () => boolean = () => true,
): void {
  const isMac = platform === 'darwin'
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isTrustedRendererUrl(navigationUrl, electronDirectory)) event.preventDefault()
  })
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
  window.webContents.on('before-input-event', (event, input) => {
    const normalizedKey = input.key.toLowerCase()
    const normalizedCode = input.code.toLowerCase()
    const isTabKey = normalizedKey === 'tab' || normalizedCode === 'tab'
    const hasPrimaryMod = isMac ? input.meta : input.control
    const isWritingSaveShortcut = hasPrimaryMod && normalizedKey === 's'
    const isDeveloperOrInspectShortcut =
      normalizedKey === 'f12' ||
      (hasPrimaryMod && input.shift && (['i', 'j', 'c'].includes(normalizedKey) || ['keyi', 'keyj', 'keyc'].includes(normalizedCode))) ||
      (isMac && input.meta && input.alt && (['i', 'j', 'c'].includes(normalizedKey) || ['keyi', 'keyj', 'keyc'].includes(normalizedCode))) ||
      (hasPrimaryMod && ['p', 'u'].includes(normalizedKey))
    const isTaskSwitchShortcut =
      isAltTabLockEnabled() &&
      ((input.alt && isTabKey) ||
        (input.meta && isTabKey) ||
        (input.control && isTabKey) ||
        (!isMac && input.meta) ||
        (isMac && input.meta && (['h', 'm', 'space', ' '].includes(normalizedKey) || normalizedCode === 'space')))
    const isNavigationShortcut =
      normalizedKey === 'f5' ||
      normalizedKey === 'f11' ||
      normalizedKey === 'browserback' ||
      normalizedKey === 'browserforward' ||
      normalizedKey === 'browserrefresh' ||
      (hasPrimaryMod && ['r', 'l', 'n', 't', 'w', 'q', 'escape', 'f4'].includes(normalizedKey)) ||
      (input.alt && ['left', 'right', 'f4', 'escape', 'space'].includes(normalizedKey))

    if (isWritingSaveShortcut) {
      event.preventDefault()
      return
    }

    if (isDeveloperOrInspectShortcut || (shouldBlockKeyboardShortcuts() && (isTaskSwitchShortcut || isNavigationShortcut))) {
      event.preventDefault()
      if (input.type === 'keyDown' && !input.isAutoRepeat) {
        emitSecurityEvent({
          eventType: isDeveloperOrInspectShortcut ? 'DISALLOWED_PROCESS' : 'TAB_SWITCH',
          details: isDeveloperOrInspectShortcut
            ? `Electron chặn tổ hợp phím không được phép: ${input.key}`
            : `Electron chặn tổ hợp phím: ${input.key}`,
          timestampUtc: new Date().toISOString(),
        })
      }
    }
  })

  window.on('leave-full-screen', () => {
    if (!shouldEnforceWindow()) return
    emitSecurityEvent({
      eventType: 'FULLSCREEN_EXIT',
      details: 'Cửa sổ thoát khỏi chế độ toàn màn hình.',
      timestampUtc: new Date().toISOString(),
    })
    enforceKioskWindow(window)
  })
}

export function watchDisplayChanges(
  emitSecurityEvent: (event: KioskSecurityEvent) => void,
): () => void {
  const onDisplayChanged = () => {
    const count = getDisplayCount()
    if (count > 1) {
      emitSecurityEvent({
        eventType: 'MULTI_MONITOR',
        details: `Phát hiện ${count} màn hình đang kết nối.`,
        timestampUtc: new Date().toISOString(),
      })
    }
  }

  screen.on('display-added', onDisplayChanged)
  screen.on('display-removed', onDisplayChanged)

  return () => {
    screen.removeListener('display-added', onDisplayChanged)
    screen.removeListener('display-removed', onDisplayChanged)
  }
}
