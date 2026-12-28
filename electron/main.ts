import { app, BrowserWindow, ipcMain, Menu, net, powerMonitor, session, safeStorage } from 'electron/main'
import { RecoveryArchive } from './recovery-archive'
import type { ArchiveRequest } from './archive-contract'
import { InterruptionEvidence } from './interruption-evidence'
import { createHash } from 'node:crypto'
import path from 'node:path'
import {
  getApiBaseUrl,
  getDevRendererUrl,
  isAllowedR2UploadHostname,
  isAltTabTestMode,
  isProductionLockdownEnabled,
  isTrustedRendererUrl,
  isWindowLockdownEnabled,
} from './config'
import { getOrCreatePersistentDeviceId } from './device'
import { createLocalLogger, type LocalLogger } from './local-logger'
import {
  configureWindowSecurity,
  enforceKioskWindow,
  getDisplayCount,
  watchDisplayChanges,
  type KioskSecurityEvent,
} from './security'
import {
  getLatestWindowsAgentSnapshot,
  isWindowsAgentAvailable,
  probeWindowsAgentFresh,
  startWindowsAgentWatch,
  stopWindowsAgentWatch,
  setWindowsAgentKeyboardLockdown,
} from './windows-agent'

const electronDirectory = __dirname
const MAX_R2_UPLOAD_BYTES = 26 * 1024 * 1024
const MAX_R2_DOWNLOAD_BYTES = 26 * 1024 * 1024
const ALLOWED_UPLOAD_HEADER_NAMES = new Set(['content-type', 'if-none-match'])
// A renderer-supplied date alone must never authorize physical deletion in a packaged kiosk.
const receiptDates = new Map<string, number>()
let mainWindow: BrowserWindow | null = null
let evidence: InterruptionEvidence
let authenticatedWindowMode = false
let exitAuthorized = false
let keyboardLockdownEnabled = true
let focusMonitoringEnabled = true
let stopDisplayWatcher: (() => void) | null = null
let localLogger: LocalLogger | null = null
const PACKAGED_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://oralexam.io.vn https://*.r2.cloudflarestorage.com",
  "connect-src 'self' https://oralexam.io.vn https://*.r2.cloudflarestorage.com",
  "media-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

function isTrustedSender(
  sender: Electron.WebContents,
  senderFrame?: Electron.WebFrameMain | null,
): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || sender !== mainWindow.webContents) {
    return false
  }
  if (senderFrame === null) return false
  const frameUrl = senderFrame !== undefined
    ? senderFrame.url
    : (sender.mainFrame?.url ?? sender.getURL?.() ?? '')
  if (!frameUrl) return false
  return isTrustedRendererUrl(frameUrl, electronDirectory)
}

function sendSecurityEventToRenderer(event: KioskSecurityEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  localLogger?.warn('security-event', { eventType: event.eventType })
  mainWindow.webContents.send('kiosk:security-event', event)
}

type R2UploadPayload = {
  uploadUrl?: unknown
  headers?: unknown
  data?: unknown
}

type R2DownloadPayload = {
  downloadUrl?: unknown
}

function hasHeaderIgnoreCase(
  headers: Record<string, string | string[]>,
  targetLowerCase: string,
): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === targetLowerCase)
}

function deleteHeaderIgnoreCase(headers: Record<string, string>, targetLowerCase: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLowerCase) {
      delete headers[key]
    }
  }
}

function deleteHeaderIgnoreCaseArray(
  headers: Record<string, string | string[]>,
  targetLowerCase: string,
): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLowerCase) {
      delete headers[key]
    }
  }
}

function sanitizeUploadHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const sanitized: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue
    const cleanKey = key.replace(/[\r\n]/g, '').trim()
    const lowerKey = cleanKey.toLowerCase()
    if (!cleanKey || /[\r\n]/.test(key)) continue
    if (!ALLOWED_UPLOAD_HEADER_NAMES.has(lowerKey) && !lowerKey.startsWith('x-amz-')) {
      continue
    }
    deleteHeaderIgnoreCase(sanitized, lowerKey)
    sanitized[cleanKey] = value.replace(/[\r\n]+/g, ' ').trim()
  }
  return sanitized
}

function toUploadUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  }
  if (Buffer.isBuffer(raw)) return new Uint8Array(raw)
  return null
}

function configureIpc(): void {
  const archive = new RecoveryArchive(path.join(app.getPath('userData'), 'exam-recovery'), safeStorage)
  ipcMain.handle('recovery-archive', async (event, message: ArchiveRequest) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) return false
    try {
      if (app.isPackaged && (message?.action === 'prepare-expiry' || message?.action === 'expire')) {
        const serverDate = receiptDates.get(message.ticket)
        if (message.action === 'expire') receiptDates.delete(message.ticket)
        if (!serverDate) return false
        message = { ...message, now: Math.min(serverDate, message.now) }
      }
      await archive.request(message)
      return true
    } catch {
      localLogger?.warn('recovery-archive-unavailable')
      return false
    }
  })
  ipcMain.handle('interruption-evidence', (event, ticket: unknown, action: unknown) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) return 'UNKNOWN'
    return evidence.request(getOrCreatePersistentDeviceId(), ticket, action)
  })
  ipcMain.handle('runtime-info', async (event) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) return null

    const appVersion = app.getVersion()
    const windowsAgent = await getLatestWindowsAgentSnapshot(electronDirectory)
    return {
      appName: 'Oral Exam Desktop Kiosk',
      appVersion,
      isPackaged: app.isPackaged,
      kioskMode: isWindowLockdownEnabled(),
      altTabTestMode: isAltTabTestMode(),
      platform: process.platform,
      apiBaseUrl: getApiBaseUrl(),
      deviceId: getOrCreatePersistentDeviceId(windowsAgent?.deviceFingerprint),
      kioskVersion: `desktop-kiosk-${appVersion}`,
      displayCount: getDisplayCount(),
      isFullscreen: mainWindow ? mainWindow.isFullScreen() : false,
      windowsAgentAvailable: isWindowsAgentAvailable(electronDirectory),
    }
  })

  ipcMain.handle('security-snapshot', async (event, options?: { fresh?: boolean }) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) return null

    const windowsAgent = options?.fresh
      ? await probeWindowsAgentFresh(electronDirectory, 5_000)
      : await getLatestWindowsAgentSnapshot(electronDirectory, 5_000)
    const displayCount = Math.max(getDisplayCount(), windowsAgent?.displayCount ?? 1)
    return {
      deviceId: getOrCreatePersistentDeviceId(windowsAgent?.deviceFingerprint, {
        allowOverwriteExisting: false,
      }),
      displayCount,
      isFullscreen: mainWindow ? mainWindow.isFullScreen() : false,
      windowsAgent,
    }
  })

  ipcMain.handle('request-exit', (event) => {
    if (
      !isTrustedSender(event.sender, event.senderFrame) ||
      (authenticatedWindowMode && isProductionLockdownEnabled() && !exitAuthorized)
    ) return false
    app.quit()
    return true
  })

  ipcMain.handle('authorize-exit-after-submit', (event) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) return false
    exitAuthorized = true
    return true
  })

  ipcMain.handle('enter-authenticated-mode', (event, policy?: { enableKeyboardLockdown?: boolean; enableFocusMonitoring?: boolean }) => {
    if (!isTrustedSender(event.sender, event.senderFrame) || !mainWindow || mainWindow.isDestroyed()) return false
    authenticatedWindowMode = true
    exitAuthorized = false
    keyboardLockdownEnabled = policy?.enableKeyboardLockdown !== false
    focusMonitoringEnabled = policy?.enableFocusMonitoring !== false
    if (isProductionLockdownEnabled()) {
      setWindowsAgentKeyboardLockdown(electronDirectory, keyboardLockdownEnabled)
    }
    if (isProductionLockdownEnabled()) {
      mainWindow.setKiosk(focusMonitoringEnabled)
      mainWindow.setAlwaysOnTop(focusMonitoringEnabled, 'screen-saver')
      mainWindow.setContentProtection(true)
    }
    // DEMO uses a maximized normal window so kiosk/fullscreen transitions cannot trap focus.
    // Apply layout after setKiosk, which also changes native fullscreen state on Windows.
    mainWindow.setFullScreen(focusMonitoringEnabled)
    if (!focusMonitoringEnabled) mainWindow.maximize()
    mainWindow.focus()
    return true
  })

  ipcMain.handle('enter-sign-in-mode', (event) => {
    if (!isTrustedSender(event.sender, event.senderFrame) || !mainWindow || mainWindow.isDestroyed()) return false
    authenticatedWindowMode = false
    exitAuthorized = false
    keyboardLockdownEnabled = true
    focusMonitoringEnabled = true
    if (app.isPackaged) {
      setWindowsAgentKeyboardLockdown(electronDirectory, false)
    }
    mainWindow.setAlwaysOnTop(false)
    if (mainWindow.isKiosk()) mainWindow.setKiosk(false)
    if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false)
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    mainWindow.setSize(620, 760)
    mainWindow.center()
    mainWindow.focus()
    return true
  })

  ipcMain.handle('upload-audio-to-r2', async (event, payload: R2UploadPayload) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) {
      return {
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        errorMessage: 'Untrusted renderer sender.',
      }
    }

    if (typeof payload?.uploadUrl !== 'string' || !payload.uploadUrl.trim()) {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: 'Missing presigned R2 upload URL.',
      }
    }

    let parsedUrl: URL
    try {
      parsedUrl = new URL(payload.uploadUrl)
    } catch {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: 'Invalid presigned R2 upload URL.',
      }
    }

    if (parsedUrl.username || parsedUrl.password) {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: 'Presigned R2 upload URL must not contain embedded credentials.',
      }
    }

    const isAllowedUploadProtocol = app.isPackaged
      ? parsedUrl.protocol === 'https:'
      : parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:'

    if (!isAllowedUploadProtocol) {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: app.isPackaged
          ? 'Packaged Kiosk requires HTTPS for R2 upload URL.'
          : 'Unsupported protocol for R2 upload URL.',
      }
    }

    if (app.isPackaged && parsedUrl.port !== '' && parsedUrl.port !== '443') {
      return {
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        errorMessage: 'Packaged Kiosk only allows HTTPS port 443 for R2 upload URL.',
      }
    }

    if (!isAllowedR2UploadHostname(parsedUrl.hostname, app.isPackaged)) {
      return {
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        errorMessage: app.isPackaged
          ? 'Packaged Kiosk only allows R2 uploads to *.r2.cloudflarestorage.com.'
          : 'Disallowed hostname for R2 upload URL.',
      }
    }

    const bodyBytes = toUploadUint8Array(payload.data)
    if (!bodyBytes) {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: 'Missing or invalid audio binary buffer.',
      }
    }
    if (bodyBytes.byteLength === 0) {
      return {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        errorMessage: 'Audio binary buffer must not be empty.',
      }
    }
    if (bodyBytes.byteLength > MAX_R2_UPLOAD_BYTES) {
      return {
        ok: false,
        status: 413,
        statusText: 'Payload Too Large',
        headers: {},
        errorMessage: 'Audio binary buffer exceeds 26 MiB limit.',
      }
    }

    const headers = sanitizeUploadHeaders(payload.headers)
    const checksumHeader = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === 'x-amz-checksum-sha256',
    )?.[1]
    const actualSha256Base64 = createHash('sha256')
      .update(Buffer.from(bodyBytes))
      .digest('base64')
    if (checksumHeader && checksumHeader !== actualSha256Base64) {
      localLogger?.error('r2-upload-checksum-mismatch', {
        byteLength: bodyBytes.byteLength,
      })
      return {
        ok: false,
        status: 422,
        statusText: 'Unprocessable Content',
        headers: {},
        errorMessage: 'Audio bytes do not match the signed upload checksum.',
      }
    }
    try {
      const response = await net.fetch(parsedUrl.toString(), {
        method: 'PUT',
        headers,
        body: Buffer.from(bodyBytes),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      })
      if (!response.ok) {
        localLogger?.warn('r2-upload-rejected', {
          status: response.status,
          byteLength: bodyBytes.byteLength,
        })
      }
      const responseHeaders: Record<string, string> = {}
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value
      })
      const bodyText = await response.text().catch(() => '')
      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
        sha256Base64: actualSha256Base64,
        bodyText: bodyText ? bodyText.slice(0, 2000) : undefined,
      }
    } catch (uploadError) {
      localLogger?.error('r2-upload-network-error', {
        byteLength: bodyBytes.byteLength,
        error: uploadError,
      })
      return {
        ok: false,
        status: 0,
        statusText: 'Network Error',
        headers: {},
        errorMessage:
          uploadError instanceof Error
            ? uploadError.message
            : 'R2 upload request failed in main process.',
      }
    }
  })

  ipcMain.handle('download-media-from-r2', async (event, payload: R2DownloadPayload) => {
    const reject = (status: number, statusText: string, errorMessage: string) => ({
      ok: false, status, statusText, contentType: '', data: new ArrayBuffer(0), errorMessage,
    })
    if (!isTrustedSender(event.sender, event.senderFrame)) return reject(403, 'Forbidden', 'Untrusted renderer sender.')
    if (typeof payload?.downloadUrl !== 'string' || !payload.downloadUrl.trim()) {
      return reject(400, 'Bad Request', 'Missing presigned R2 download URL.')
    }
    let parsedUrl: URL
    try {
      parsedUrl = new URL(payload.downloadUrl)
    } catch {
      return reject(400, 'Bad Request', 'Invalid presigned R2 download URL.')
    }
    if (parsedUrl.username || parsedUrl.password) {
      return reject(400, 'Bad Request', 'Presigned R2 download URL must not contain embedded credentials.')
    }
    const allowedProtocol = app.isPackaged
      ? parsedUrl.protocol === 'https:'
      : parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:'
    if (!allowedProtocol) return reject(400, 'Bad Request', 'Unsupported protocol for R2 download URL.')
    if (app.isPackaged && parsedUrl.port !== '' && parsedUrl.port !== '443') {
      return reject(403, 'Forbidden', 'Packaged Kiosk only allows HTTPS port 443 for R2 download URL.')
    }
    if (!isAllowedR2UploadHostname(parsedUrl.hostname, app.isPackaged)) {
      return reject(403, 'Forbidden', 'Disallowed hostname for R2 download URL.')
    }
    try {
      const response = await net.fetch(parsedUrl.toString(), {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(60_000),
      })
      if (!response.ok) return reject(response.status, response.statusText, 'R2 media download was rejected.')
      const declaredLength = Number(response.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > MAX_R2_DOWNLOAD_BYTES) {
        return reject(413, 'Payload Too Large', 'R2 media exceeds 26 MiB limit.')
      }
      const data = await response.arrayBuffer()
      if (data.byteLength === 0) return reject(422, 'Unprocessable Content', 'R2 media is empty.')
      if (data.byteLength > MAX_R2_DOWNLOAD_BYTES) {
        return reject(413, 'Payload Too Large', 'R2 media exceeds 26 MiB limit.')
      }
      return {
        ok: true, status: response.status, statusText: response.statusText,
        contentType: response.headers.get('content-type') ?? 'application/octet-stream', data,
      }
    } catch (downloadError) {
      localLogger?.error('r2-download-network-error', { error: downloadError })
      return reject(0, 'Network Error', downloadError instanceof Error ? downloadError.message : 'R2 media download failed.')
    }
  })

  ipcMain.handle('check-api-health', async (event) => {
    if (!isTrustedSender(event.sender, event.senderFrame)) {
      return { online: false, status: 403 }
    }

    let healthUrl: URL
    try {
      healthUrl = new URL('/health', getApiBaseUrl())
    } catch {
      return { online: false, status: 0 }
    }

    try {
      const response = await net.fetch(healthUrl.toString(), {
        method: 'HEAD',
        redirect: 'error',
        signal: AbortSignal.timeout(3_000),
      })
      evidence.resolved('NETWORK_LOSS')
      return { online: response.ok, status: response.status }
    } catch {
      evidence.observe('NETWORK_LOSS')
      return { online: false, status: 0 }
    }
  })
}

async function createMainWindow(): Promise<void> {
  const kioskMode = isWindowLockdownEnabled()
  exitAuthorized = false
  authenticatedWindowMode = false
  keyboardLockdownEnabled = true
  const preloadPath = path.join(electronDirectory, 'preload.cjs')

  mainWindow = new BrowserWindow({
    width: 620,
    height: 760,
    minWidth: 520,
    minHeight: 640,
    show: false,
    fullscreen: false,
    kiosk: false,
    frame: true,
    closable: true,
    minimizable: true,
    maximizable: true,
    skipTaskbar: false,
    alwaysOnTop: false,
    autoHideMenuBar: true,
    backgroundColor: '#08111f',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: preloadPath,
    },
  })

  if (kioskMode) mainWindow.setContentProtection(true)

  configureWindowSecurity(
    mainWindow,
    electronDirectory,
    sendSecurityEventToRenderer,
    process.platform,
    () => authenticatedWindowMode && focusMonitoringEnabled,
    () => keyboardLockdownEnabled,
  )
  stopDisplayWatcher?.()
  stopDisplayWatcher = watchDisplayChanges(sendSecurityEventToRenderer)

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'crashed' || details.reason === 'oom') evidence.observe('APP_CRASH')
  })
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })
  mainWindow.on('close', (event) => {
    if (!authenticatedWindowMode || !isProductionLockdownEnabled() || exitAuthorized) return
    event.preventDefault()
    if (mainWindow && focusMonitoringEnabled) enforceKioskWindow(mainWindow)
  })
  mainWindow.on('minimize', () => {
    if (authenticatedWindowMode && focusMonitoringEnabled && isProductionLockdownEnabled() && mainWindow) enforceKioskWindow(mainWindow)
  })
  mainWindow.on('blur', () => {
    if (authenticatedWindowMode && focusMonitoringEnabled && isProductionLockdownEnabled() && mainWindow) {
      setTimeout(() => authenticatedWindowMode && focusMonitoringEnabled && mainWindow && enforceKioskWindow(mainWindow), 0)
    }
  })
  mainWindow.on('closed', () => {
    stopDisplayWatcher?.()
    stopDisplayWatcher = null
    mainWindow = null
  })

  if (!app.isPackaged && !process.argv.includes('--serve-built')) {
    await mainWindow.loadURL(getDevRendererUrl())
    return
  }

  await mainWindow.loadFile(path.join(electronDirectory, '..', 'dist', 'index.html'))
}

function applyPackagedContentSecurityPolicyHeader(
  responseHeaders: Record<string, string | string[]>,
): void {
  if (!app.isPackaged) return
  deleteHeaderIgnoreCaseArray(responseHeaders, 'content-security-policy')
  responseHeaders['Content-Security-Policy'] = [PACKAGED_CSP]
}

function configureApiCorsAndSecurityHeaders(): void {
  const apiBaseUrl = getApiBaseUrl()
  const apiOrigin = new URL(apiBaseUrl).origin
  const devOrigin = new URL(getDevRendererUrl()).origin
  const shouldBridgeCors = app.isPackaged || apiOrigin !== devOrigin

  const normalizedApiPrefix = apiBaseUrl.replace(/\/+$/, '')
  const apiFilter = { urls: [`${normalizedApiPrefix}/*`] }
  const allowedRendererOrigin =
    !app.isPackaged && !process.argv.includes('--serve-built')
      ? devOrigin
      : 'null'

  const isMainWindowRequest = (webContentsId: number | undefined): boolean => {
    if (typeof webContentsId !== 'number' || !mainWindow || mainWindow.isDestroyed()) return false
    return webContentsId === mainWindow.webContents.id
  }

  if (shouldBridgeCors) {
    session.defaultSession.webRequest.onBeforeSendHeaders(apiFilter, (details, callback) => {
      if (!isMainWindowRequest(details.webContentsId)) {
        callback({ requestHeaders: details.requestHeaders })
        return
      }
      const requestHeaders = { ...details.requestHeaders }
      if (details.method.toUpperCase() === 'OPTIONS') {
        // Preserve Origin on CORS preflight so ASP.NET Core CorsMiddleware handles OPTIONS
        // and returns 204 instead of falling through to routing and returning 405.
        if (!hasHeaderIgnoreCase(requestHeaders, 'origin')) {
          requestHeaders.Origin = allowedRendererOrigin
        }
      } else {
        deleteHeaderIgnoreCase(requestHeaders, 'origin')
      }
      callback({ requestHeaders })
    })
  }

  if (!shouldBridgeCors && !app.isPackaged) {
    return
  }

  // Register a single onHeadersReceived listener so packaged CSP never overwrites the CORS bridge.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders: Record<string, string | string[]> = { ...(details.responseHeaders ?? {}) }
    if (
      shouldBridgeCors &&
      isMainWindowRequest(details.webContentsId) &&
      (details.url === normalizedApiPrefix || details.url.startsWith(`${normalizedApiPrefix}/`))
    ) {
      const receipt = /^\/official-exams\/tickets\/([a-z0-9_-]+)\/submission$/i.exec(details.url.slice(normalizedApiPrefix.length))
      if (receipt && details.method === 'GET') {
        const date = Object.entries(responseHeaders).find(([k]) => k.toLowerCase() === 'date')?.[1]
        const time = Date.parse((Array.isArray(date) ? date[0] : date) ?? '')
        receiptDates.delete(receipt[1])
        if (details.statusCode === 200 && Number.isFinite(time)) receiptDates.set(receipt[1], time)
      }
      deleteHeaderIgnoreCaseArray(responseHeaders, 'access-control-allow-origin')
      responseHeaders['Access-Control-Allow-Origin'] = [allowedRendererOrigin]
      if (!hasHeaderIgnoreCase(responseHeaders, 'access-control-allow-headers')) {
        responseHeaders['Access-Control-Allow-Headers'] = [
          'Authorization, Content-Type, Accept, X-Device-Id, X-Kiosk-Version, X-Kiosk-Session-Token, X-Kiosk-Recovery, X-Kiosk-Sealed',
        ]
      }
      if (!hasHeaderIgnoreCase(responseHeaders, 'access-control-allow-methods')) {
        responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, OPTIONS']
      }
    }
    applyPackagedContentSecurityPolicyHeader(responseHeaders)
    callback({ responseHeaders })
  })
}

function isAllowedKioskMediaPermission(details?: { mediaTypes?: ReadonlyArray<string> }): boolean {
  const mediaTypes = details?.mediaTypes
  if (!Array.isArray(mediaTypes)) return true
  return mediaTypes.length > 0 && mediaTypes.every((type) => type === 'audio' || type === 'video')
}

app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
  if (!app.isPackaged && url.startsWith('https://host.docker.internal:9000/')) {
    event.preventDefault()
    callback(true)
    return
  }
  callback(false)
})

const hasSingleInstanceLock =
  typeof app.requestSingleInstanceLock === 'function' ? app.requestSingleInstanceLock() : true

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      if (authenticatedWindowMode && focusMonitoringEnabled) enforceKioskWindow(mainWindow)
      else mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    localLogger = createLocalLogger(path.join(app.getPath('logs'), 'oral-exam-desktop-kiosk'))
    localLogger.info('application-ready', {
      appVersion: app.getVersion(),
      packaged: app.isPackaged,
      platform: process.platform,
      kioskMode: isWindowLockdownEnabled(),
    })
    Menu.setApplicationMenu(null)
    const agentWatchStarted = startWindowsAgentWatch(electronDirectory, 15_000)
    if (!agentWatchStarted) localLogger.warn('windows-agent-watch-unavailable')
    evidence = new InterruptionEvidence(app.getPath('userData'))
    powerMonitor?.on('suspend', () => evidence.observe('DEVICE_POWER'))
    powerMonitor?.on('resume', () => evidence.resolved('DEVICE_POWER'))
    configureIpc()
    configureApiCorsAndSecurityHeaders()
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const allowed =
        permission === 'media' &&
        isTrustedSender(webContents) &&
        isAllowedKioskMediaPermission(details as { mediaTypes?: ReadonlyArray<string> } | undefined)
      callback(allowed)
    })
    session.defaultSession.setPermissionCheckHandler?.((webContents, permission, _origin, details) => {
      if (!webContents || !isTrustedSender(webContents)) return false
      if (permission !== 'media') return false
      return isAllowedKioskMediaPermission(details as { mediaTypes?: ReadonlyArray<string> } | undefined)
    })
    await createMainWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createMainWindow()
    })
  })
}

app.on('before-quit', () => {
  localLogger?.info('application-before-quit')
  stopWindowsAgentWatch()
})

app.on('will-quit', () => {
  stopWindowsAgentWatch()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, navigationUrl) => {
    if (!isTrustedRendererUrl(navigationUrl, electronDirectory)) event.preventDefault()
  })
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})
