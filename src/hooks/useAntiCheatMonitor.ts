import { useEffect, useRef } from 'react'
import type { AntiCheatSeverity } from '../types/anti-cheat.types'

interface UseAntiCheatMonitorOptions {
  active: boolean
  reportSecurityEvents?: boolean
  enforceEnvironment?: boolean
  altTabTestMode: boolean
  platform?: string
  onWindowBlur: (eventType: string) => Promise<void>
  onSecurityEvent: (eventType: string, details: string, severity?: AntiCheatSeverity) => Promise<void>
  onAgentDisconnect?: (message: string) => void
  onCriticalEnvironmentViolation?: (message: string) => void
  onFocusRestored?: () => void
  onSecuritySnapshot?: (snapshot: KioskSecuritySnapshot | null) => void
  agentPollIntervalMs?: number
  allowMultipleDisplays?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
}

const SECURITY_EVENT_DEBOUNCE_MS = 800

export function useAntiCheatMonitor({
  active,
  reportSecurityEvents = true,
  enforceEnvironment = true,
  altTabTestMode,
  platform = 'renderer',
  onWindowBlur,
  onSecurityEvent,
  onAgentDisconnect,
  onCriticalEnvironmentViolation,
  onFocusRestored,
  onSecuritySnapshot,
  agentPollIntervalMs = 10_000,
  allowMultipleDisplays = false,
  enableKeyboardLockdown = true,
  enableFocusMonitoring = true,
}: UseAntiCheatMonitorOptions): void {
  const callbacksRef = useRef({ onWindowBlur, onSecurityEvent, onAgentDisconnect, onCriticalEnvironmentViolation, onFocusRestored, onSecuritySnapshot })
  callbacksRef.current = { onWindowBlur, onSecurityEvent, onAgentDisconnect, onCriticalEnvironmentViolation, onFocusRestored, onSecuritySnapshot }
  const reportedSignaturesRef = useRef<Set<string>>(new Set())
  const lastSecurityEventAtByTypeRef = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    if (!active) {
      reportedSignaturesRef.current.clear()
      lastSecurityEventAtByTypeRef.current.clear()
      return
    }

    // Re-evaluate persistent failures on phase/policy changes. A lobby report
    // must not consume the first protective action after entering the exam.
    reportedSignaturesRef.current.clear()
    let cancelled = false
    let scanning = false

    const emitDebouncedSecurityEvent = (
      debounceKey: string,
      eventType: string,
      details: string,
      severity: AntiCheatSeverity,
    ) => {
      if (cancelled) return
      const now = Date.now()
      const lastAt = lastSecurityEventAtByTypeRef.current.get(debounceKey) ?? 0
      if (now - lastAt < SECURITY_EVENT_DEBOUNCE_MS) return
      lastSecurityEventAtByTypeRef.current.set(debounceKey, now)
      if (reportSecurityEvents) {
        void callbacksRef.current.onSecurityEvent(eventType, details, severity)
      }
    }

    const onVisibilityChange = () => {
      if (!cancelled && enableFocusMonitoring && !altTabTestMode && document.visibilityState !== 'visible') {
        void callbacksRef.current.onWindowBlur('WINDOW_BLUR')
      }
    }

    const onBlur = () => {
      if (!cancelled && enableFocusMonitoring && !altTabTestMode) {
        void callbacksRef.current.onWindowBlur('WINDOW_BLUR')
      }
    }

    const onFocus = () => {
      if (!cancelled && document.visibilityState === 'visible') {
        callbacksRef.current.onFocusRestored?.()
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (altTabTestMode) return
      const key = event.key.toLowerCase()
      const hasPrimaryMod = event.ctrlKey || event.metaKey
      const blockedTaskOrNav =
        (!altTabTestMode && event.altKey && key === 'tab') ||
        (event.altKey && (key === 'f4' || key === 'arrowleft' || key === 'arrowright')) ||
        (event.metaKey && key === 'tab') ||
        (event.ctrlKey && ['tab', 'r', 'l', 'w', 'q'].includes(key)) ||
        ['f5', 'f11', 'escape'].includes(key)

      if (enableKeyboardLockdown && blockedTaskOrNav) {
        event.preventDefault()
        if (!event.repeat) {
          emitDebouncedSecurityEvent(
            'renderer:shortcut',
            'TAB_SWITCH',
            `Phím bị chặn: ${event.key}`,
            'HIGH',
          )
        }
        return
      }

      const blockedDeveloperOrInspect =
        key === 'f12' ||
        (hasPrimaryMod && event.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        (event.metaKey && event.altKey && ['i', 'j', 'c'].includes(key))

      if (blockedDeveloperOrInspect) {
        event.preventDefault()
        if (!event.repeat) {
          emitDebouncedSecurityEvent(
            'renderer:inspect-shortcut',
            'DISALLOWED_PROCESS',
            `Tổ hợp phím kiểm tra hệ thống bị chặn trong phòng thi (${event.key}).`,
            'MEDIUM',
          )
        }
        return
      }

      const blockedClipboardOrInspect =
        hasPrimaryMod && ['c', 'x', 'v', 'u', 'p', 's'].includes(key)

      if (blockedClipboardOrInspect) {
        event.preventDefault()
        if (!event.repeat) {
          const modLabel = event.metaKey && !event.ctrlKey ? 'Cmd' : 'Ctrl'
          emitDebouncedSecurityEvent(
            'renderer:clipboard-shortcut',
            'DISALLOWED_PROCESS',
            `Tổ hợp phím bị chặn trong phòng thi (${modLabel}+${key.toUpperCase()}).`,
            'MEDIUM',
          )
        }
      }
    }

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault()
      emitDebouncedSecurityEvent(
        'renderer:contextmenu',
        'DISALLOWED_PROCESS',
        'Thí sinh mở menu chuột phải bị chặn trong phòng thi.',
        'MEDIUM',
      )
    }

    const onClipboardBlocked = (event: ClipboardEvent) => {
      event.preventDefault()
      emitDebouncedSecurityEvent(
        'renderer:clipboard',
        'DISALLOWED_PROCESS',
        'Thao tác sao chép/cắt/dán bị chặn trong phòng thi.',
        'MEDIUM',
      )
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', onFocus)
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('copy', onClipboardBlocked)
    document.addEventListener('cut', onClipboardBlocked)
    document.addEventListener('paste', onClipboardBlocked)

    const unsubscribeMain = window.kioskApi?.onSecurityEvent((securityEvent) => {
      if (cancelled) return
      if (allowMultipleDisplays && securityEvent.eventType === 'MULTI_MONITOR') return
      if (!enableFocusMonitoring && ['WINDOW_BLUR', 'FULLSCREEN_EXIT'].includes(securityEvent.eventType)) return
      if (altTabTestMode && securityEvent.eventType === 'TAB_SWITCH') return
      const severity: AntiCheatSeverity =
        securityEvent.eventType === 'DISALLOWED_PROCESS' ? 'MEDIUM' : 'HIGH'
      emitDebouncedSecurityEvent(
        `main:${securityEvent.eventType}:${securityEvent.details}`,
        securityEvent.eventType,
        securityEvent.details,
        severity,
      )
    })

    const scanNativeEnvironment = async () => {
      if (cancelled || scanning) return
      scanning = true
      try {
        const snapshot = await window.kioskApi?.getSecuritySnapshot().catch(() => null)
        if (cancelled) return
        callbacksRef.current.onSecuritySnapshot?.(snapshot ?? null)

        const activeSignatures = new Set<string>()
        const reportOnce = (
          signature: string,
          eventType: string,
          details: string,
          severity: AntiCheatSeverity,
        ): boolean => {
          activeSignatures.add(signature)
          if (reportedSignaturesRef.current.has(signature)) return false
          if (reportSecurityEvents) {
            void callbacksRef.current.onSecurityEvent(eventType, details, severity)
            return true
          }
          return false
        }

        if (!snapshot) {
          if (platform === 'win32') {
            const message = 'Mất kết nối tác nhân giám sát Windows (Oes.WindowsAgent) trong giờ thi.'
            if (reportOnce('WINDOWS_AGENT_DISCONNECTED', 'DEVICE_DISCONNECTION', message, 'CRITICAL')) {
              if (enforceEnvironment) callbacksRef.current.onAgentDisconnect?.(message)
            }
          }
          reportedSignaturesRef.current = activeSignatures
          return
        }

        if (!allowMultipleDisplays && snapshot.displayCount > 1) {
          reportOnce(
            `MULTI_MONITOR:${snapshot.displayCount}`,
            'MULTI_MONITOR',
            `Phát hiện ${snapshot.displayCount} màn hình đang kết nối trong giờ thi.`,
            'HIGH',
          )
        }

        const agent = snapshot.windowsAgent
        if (!agent) {
          if (platform === 'win32') {
            const message = 'Mất kết nối tác nhân giám sát Windows (Oes.WindowsAgent) trong giờ thi.'
            if (reportOnce('WINDOWS_AGENT_DISCONNECTED', 'DEVICE_DISCONNECTION', message, 'CRITICAL')) {
              if (enforceEnvironment) callbacksRef.current.onAgentDisconnect?.(message)
            }
          }
          reportedSignaturesRef.current = activeSignatures
          return
        }

        if (platform === 'win32' && !altTabTestMode && enableKeyboardLockdown &&
          agent.keyboardLockdownActive !== true) {
          const message = 'Chưa xác nhận được khóa bàn phím an toàn. Hãy báo Giám thị để kiểm tra thiết bị.'
          if (reportOnce('KEYBOARD_LOCKDOWN_UNAVAILABLE', 'DEVICE_DISCONNECTION', message, 'CRITICAL')) {
            if (enforceEnvironment) callbacksRef.current.onAgentDisconnect?.(message)
          }
        }

        if (agent.vmDetected && agent.vmIndicators.length > 0) {
          const list = agent.vmIndicators.join(', ')
          const message = `Phát hiện tiến trình máy ảo: ${list}`
          if (reportOnce(`VM:${list}`, 'VM_DETECTED', message, 'CRITICAL')) {
            if (enforceEnvironment) callbacksRef.current.onCriticalEnvironmentViolation?.(message)
          }
        }

        if (agent.remoteControlDetected && agent.remoteControlProcesses.length > 0) {
          const list = agent.remoteControlProcesses.join(', ')
          const message = `Phát hiện công cụ điều khiển từ xa đang mở hoặc tín hiệu phiên remote: ${list}`
          if (reportOnce(
            `REMOTE:${list}`,
            'REMOTE_CONTROL',
            message,
            'CRITICAL',
          )) {
            if (enforceEnvironment) callbacksRef.current.onCriticalEnvironmentViolation?.(message)
          }
        }

        if (agent.backgroundRemoteProcesses?.length) {
          const list = agent.backgroundRemoteProcesses.join(', ')
          reportOnce(
            `REMOTE_BACKGROUND:${list}`,
            'REMOTE_TOOL_BACKGROUND',
            `Công cụ điều khiển từ xa chạy nền: ${list}. Chưa xác nhận có phiên điều khiển; cần Giám thị kiểm tra.`,
            'LOW',
          )
        }

        if (agent.disallowedProcesses.length > 0) {
          const list = agent.disallowedProcesses.join(', ')
          reportOnce(
            `DISALLOWED:${list}`,
            'DISALLOWED_PROCESS',
            `Phát hiện tiến trình không được phép: ${list}`,
            'HIGH',
          )
        }

        reportedSignaturesRef.current = activeSignatures
      } finally {
        scanning = false
      }
    }

    void scanNativeEnvironment()
    const pollTimer = window.setInterval(() => {
      void scanNativeEnvironment()
    }, agentPollIntervalMs)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('copy', onClipboardBlocked)
      document.removeEventListener('cut', onClipboardBlocked)
      document.removeEventListener('paste', onClipboardBlocked)
      unsubscribeMain?.()
      window.clearInterval(pollTimer)
    }
  }, [active, agentPollIntervalMs, allowMultipleDisplays, altTabTestMode, enableKeyboardLockdown, enableFocusMonitoring, platform, reportSecurityEvents, enforceEnvironment])
}
