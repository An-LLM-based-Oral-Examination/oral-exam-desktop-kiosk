import { contextBridge, ipcRenderer } from 'electron'

// IMPORTANT: Keep preload.ts strictly self-contained (no relative runtime imports)
// so dist-electron/preload.cjs works reliably under Electron sandbox: true.

type MainRuntimeInfo = {
  appName: string
  appVersion: string
  isPackaged: boolean
  kioskMode: boolean
  altTabTestMode?: boolean
  isKioskMode?: boolean
  platform: string
  apiBaseUrl?: string
  deviceId?: string
  kioskVersion?: string
  displayCount?: number
  isFullscreen?: boolean
  windowsAgentAvailable?: boolean
}

type SecuritySnapshot = {
  deviceId: string
  displayCount: number
  isFullscreen: boolean
  windowsAgent: {
    deviceFingerprint: string
    displayCount: number
    vmDetected: boolean
    vmIndicators: string[]
    remoteControlDetected: boolean
    remoteControlProcesses: string[]
    backgroundRemoteProcesses?: string[]
    disallowedProcesses: string[]
    probedAtUtc: string
  } | null
}

type SecurityEventPayload = {
  eventType: 'WINDOW_BLUR' | 'TAB_SWITCH' | 'FULLSCREEN_EXIT' | 'MULTI_MONITOR' | 'DISALLOWED_PROCESS'
  details: string
  timestampUtc: string
}

type R2UploadRequest = {
  uploadUrl: string
  headers: Record<string, string>
  data: ArrayBuffer
}

type R2UploadResponse = {
  ok: boolean
  status: number
  statusText: string
  headers: Record<string, string>
  sha256Base64?: string
  bodyText?: string
  errorMessage?: string
}

type R2DownloadResponse = {
  ok: boolean
  status: number
  statusText: string
  contentType: string
  data: ArrayBuffer
  errorMessage?: string
}

type ApiHealthResponse = {
  online: boolean
  status: number
}

const configuredApiBaseUrl =
  process.env.ORAL_EXAM_API_BASE_URL ?? process.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:5000/api/v1'

// One non-exportable signing key per ticket and renderer lifetime.
// Never accept wall-clock or elapsed time from the page.
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
async function newClock() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const key = base64(await crypto.subtle.exportKey('spki', pair.publicKey))
  return { key, signer: pair.privateKey, start: performance.now() }
}
let clock: { ticket: string; value: ReturnType<typeof newClock> } | undefined
let stopped: { scope: string; at: number } | undefined
const turnScope = (ticket: string, question: string, item: string | null, turn: number, parent: string | null) =>
  JSON.stringify([ticket, question, item, turn, parent])
const inputs = new Map<string, { text: string; at: number }>()
contextBridge.exposeInMainWorld('kioskApi', {
  async recoveryArchive(message: import('./archive-contract').ArchiveRequest) {
    return (await ipcRenderer.invoke('recovery-archive', message)) === true
  },
  async beginSealClock(ticket: string) {
    if (clock?.ticket !== ticket) {
      inputs.clear()
      stopped = undefined
      clock = { ticket, value: newClock() }
    }
    return (await clock.value).key
  },
  markWriting(id: string, text: string) {
    inputs.set(id, { text: text.trimEnd(), at: performance.now() })
  },
  markRoleplayStop(ticket: string, question: string, item: string | null, turn: number, parent: string | null) {
    if (clock?.ticket === ticket) stopped = { scope: turnScope(ticket, question, item, turn, parent), at: performance.now() }
  },
  async sealAnswer(ticket: string, question: string, item: string | null, hash: string, text?: string,
    followUpIndex = 0, parentSubmissionId: string | null = null) {
    if (!Number.isSafeInteger(followUpIndex) || followUpIndex < 0 ||
        (followUpIndex > 0) !== !!parentSubmissionId || (text !== undefined && followUpIndex > 0)) return
    if (clock?.ticket !== ticket) return
    const now = performance.now()
    // The final WebM chunk and encrypted journal may finish after the microphone stopped.
    const stop = text === undefined && stopped?.scope === turnScope(ticket, question, item, followUpIndex, parentSubmissionId)
      ? stopped : undefined
    if (stop) stopped = undefined
    const { key, signer, start } = await clock.value
    const id = [ticket, question, item ?? '-'].join('|').toLowerCase()
    const input = inputs.get(id)
    const captured = input && input.text === text?.trimEnd() ? input.at : stop && now - stop.at <= 5000 ? stop.at : now
    const elapsedMs = Math.ceil(captured - start)
    const encoder = new TextEncoder()
    if (text !== undefined) {
      const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(text.trimEnd()))
      if (Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('') !== hash) return
    } else if (input) return
    const payload = [id, hash.toLowerCase(), elapsedMs]
    if (parentSubmissionId) payload.push(followUpIndex, parentSubmissionId.toLowerCase())
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer,
      encoder.encode(payload.join('|')))
    return { key, elapsedMs, signature: base64(signature), ...(followUpIndex ? { followUpIndex, parentSubmissionId } : {}) }
  },
  getRuntimeInfo: async () => {
    const info = (await ipcRenderer.invoke('runtime-info')) as MainRuntimeInfo | null
    if (!info) return null
    return {
      appName: info.appName,
      appVersion: info.appVersion,
      isPackaged: info.isPackaged,
      isKioskMode: info.isKioskMode ?? info.kioskMode,
      altTabTestMode: info.altTabTestMode ?? false,
      platform: info.platform,
      apiBaseUrl: info.isPackaged
        ? (info.apiBaseUrl ?? 'https://oralexam.io.vn/api/v1')
        : (info.apiBaseUrl ?? configuredApiBaseUrl),
      deviceId: info.deviceId ?? '',
      kioskVersion: info.kioskVersion ?? `desktop-kiosk-${info.appVersion}`,
      displayCount: info.displayCount ?? 1,
      isFullscreen: info.isFullscreen ?? false,
      windowsAgentAvailable: info.windowsAgentAvailable ?? false,
    }
  },
  getSecuritySnapshot: (fresh = false): Promise<SecuritySnapshot | null> =>
    ipcRenderer.invoke('security-snapshot', { fresh }) as Promise<SecuritySnapshot | null>,
  checkApiHealth: (): Promise<ApiHealthResponse> =>
    ipcRenderer.invoke('check-api-health') as Promise<ApiHealthResponse>,
  onSecurityEvent: (listener: (event: SecurityEventPayload) => void): (() => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: SecurityEventPayload) => {
      listener(payload)
    }
    ipcRenderer.on('kiosk:security-event', wrapped)
    return () => {
      ipcRenderer.removeListener('kiosk:security-event', wrapped)
    }
  },
  interruptionEvidence: (ticket: string, action: 'read' | 'arm' | 'emergency' | 'clear') =>
    ipcRenderer.invoke('interruption-evidence', ticket, action),
  requestExit: (): Promise<boolean> => ipcRenderer.invoke('request-exit'),
  authorizeExitAfterSubmit: (): Promise<boolean> => ipcRenderer.invoke('authorize-exit-after-submit'),
  enterAuthenticatedMode: (policy?: { enableKeyboardLockdown?: boolean; enableFocusMonitoring?: boolean }): Promise<boolean> =>
    ipcRenderer.invoke('enter-authenticated-mode', policy),
  enterSignInMode: (): Promise<boolean> => ipcRenderer.invoke('enter-sign-in-mode'),
  uploadAudioToR2: (request: R2UploadRequest): Promise<R2UploadResponse> =>
    ipcRenderer.invoke('upload-audio-to-r2', request) as Promise<R2UploadResponse>,
  downloadMediaFromR2: (downloadUrl: string): Promise<R2DownloadResponse> =>
    ipcRenderer.invoke('download-media-from-r2', { downloadUrl }) as Promise<R2DownloadResponse>,
})
