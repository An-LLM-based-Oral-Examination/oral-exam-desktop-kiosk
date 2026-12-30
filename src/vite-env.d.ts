interface ImportMetaEnv {
  readonly DEV: boolean
  readonly PROD: boolean
  readonly VITE_API_BASE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare global {
  const __KIOSK_DEVELOPMENT__: boolean
  const __KIOSK_STT_DELAY_MS__: string
  const __KIOSK_TURN_SYNC_DELAY_MS__: string

  interface WindowsAgentProbe {
    deviceFingerprint: string
    displayCount: number
    vmDetected: boolean
    vmIndicators: string[]
    remoteControlDetected: boolean
    remoteControlProcesses: string[]
    backgroundRemoteProcesses?: string[]
    disallowedProcesses: string[]
    probedAtUtc: string
    keyboardLockdownRequested?: boolean
    keyboardLockdownActive?: boolean
    keyboardLockdownError?: string | null
  }

  interface KioskSecuritySnapshot {
    deviceId: string
    displayCount: number
    isFullscreen: boolean
    windowsAgent: WindowsAgentProbe | null
  }

  interface KioskSecurityEvent {
    eventType: 'WINDOW_BLUR' | 'TAB_SWITCH' | 'FULLSCREEN_EXIT' | 'MULTI_MONITOR' | 'DISALLOWED_PROCESS'
    details: string
    timestampUtc: string
  }

  interface KioskRuntimeInfo {
    appName: string
    appVersion: string
    isPackaged: boolean
    isKioskMode: boolean
    altTabTestMode: boolean
    platform: string
    apiBaseUrl: string
    deviceId: string
    kioskVersion: string
    displayCount: number
    isFullscreen: boolean
    windowsAgentAvailable: boolean
  }

  interface KioskR2UploadRequest {
    uploadUrl: string
    headers: Record<string, string>
    data: ArrayBuffer
  }

  interface KioskR2UploadResponse {
    ok: boolean
    status: number
    statusText: string
    headers: Record<string, string>
    sha256Base64?: string
    bodyText?: string
    errorMessage?: string
  }

  interface KioskApiHealthResponse {
    online: boolean
    status: number
  }

  interface KioskR2DownloadResponse {
    ok: boolean
    status: number
    statusText: string
    contentType: string
    data: ArrayBuffer
    errorMessage?: string
  }

  interface KioskApi {
    interruptionEvidence?(ticket: string, action: 'read' | 'arm' | 'emergency' | 'clear'):
      Promise<'APP_CRASH' | 'EMERGENCY_EXIT' | 'DEVICE_POWER' | 'NETWORK_LOSS' | 'UNKNOWN'>
    beginSealClock?(ticket: string): Promise<string>
    markWriting?(id: string, text: string): void
    recoveryArchive(message: import('../electron/archive-contract').ArchiveRequest): Promise<boolean>
    markRoleplayStop?(ticket: string, question: string, item: string | null, turn: number, parent: string | null): void
    sealAnswer?(ticket: string, question: string, item: string | null, hash: string, text?: string, followUpIndex?: number, parentSubmissionId?: string | null): Promise<import('./types/offline-draft.types').OfflineSeal | undefined>
    getRuntimeInfo: () => Promise<KioskRuntimeInfo | null>
    getSecuritySnapshot: (fresh?: boolean) => Promise<KioskSecuritySnapshot | null>
    checkApiHealth?: () => Promise<KioskApiHealthResponse>
    onSecurityEvent: (listener: (event: KioskSecurityEvent) => void) => () => void
    requestExit: () => Promise<boolean>
    authorizeExitAfterSubmit: () => Promise<boolean>
    enterAuthenticatedMode?: (policy?: { enableKeyboardLockdown?: boolean; enableFocusMonitoring?: boolean }) => Promise<boolean>
    enterSignInMode?: () => Promise<boolean>
    uploadAudioToR2: (request: KioskR2UploadRequest) => Promise<KioskR2UploadResponse>
    downloadMediaFromR2: (downloadUrl: string) => Promise<KioskR2DownloadResponse>
  }

  interface Window {
    kioskApi?: KioskApi
  }
}

export {}
