import type { RecoveryClock } from '../types/official-exam.types'
import { sha256Hex } from '../utils/digest'
import { normalizeAttemptScope, ticketScope } from './storage-scope'
import type {
  AntiCheatLogRequest,
  ExamAntiCheatLogResponse,
} from '../types/anti-cheat.types'
import type { ProblemDetails } from '../types/api.types'
import { parseFollowUpOutcome } from '../utils/follow-up-status'
import type {
  ChangePasswordResponse,
  LoginResponse,
  RefreshTokenResponse,
  SessionRevocationReason,
  SessionRevokedEvent,
} from '../types/auth.types'
import type {
  AudioSealResponse,
  AudioUploadAuthorization,
  ByodConflictCode,
  CompleteTicketSectionRequest,
  CompleteTicketSectionResponse,
  CompleteTicketSlotRequest,
  CompleteTicketSlotResponse,
  ConsumeSlotAudioPlayResponse,
  OfflineAudioResponse,
  CheckInPhotoUrlResponse,
  DirectCheckInVerificationResponse,
  ExamAnswer,
  ExamTicketResponse,
  StartExamTicketResponse,
  KioskHeartbeatRequest,
  KioskHeartbeatResponse,
  KioskEnvironmentPolicy,
  KioskExamSection,
  KioskMediaPreCacheItem,
  KioskQuestionItem,
  KioskSectionState,
  KioskSlotState,
  KioskWritingDraftState,
  OfficialExamNextFollowUpResponse,
  RoleplayResponseMode,
  OfficialExamTicketStateResponse,
  StudentWorkstationTicket,
  TicketCheckInPhotoResponse,
  SaveWritingDraftRequest,
  SaveWritingDraftResponse,
  RefreshMediaUrlsResponse,
  SubmissionStatus,
  SubmitQuestionAnswerRequest,
  SubmitQuestionAnswerResponse,
  SubmitResponse,
  WorkstationExamQuestion,
  WorkstationFollowUpItem,
} from '../types/official-exam.types'
import type { SpeechTranscriptionResult } from '../types/speech.types'
import { waitForDevelopmentDelay } from '../utils/development-delay'

const developmentMode = typeof __KIOSK_DEVELOPMENT__ !== 'undefined' && __KIOSK_DEVELOPMENT__
const developmentSttDelayMs = typeof __KIOSK_STT_DELAY_MS__ === 'undefined' ? '' : __KIOSK_STT_DELAY_MS__

export const KIOSK_DEVICE_ID_REGEX = /^[A-Za-z0-9._:-]{16,128}$/
export const KIOSK_VERSION_REGEX = /^[A-Za-z0-9._+-]{2,64}$/

export function isValidKioskDeviceId(value: string | null | undefined): boolean {
  return typeof value === 'string' && KIOSK_DEVICE_ID_REGEX.test(value.trim())
}

export function isValidKioskVersion(value: string | null | undefined): boolean {
  return typeof value === 'string' && KIOSK_VERSION_REGEX.test(value.trim())
}

export class ApiProblemError extends Error {
  readonly status: number
  readonly problem: ProblemDetails

  constructor(problem: ProblemDetails, status: number) {
    super(problem.detail ?? problem.title ?? 'Không thể xử lý yêu cầu với máy chủ.')
    this.name = 'ApiProblemError'
    this.status = status
    this.problem = problem
  }
}

export function classifyByodConflict(error: unknown): ByodConflictCode | null {
  if (!(error instanceof ApiProblemError) || (error.status !== 409 && error.status !== 403)) return null
  const combined = `${error.problem.type ?? ''} ${error.problem.title ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  if (combined.includes('DEVICE_MISMATCH') || combined.includes('DEVICE-MISMATCH')) {
    return 'DEVICE_MISMATCH'
  }
  if (error.status !== 409) return null
  if (combined.includes('ACTIVE_SESSION_CONFLICT') || combined.includes('ACTIVE-SESSION-CONFLICT')) {
    return 'ACTIVE_SESSION_CONFLICT'
  }
  if (combined.includes('DEVICE_IN_USE_OTHER_TICKET') || combined.includes('DEVICE-IN-USE-OTHER-TICKET')) {
    return 'DEVICE_IN_USE_OTHER_TICKET'
  }
  return null
}

export function isTicketLockedError(error: unknown): boolean {
  if (!(error instanceof ApiProblemError) || error.status !== 409) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return combined.includes('TICKET_LOCKED') || combined.includes('TICKET-LOCKED')
}

export function isSectionLockedError(error: unknown): boolean {
  if (!(error instanceof ApiProblemError) || error.status !== 409) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return combined.includes('SECTION_LOCKED') || combined.includes('SECTION-LOCKED')
}

function isConflictCode(error: unknown, code: string): boolean {
  if (!(error instanceof ApiProblemError) || error.status !== 409) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return combined.includes(code) || combined.includes(code.replaceAll('_', '-'))
}

export function isRoleplayReceiptsPending(error: unknown): boolean { return isConflictCode(error, 'ROLEPLAY_RECEIPTS_PENDING') }
export function isSlotLockedError(error: unknown): boolean { return isConflictCode(error, 'SLOT_LOCKED') }
export function isAudioPlayLimitExceededError(error: unknown): boolean { return isConflictCode(error, 'AUDIO_PLAY_LIMIT_EXCEEDED') }
export function isStaleDraftVersionError(error: unknown): boolean { return isConflictCode(error, 'STALE_DRAFT_VERSION') }
export function isUnansweredSectionError(error: unknown): boolean { return isConflictCode(error, 'UNANSWERED_QUESTIONS_IN_SECTION') }
export function isUnansweredSlotError(error: unknown): boolean { return isConflictCode(error, 'UNANSWERED_QUESTIONS_IN_SLOT') }
export function isSubmissionAlreadyExistsError(error: unknown): boolean {
  return isConflictCode(error, 'SUBMISSION_ALREADY_EXISTS')
}

// Lỗi xác minh audio trên R2 (thiếu object, sai content-type/dung lượng, lệch SHA-256). Những lỗi này
// nghĩa là bản ghi âm trên R2 không còn khớp với draft hiện tại nên draft phải quay lại bước ghi âm.
export function isAudioVerificationFailure(error: unknown): boolean {
  if (!(error instanceof ApiProblemError) || (error.status !== 409 && error.status !== 404)) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return (
    combined.includes('AUDIO_HASH_MISMATCH') ||
    combined.includes('AUDIO_HASH-MISMATCH') ||
    combined.includes('AUDIO_OBJECT_NOT_FOUND') ||
    combined.includes('AUDIO_OBJECT-NOT-FOUND') ||
    combined.includes('SHA-256 KHÔNG KHỚP') ||
    combined.includes('KHÔNG TÌM THẤY FILE AUDIO') ||
    combined.includes('KHÔNG ĐÚNG ĐỊNH DẠNG HOẶC VƯỢT QUÁ DUNG LƯỢNG')
  )
}

export function isKioskUpgradeRequiredError(error: unknown): boolean {
  if (!(error instanceof ApiProblemError) || error.status !== 426) return false
  const combined = `${error.problem.errorCode ?? ''} ${error.problem.detail ?? ''} ${error.message}`.toUpperCase()
  return combined.includes('KIOSK_UPGRADE_REQUIRED') || combined.includes('UPGRADE_REQUIRED')
}

export function describeKioskUpgradeRequired(error: unknown, currentVersion: string): string {
  const normalizedCurrentVersion = currentVersion.trim() || 'không xác định'
  let minimumVersion = 'không xác định'
  if (error instanceof ApiProblemError) {
    minimumVersion = error.problem.minimumSupportedVersion?.trim() || minimumVersion
    if (minimumVersion === 'không xác định') {
      const match = error.problem.detail?.match(/tối thiểu được hỗ trợ là\s+([A-Za-z0-9._+-]+)/i)
      minimumVersion = match?.[1]?.replace(/\.$/, '') || minimumVersion
    }
  }
  return `Phiên bản đang dùng: ${normalizedCurrentVersion}. Phiên bản tối thiểu cần tải: ${minimumVersion}. Hãy tải đúng phiên bản trước khi vào thi.`
}

export function isTicketNotInProgressError(error: unknown): boolean {
  if (!(error instanceof ApiProblemError) || error.status !== 409) return false
  const combined = `${error.problem.type ?? ''} ${error.problem.detail ?? ''} ${error.problem.errorCode ?? ''} ${error.message}`.toUpperCase()
  return (
    combined.includes('TICKET_NOT_IN_PROGRESS') ||
    combined.includes('TICKET-NOT-IN-PROGRESS') ||
    combined.includes('KHÔNG Ở TRẠNG THÁI ĐANG THI')
  )
}

export function describeByodConflict(code: ByodConflictCode): string {
  switch (code) {
    case 'DEVICE_MISMATCH':
      return 'Vé thi này đã được khóa với một thiết bị khác. Nếu bạn cần đổi sang máy dự phòng, vui lòng báo Giám thị hoặc Cán bộ Khảo thí mở khóa thiết bị BYOD.'
    case 'ACTIVE_SESSION_CONFLICT':
      return 'Phiên thi trên thiết bị này đã bị thay thế bởi một phiên đăng nhập mới hơn. Vui lòng ngừng thao tác và báo Giám thị phòng thi.'
    case 'DEVICE_IN_USE_OTHER_TICKET':
      return 'Thiết bị này đang được gắn với vé thi của một thí sinh khác trong cùng ca thi. Vui lòng liên hệ Giám thị hoặc Cán bộ Khảo thí.'
  }
}

interface ApiClientOptions {
  onConnectivity?: (connected: boolean) => void
  onResumeRequired?: (ticketId: string) => void
  baseUrl: string
  deviceId?: string
  kioskVersion?: string
  onSessionRevoked?: (event: SessionRevokedEvent) => void
}

interface RequestOptions {
  method?: string
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  isMultipart?: boolean
  skipAuth?: boolean
  skipRefresh?: boolean
}

interface JsonRecord {
  [key: string]: unknown
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readString(record: JsonRecord, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  return trimmed || '/api/v1'
}

function parseProblem(payload: unknown, status: number, fallback: string): ProblemDetails {
  if (!isRecord(payload)) {
    return { status, title: 'Lỗi kết nối hoặc máy chủ', detail: fallback }
  }

  const detail = readString(payload, 'detail', 'Detail', 'error', 'Error', 'message', 'Message') ?? fallback
  const title = readString(payload, 'title', 'Title') ?? (status >= 500 ? 'Lỗi máy chủ' : 'Không thể xử lý yêu cầu')
  const payloadStatus = payload.status ?? payload.Status
  const rawCurrentDraftVersion = payload.currentDraftVersion ?? payload.CurrentDraftVersion
  const currentDraftVersion =
    typeof rawCurrentDraftVersion === 'number' && Number.isFinite(rawCurrentDraftVersion)
      ? rawCurrentDraftVersion
      : undefined
  return {
    type: readString(payload, 'type', 'Type'),
    title,
    detail,
    status: typeof payloadStatus === 'number' ? payloadStatus : status,
    instance: readString(payload, 'instance', 'Instance'),
    errorCode: readString(payload, 'errorCode', 'ErrorCode'),
    minimumSupportedVersion: readString(payload, 'minimumSupportedVersion', 'MinimumSupportedVersion'),
    currentDraftVersion,
    errors: isRecord(payload.errors) ? (payload.errors as Record<string, string[]>) : undefined,
  }
}

function unwrap<T>(payload: unknown): T {
  if (isRecord(payload) && 'value' in payload) return payload.value as T
  return payload as T
}

interface WindowWithKioskR2Bridge {
  kioskApi?: {
    uploadAudioToR2?: (request: {
      uploadUrl: string
      headers: Record<string, string>
      data: ArrayBuffer
    }) => Promise<{
      ok: boolean
      status: number
      statusText: string
        headers: Record<string, string>
        sha256Base64?: string
      bodyText?: string
      errorMessage?: string
    }>
  }
}

export interface RecoveryIncident {
  seal?: import('../types/offline-draft.types').OfflineSeal
  postShiftVerified?: boolean
  id: string
  evidenceCode?: 'UPLOAD_REJECTED' | 'APP_CRASH' | 'EMERGENCY_EXIT' | 'DEVICE_POWER' | 'NETWORK_LOSS' | 'UNKNOWN'
  followUpIndex?: number
  kind: 'SESSION_INTERRUPTED' | 'UPLOAD_PENDING' | 'NO_VALID_RECORDING' | 'SYNC_TIMEOUT' | 'STORAGE_ERROR' | 'VERSION_CONFLICT'
  questionId?: string | null
  questionItemId?: string | null
  captureId?: string | null
  detectedAt: string
}
export interface RecoveryReport extends RecoveryClock {
  postShift?: boolean
  resumeState?: 'ACTIVE' | 'HOLD' | 'RESUME_READY' | 'BLOCKED' | 'SYNC_ONLY' | 'SEALED_SYNC' | null
  resumeIncidentId?: string | null
  compensationSeconds?: number
  offlineSections?: { sectionId: string; startsAt: string; deadlineUtc: string; allocatedSeconds?: number; allowManualNext?: boolean }[]
  ticketId: string
  status: string
  pendingCount: number
  lastSyncAt: string
  incidents: (RecoveryIncident & { status: string; canReplaceInterruptedRecording?: boolean; reason?: string | null })[]
}

export function deliveryDecision(report: RecoveryReport | undefined, ticketId: string, questionId: string,
  item: string | null | undefined, turn: number, hash: string | null) {
  if (!hash || report?.ticketId !== ticketId) return undefined
  return report.incidents.find(i => (i.kind === 'SYNC_TIMEOUT' || i.kind === 'UPLOAD_PENDING') &&
    i.questionId === questionId && (i.questionItemId ?? null) === (item ?? null) &&
    (i.followUpIndex ?? 0) === turn && i.captureId === hash)
}

// A pending-upload incident locks the turn. Let the server check the original
// seal or exact saved draft first, even if the Part ended several minutes ago.
export function writingIssue(start: string | undefined, now: number, shiftEnd: string | undefined,
  late: boolean, rejected = false) {
  const end = Date.parse(shiftEnd ?? '')
  if (Number.isFinite(end)) {
    if (now > end + 120_000) return 'SYNC_TIMEOUT' as const
    if (!rejected) return undefined
  }
  return deliveryIssue(start, now, late)
}

export function deliveryIssue(start: string | undefined, now: number, late: boolean) {
  if (late) return 'SYNC_TIMEOUT' as const
  if (start && now - Date.parse(start) >= 120_000) return 'UPLOAD_PENDING' as const
  return undefined
}

export class VersionUnavailable extends Error {
  constructor() { super('Không thể xác minh phiên bản. Vui lòng thử lại.') }
}

export function verifyTicketVersion(
  ticket: Pick<StudentWorkstationTicket, 'id' | 'requiredKioskVersion' | 'examConfigVersion'> &
    Partial<Pick<StudentWorkstationTicket, 'status' | 'examStartedAt'>>,
  client: string | null,
  pins: Pick<Storage, 'getItem' | 'setItem'>,
): string {
  const required = ticket.requiredKioskVersion
  const config = ticket.examConfigVersion
  if (!required || !/^\d+\.\d+\.\d+$/.test(required)) throw new VersionUnavailable()
  if (client !== required && client !== 'desktop-kiosk-' + required) {
    throw new ApiProblemError({ status: 426, errorCode: 'KIOSK_UPGRADE_REQUIRED',
      minimumSupportedVersion: required, detail: 'KIOSK_UPGRADE_REQUIRED' }, 426)
  }
  const canRefreshPreStartConfig = ticket.status === 'SCHEDULED' && !ticket.examStartedAt
  if (!config) {
    if (canRefreshPreStartConfig) return 'precheck-pending'
    throw new VersionUnavailable()
  }
  if (!/^[0-9a-f]{32}\.[1-9]\d*$/.test(config)) throw new VersionUnavailable()
  const key = 'oes.config.' + ticket.id
  const previous = pins.getItem(key)
  if (previous && previous !== config) {
    if (!canRefreshPreStartConfig) throw new VersionUnavailable()
    pins.setItem(key, config)
    return config
  }
  if (!previous) pins.setItem(key, config)
  return config
}

export class ApiClient {
  private readonly baseUrl: string
  private deviceId: string | null
  private readonly kioskVersion: string | null
  private onSessionRevokedHandler: ((event: SessionRevokedEvent) => void) | null
  private refreshPromise: Promise<string> | null = null
  private accessToken: string | null = null
  private refreshTokenValue: string | null = null
  private kioskSessionToken: string | null = null
  private storedUser: LoginResponse['user'] | null = null
  private sessionRevoked = false
  private sessionEpoch = 0
  private readonly audioAttempts = new Map<string, { id: string; inFlight: boolean }>()

  private readonly onConnectivity?: (connected: boolean) => void
  private readonly onResumeRequired?: (ticketId: string) => void
  private requestSequence = 0
  private reportedSequence = 0

  private async fetchApi(path: string, init: RequestInit) {
    const sequence = ++this.requestSequence
    const report = (connected: boolean) => {
      if (init.signal?.aborted || sequence < this.reportedSequence) return
      this.reportedSequence = sequence
      this.onConnectivity?.(connected)
    }
    try {
      const response = await fetch(this.baseUrl + path, init)
      report(true)
      return response
    } catch (error) {
      if (error instanceof TypeError) report(false)
      throw error
    }
  }

  constructor(options: ApiClientOptions) {
    this.onConnectivity = options.onConnectivity
    this.onResumeRequired = options.onResumeRequired
    this.baseUrl = normalizeBaseUrl(options.baseUrl)
    const rawDeviceId = options.deviceId?.trim() || null
    const rawKioskVersion = options.kioskVersion?.trim() || null
    if (rawDeviceId && !KIOSK_DEVICE_ID_REGEX.test(rawDeviceId)) {
      throw new Error('Định danh thiết bị X-Device-Id không hợp lệ theo chuẩn Kiosk.')
    }
    if (rawKioskVersion && !KIOSK_VERSION_REGEX.test(rawKioskVersion)) {
      throw new Error('Phiên bản ứng dụng X-Kiosk-Version không hợp lệ theo chuẩn Kiosk.')
    }
    this.deviceId = rawDeviceId
    this.kioskVersion = rawKioskVersion
    this.onSessionRevokedHandler = options.onSessionRevoked ?? null
  }

  setOnSessionRevoked(handler: ((event: SessionRevokedEvent) => void) | null): void {
    this.onSessionRevokedHandler = handler
  }

  private notifySessionRevoked(error: unknown): void {
    if (this.sessionRevoked) return
    this.sessionRevoked = true
    this.clearSession()
    const event = buildSessionRevokedEvent(error)
    this.onSessionRevokedHandler?.(event)
  }

  getBaseUrl(): string {
    return this.baseUrl
  }

  getDeviceId(): string | null {
    return this.deviceId
  }

  setDeviceId(deviceId: string | null | undefined): void {
    const rawDeviceId = deviceId?.trim() || null
    if (rawDeviceId && !KIOSK_DEVICE_ID_REGEX.test(rawDeviceId)) {
      throw new Error('Định danh thiết bị X-Device-Id không hợp lệ theo chuẩn Kiosk.')
    }
    this.deviceId = rawDeviceId
  }

  setSession(response: LoginResponse | RefreshTokenResponse): void {
    this.sessionRevoked = false
    this.accessToken = response.accessToken
    this.refreshTokenValue = response.refreshToken
  }

  setKioskSessionToken(token: string | null): void {
    this.kioskSessionToken = token?.trim() || null
  }

  getKioskSessionToken(): string | null {
    return this.kioskSessionToken
  }

  clearSession(): void {
    this.sessionEpoch += 1
    this.audioAttempts.clear()
    this.configPins.clear()
    this.entryConfig = undefined
    this.refreshPromise = null
    this.accessToken = null
    this.refreshTokenValue = null
    this.kioskSessionToken = null
    this.storedUser = null
  }

  getStoredUser(): LoginResponse['user'] | null {
    return this.storedUser
  }

  setUser(user: LoginResponse['user']): void {
    this.storedUser = user
  }

  async login(username: string, password: string): Promise<LoginResponse> {
    const response = await this.request<LoginResponse>('/auth/kiosk/password-login', {
      method: 'POST',
      body: { username, password },
      skipAuth: true,
      skipRefresh: true,
    })
    this.sessionEpoch += 1
    this.audioAttempts.clear()
    this.setSession(response)
    this.setUser(response.user)
    return response
  }

  async refresh(): Promise<string> {
    if (this.sessionRevoked) {
      throw new ApiProblemError(
        {
          status: 401,
          title: 'Phiên đăng nhập đã bị thu hồi',
          detail: 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi.',
        },
        401,
      )
    }

    const refreshToken = this.refreshTokenValue
    if (!refreshToken) {
      const missingError = new Error('Không còn refresh token để khôi phục phiên.')
      this.notifySessionRevoked(missingError)
      throw missingError
    }

    if (!this.refreshPromise) {
      const refreshEpoch = this.sessionEpoch
      const pendingRefresh = this.request<RefreshTokenResponse>('/auth/kiosk/refresh-token', {
        method: 'POST',
        body: { refreshToken },
        skipAuth: true,
        skipRefresh: true,
      })
        .then((response) => {
          if (this.sessionEpoch !== refreshEpoch) {
            throw new ApiProblemError(
              {
                status: 401,
                title: 'Phiên đăng nhập đã bị thay đổi',
                detail: 'Phiên đăng nhập đã bị xóa hoặc thay đổi trong lúc làm mới token.',
              },
              401,
            )
          }
          this.setSession(response)
          return response.accessToken
        })
        .catch((refreshError: unknown) => {
          if (
            this.sessionEpoch === refreshEpoch &&
            refreshError instanceof ApiProblemError &&
            (refreshError.status === 401 ||
              refreshError.status === 403 ||
              refreshError.status === 409 ||
              refreshError.status === 400)
          ) {
            this.notifySessionRevoked(refreshError)
          }
          throw refreshError
        })
        .finally(() => {
          if (this.refreshPromise === pendingRefresh) {
            this.refreshPromise = null
          }
        })
      this.refreshPromise = pendingRefresh
    }

    return this.refreshPromise
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<ChangePasswordResponse> {
    const response = await this.request<ChangePasswordResponse>('/auth/kiosk/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    })
    this.setSession(response)
    return response
  }

  private readonly configPins = new Map<string, string>()
  private entryConfig?: { id: string; version: string; storageNamespace?: string | null }

  async verifyEntry(): Promise<StudentWorkstationTicket> {
    this.entryConfig = undefined
    const ticket = await this.getCurrentTicket()
    const version = verifyTicketVersion(ticket, this.kioskVersion, { getItem: key => this.configPins.get(key) ?? null, setItem: (key, value) => this.configPins.set(key, value) })
    this.entryConfig = { id: ticket.id, version, storageNamespace: ticket.storageNamespace }
    return ticket
  }

  async getCurrentTicket(): Promise<StudentWorkstationTicket> {
    const payload = await this.request<unknown>('/official-exams/tickets/current', { headers: { 'X-Roleplay-Protocol': '1' } })
    const ticket = normalizeTicket(unwrap<unknown>(payload))
    if (this.entryConfig) {
      if (ticket.id !== this.entryConfig.id || ticket.storageNamespace !== this.entryConfig.storageNamespace)
        throw new VersionUnavailable()
      const canRefreshPreStartConfig = ticket.status === 'SCHEDULED' && !ticket.examStartedAt
      const currentConfig = ticket.examConfigVersion ?? (canRefreshPreStartConfig ? 'precheck-pending' : null)
      if (currentConfig !== this.entryConfig.version) {
        if (
          canRefreshPreStartConfig &&
          currentConfig &&
          (currentConfig === 'precheck-pending' || /^[0-9a-f]{32}\.[1-9]\d*$/.test(currentConfig))
        ) {
          if (ticket.examConfigVersion) this.configPins.set('oes.config.' + ticket.id, ticket.examConfigVersion)
          this.entryConfig = { ...this.entryConfig, version: currentConfig }
        } else {
          throw new VersionUnavailable()
        }
      }
    }
    return ticket
  }

  async getTicketState(ticketId: string): Promise<OfficialExamTicketStateResponse> {
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}`)
    const record = unwrapRecord(unwrap<unknown>(payload), 'Trạng thái vé không hợp lệ.')
    const state = normalizeTicketState(record)
    const scope = ticketScope(record.storageNamespace, ticketId, state.shiftId)
    if (state.ticketId !== ticketId || (this.entryConfig && scope !== (this.entryConfig.storageNamespace ?? '') && (scope || this.entryConfig.storageNamespace?.includes('-'))))
      throw new VersionUnavailable()
    return state
  }

  async checkIn(ticketId: string, sealed = false, finalDelivery = false): Promise<ExamTicketResponse> {
    const epoch = this.sessionEpoch
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in`, {
      method: 'POST',
      headers: sealed ? { 'X-Kiosk-Sealed': '1', ...(finalDelivery ? { 'X-Kiosk-Final': '1' } : {}) } : undefined,
      body: this.deviceId ? { deviceId: this.deviceId, kioskVersion: this.kioskVersion } : undefined,
    })
    const normalized = normalizeTicketResponse(unwrap<unknown>(payload))
    if (epoch !== this.sessionEpoch || normalized.id !== ticketId) {
      throw new Error('Phiên thi đã thay đổi. Vui lòng đăng nhập lại.')
    }
    if (normalized.activeSessionToken) {
      this.setKioskSessionToken(normalized.activeSessionToken)
    }
    return normalized
  }

  async startExam(ticketId: string): Promise<StartExamTicketResponse> {
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}/start`, {
      method: 'POST',
      headers: { 'X-Kiosk-Recovery': '2', 'X-Roleplay-Protocol': '1' },
    })
    const record = unwrapRecord(unwrap<unknown>(payload), 'Phản hồi bắt đầu bài thi không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi bắt đầu bài thi thiếu mã vé.'),
      examStartedAt: requiredString(record, 'examStartedAt', 'Phản hồi bắt đầu bài thi thiếu thời điểm bắt đầu.'),
      examDeadlineUtc: nullableString(record, 'examDeadlineUtc'),
      activeSectionId: nullableString(record, 'activeSectionId'),
      activeSlotId: nullableString(record, 'activeSlotId'),
      activeSlotDeadlineUtc: nullableString(record, 'activeSlotDeadlineUtc'),
      autoSubmittedOnTimeout: record.autoSubmittedOnTimeout === true,
    }
  }

  async uploadCheckInPhoto(
    ticket: StudentWorkstationTicket,
    photo: Blob,
  ): Promise<TicketCheckInPhotoResponse> {
    const ticketId = ticket.id
    const epoch = this.sessionEpoch
    if (ticket.examStartedAt || ticket.isKioskLocked || !['SCHEDULED', 'IN_PROGRESS'].includes(ticket.status)) {
      throw new Error('Không thể đổi ảnh khi bài thi đã bắt đầu hoặc vé thi không còn khả dụng.')
    }
    // A restored login has no kiosk token. Only resume an existing binding before a retake.
    // Never rotate a supplied token in response to a conflict.
    if (ticket.deviceId && !this.kioskSessionToken) {
      if (ticket.deviceId !== this.deviceId) {
        throw new ApiProblemError({ status: 409, title: 'DEVICE_MISMATCH' }, 409)
      }
      const resumed = await this.checkIn(ticketId)
      if (epoch !== this.sessionEpoch || !resumed.activeSessionToken || resumed.examStartedAt ||
          resumed.autoSubmittedOnTimeout || !['SCHEDULED', 'IN_PROGRESS'].includes(resumed.status)) {
        throw new Error('Chưa thể xác nhận phiên thi để đổi ảnh. Vui lòng báo Giám thị.')
      }
    }
    const formData = new FormData()
    formData.append('photo', photo, 'check-in.jpg')
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in-photo`,
      { method: 'POST', body: formData, isMultipart: true },
    )
    const saved = normalizeCheckInPhotoResponse(unwrap<unknown>(payload))
    if (epoch !== this.sessionEpoch || saved.ticketId !== ticketId || !saved.hasCheckInPhoto) {
      throw new Error('Chưa xác nhận được ảnh điểm danh cho vé thi này.')
    }
    return saved
  }

  async getCheckInPhotoUrl(ticketId: string): Promise<CheckInPhotoUrlResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in-photo-url`,
    )
    return normalizeCheckInPhotoUrlResponse(unwrap<unknown>(payload))
  }

  async requestDirectCheckInVerification(
    ticketId: string,
    reason: string,
  ): Promise<DirectCheckInVerificationResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/direct-check-in-verification/request`,
      { method: 'POST', body: { reason } },
    )
    return normalizeDirectCheckInVerificationResponse(unwrap<unknown>(payload))
  }

  async resumeTicket(ticketId: string, incidentId: string): Promise<RecoveryReport> {
    const result = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/resume`,
      { method: 'POST', signal: AbortSignal.timeout(10000), body: { incidentId } },
    )
    return unwrap<RecoveryReport>(result)
  }

  async reportRecovery(ticketId: string, pendingCount: number, incident?: RecoveryIncident, sealKey?: string): Promise<RecoveryReport> {
    const result = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/recovery`,
      { method: 'POST', signal: AbortSignal.timeout(10000), body: { pendingCount, incident, sealKey } },
    )
    return unwrap<RecoveryReport>(result)
  }

  async sendHeartbeat(
    ticketId: string,
    request: KioskHeartbeatRequest = {},
    signal?: AbortSignal,
  ): Promise<KioskHeartbeatResponse> {
    const clampedDb =
      typeof request.audioLevelDb === 'number' && Number.isFinite(request.audioLevelDb)
        ? Math.max(0, Math.min(150, Math.round(request.audioLevelDb)))
        : null

    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/heartbeat`,
      {
        method: 'POST',
        body: {
          audioLevelDb: clampedDb,
          isFullscreen: request.isFullscreen ?? null,
          displayCount: request.displayCount ?? null,
          deviceId: request.deviceId ?? this.deviceId,
          kioskVersion: request.kioskVersion ?? this.kioskVersion,
        },
        signal,
      },
    )
    return normalizeHeartbeatResponse(unwrap<unknown>(payload))
  }

  async getKioskEnvironmentPolicy(shiftId: string): Promise<KioskEnvironmentPolicy> {
    const record = unwrapRecord(
      unwrap<unknown>(await this.request(`/official-exams/shifts/${encodeURIComponent(shiftId)}/kiosk-environment-policy`)),
      'Phản hồi chính sách môi trường thi không hợp lệ.',
    )
    return {
      shiftId: requiredString(record, 'shiftId', 'Chính sách môi trường thi thiếu shiftId.'),
      allowMultipleDisplays: record.allowMultipleDisplays === true,
      enableKeyboardLockdown: record.enableKeyboardLockdown !== false,
      enableFocusMonitoring: record.enableFocusMonitoring !== false,
    }
  }

  async consumeEmergencyExitChallenge(
    ticketId: string,
    challenge: string,
  ): Promise<{ ticketId: string; exitAuthorized: boolean; consumedAtUtc: string }> {
    return unwrap(await this.request(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/emergency-exit/consume`,
      { method: 'POST', body: { challenge: challenge.trim() } },
    ))
  }

  async completeSection(
    ticketId: string,
    sectionId: string,
    request: CompleteTicketSectionRequest,
  ): Promise<CompleteTicketSectionResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/sections/${encodeURIComponent(sectionId)}/complete`,
      { method: 'POST', body: request },
    )
    return normalizeCompleteTicketSectionResponse(unwrap<unknown>(payload))
  }

  async completeSlot(ticketId: string, slotId: string, request: CompleteTicketSlotRequest): Promise<CompleteTicketSlotResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/slots/${encodeURIComponent(slotId)}/complete`,
      { method: 'POST', body: request },
    )
    return normalizeCompleteTicketSlotResponse(unwrap<unknown>(payload))
  }

  async syncOfflineAudio(ticketId: string, leaseId: string, plays: { slotId: string; audioPlayCount: number }[]): Promise<OfflineAudioResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/offline-audio`,
      { method: 'POST', body: { leaseId, plays }, signal: AbortSignal.timeout(10000) },
    )
    return unwrap<OfflineAudioResponse>(payload)
  }

  async consumeSlotAudioPlay(
    ticketId: string,
    slotId: string,
    clientAttemptId?: string,
    signal?: AbortSignal,
  ): Promise<ConsumeSlotAudioPlayResponse> {
    const path = `/official-exams/tickets/${encodeURIComponent(ticketId)}/slots/${encodeURIComponent(slotId)}/consume-audio-play`
    const pending = this.audioAttempts.get(path)
    if (pending?.inFlight) throw new Error('Đang xác nhận lượt nghe âm thanh.')
    const attempt = { id: pending?.id ?? (clientAttemptId?.trim() || crypto.randomUUID()), inFlight: true }
    this.audioAttempts.set(path, attempt)
    try {
      const payload = await this.request<unknown>(path, {
        method: 'POST',
        body: { clientAttemptId: attempt.id },
        signal,
      })
      if (this.audioAttempts.get(path) !== attempt) throw new Error('Phiên thi đã thay đổi.')
      const counter = normalizeConsumeSlotAudioPlayResponse(unwrap<unknown>(payload))
      if (counter.ticketId !== ticketId || counter.slotId !== slotId) throw new Error('Lượt nghe không khớp với vé thi hoặc Slot.')
      this.audioAttempts.delete(path)
      return counter
    } catch (error) {
      // Reuse the ID only while the outcome is unknown and playback has not started.
      attempt.inFlight = false
      if (
        error instanceof ApiProblemError && error.status > 0 && error.status < 500 &&
          error.status !== 408 && error.status !== 429 &&
        this.audioAttempts.get(path) === attempt
      ) {
        this.audioAttempts.delete(path)
      }
      throw error
    }
  }

  async saveWritingDraft(ticketId: string, questionId: string, request: SaveWritingDraftRequest): Promise<SaveWritingDraftResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/writing-draft`,
      { method: 'PUT', body: request },
    )
    return normalizeSaveWritingDraftResponse(unwrap<unknown>(payload))
  }

  async refreshMediaUrls(ticketId: string): Promise<RefreshMediaUrlsResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/media-urls`,
      { method: 'POST', body: {} },
    )
    return normalizeRefreshMediaUrlsResponse(unwrap<unknown>(payload))
  }

  async logAntiCheat(request: AntiCheatLogRequest): Promise<ExamAntiCheatLogResponse> {
    const payload = await this.request<unknown>('/official-exams/anti-cheat/log', {
      method: 'POST',
      body: {
        ...request,
        severity: request.severity.toLowerCase(),
      },
    })
    return normalizeAntiCheatLogResponse(unwrap<unknown>(payload), request)
  }

  async transcribe(audio: Blob, vocabularyHint: string, clientTranscript: string): Promise<SpeechTranscriptionResult> {
    await waitForDevelopmentDelay(
      developmentMode,
      developmentSttDelayMs,
    )
    const formData = new FormData()
    formData.append('file', audio, 'speech.webm')
    formData.append('vocabularyHint', vocabularyHint)
    formData.append('clientTranscript', clientTranscript)
    const payload = await this.request<unknown>('/speech/stt', {
      method: 'POST',
      body: formData,
      isMultipart: true,
    })
    const record = unwrap<unknown>(payload)
    if (!isRecord(record)) throw new Error('Phản hồi STT không hợp lệ.')
    const text = readString(record, 'text', 'Text') ?? ''
    const rawConfidence = record.confidenceScore ?? record.ConfidenceScore
    return {
      text,
      rawText: readString(record, 'rawText', 'RawText') ?? null,
      provider: readString(record, 'provider', 'Provider') ?? null,
      timestampsJson: readString(record, 'timestampsJson', 'TimestampsJson') ?? null,
      confidenceScore: typeof rawConfidence === 'number' && Number.isFinite(rawConfidence) ? rawConfidence : null,
    }
  }

  async synthesizeSpeech(text: string, signal?: AbortSignal, voiceName?: string): Promise<Blob> {
    const trimmed = text.trim()
    if (!trimmed) {
      throw new Error('Nội dung văn bản cần đọc không được để trống.')
    }
    const trimmedVoice = voiceName?.trim()
    return this.requestBinary(
      '/speech/tts',
      {
        method: 'POST',
        body: trimmedVoice ? { text: trimmed, voiceName: trimmedVoice } : { text: trimmed },
        headers: { Accept: 'audio/mpeg, audio/wav, audio/*, application/json' },
        signal,
      },
      false,
    )
  }

  async createAudioUploadAuthorization(ticketId: string): Promise<AudioUploadAuthorization> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-upload-authorizations`,
      { method: 'POST' },
    )
    return normalizeAudioUploadAuthorization(payload)
  }

  async createQuestionAudioUploadAuthorization(
    ticketId: string,
    questionId: string,
    followUpIndex: number,
    expectedSha256Base64?: string | null,
    questionItemId?: string | null,
    expectedRecordingCount?: number,
    seal?: import('../types/offline-draft.types').OfflineSeal,
  ): Promise<AudioUploadAuthorization> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/audio-upload-authorizations`,
      {
        method: 'POST',
        body: {
          followUpIndex,
          questionItemId: questionItemId ?? null,
          ...(seal ? { seal } : {}),
          ...(expectedRecordingCount !== undefined ? { expectedRecordingCount } : {}),
          ...(expectedSha256Base64 ? { expectedSha256Base64 } : {}),
        },
      },
    )
    return normalizeAudioUploadAuthorization(payload)
  }

  async uploadAudio(authorization: AudioUploadAuthorization, audio: Blob, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }

    const hasContentType = Object.keys(authorization.requiredHeaders).some(
      (key) => key.toLowerCase() === 'content-type',
    )
    const headers: Record<string, string> = {
      ...(hasContentType ? {} : { 'Content-Type': 'audio/webm' }),
      ...authorization.requiredHeaders,
    }
    const expectedSha256Base64 = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === 'x-amz-checksum-sha256',
    )?.[1]

    const r2Uploader =
      typeof window !== 'undefined'
        ? (window as unknown as WindowWithKioskR2Bridge).kioskApi?.uploadAudioToR2
        : undefined
    if (r2Uploader) {
      const buffer = await audio.arrayBuffer()
      if (signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError')
      }

      const result = await r2Uploader({
        uploadUrl: authorization.uploadUrl,
        headers,
        data: buffer,
      })

      if (!result.ok) {
        if (result.status > 0) {
          throw new ApiProblemError(
            {
              status: result.status,
              title: 'Không tải được audio lên kho lưu trữ.',
              detail: result.bodyText
                ? `HTTP ${result.status}: ${result.bodyText}`
                : `HTTP ${result.status}`,
            },
            result.status,
          )
        }
        throw new Error(result.errorMessage || 'Không thể tải audio lên kho lưu trữ qua tiến trình chính.')
      }
      if (
          expectedSha256Base64 &&
          result.sha256Base64 &&
          result.sha256Base64 !== expectedSha256Base64
        ) {
          throw new Error('Audio upload integrity verification failed.')
        }
      return
    }

    const response = await fetch(authorization.uploadUrl, {
      method: 'PUT',
      headers,
      body: audio,
      signal,
    })
    if (!response.ok) {
      throw new ApiProblemError(
        { status: response.status, title: 'Không tải được audio lên kho lưu trữ.', detail: `HTTP ${response.status}` },
        response.status,
      )
    }
  }

  async sealAudio(ticketId: string, objectKey: string, sha256: string): Promise<AudioSealResponse> {
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}/audio`, {
      method: 'PUT',
      body: { objectKey, sha256 },
    })
    const record = unwrapRecord(payload, 'Phản hồi niêm phong audio không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi niêm phong thiếu mã vé.'),
      objectKey: requiredString(record, 'objectKey', 'Phản hồi niêm phong thiếu object key.'),
      sha256: requiredString(record, 'sha256', 'Phản hồi niêm phong thiếu SHA-256.'),
      contentLength: requiredNumber(record, 'contentLength', 'Phản hồi niêm phong thiếu dung lượng.'),
      verifiedAt: requiredString(record, 'verifiedAt', 'Phản hồi niêm phong thiếu thời điểm.'),
    }
  }

  async selectRecording(ticketId: string, body: {
    questionId: string; questionItemId: string | null; expectedRecordingCount: number
    takeNumber: number; finalize: boolean
  }) {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/recording-selection`,
      { method: 'POST', body },
    )
    const result = unwrapRecord(payload, 'Invalid recording choice')
    if (result.selectedTakeNumber !== body.takeNumber || result.recordingCount !== body.expectedRecordingCount
      || result.isFinalized !== body.finalize) throw new Error('Recording choice was not confirmed')
    return requiredString(result, 'submissionId', 'Missing submission id')
  }

  async submitQuestionAnswer(
    ticketId: string,
    questionId: string,
    request: SubmitQuestionAnswerRequest,
  ): Promise<SubmitQuestionAnswerResponse> {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/answers`,
      {
        method: 'PUT',
        body: request,
      },
    )
    const record = unwrapRecord(payload, 'Phản hồi lưu câu trả lời không hợp lệ.')
    if (typeof request.writtenAnswerText === 'string') {
      const text = request.writtenAnswerText.trimEnd()
      // A sync-only reply deliberately omits the essay. Never substitute the local
      // digest for a missing server receipt, or accept contradicting evidence.
      const hash = record.writingSha256
      if (record.status !== 'RECORDED' || (record.writtenAnswerText != null && record.writtenAnswerText !== text) ||
          (hash == null ? record.writtenAnswerText !== text :
            typeof hash !== 'string' || hash.toLowerCase() !== await sha256Hex(new Blob([text])))) {
        throw new Error('VERSION_CONFLICT')
      }
    }
    return {
      submissionId: requiredString(record, 'submissionId', 'Phản hồi thiếu submissionId.'),
      ticketId: requiredString(record, 'ticketId', 'Phản hồi thiếu mã vé.'),
      questionId: requiredAnyString(record, ['examQuestionId', 'questionId'], 'Phản hồi thiếu mã câu hỏi.'),
      followUpIndex: requiredNumber(record, 'followUpIndex', 'Phản hồi thiếu followUpIndex.'),
      questionItemId: nullableString(record, 'questionItemId'),
      audioObjectKey: nullableString(record, 'audioObjectKey'),
      audioHashSha256: nullableString(record, 'audioHashSha256'),
      status: requiredString(record, 'status', 'Phản hồi thiếu trạng thái.'),
      recordingCount: optionalNumber(record, 'recordingCount') ?? undefined,
      playbackUrl: nullableString(record, 'playbackUrl'),
      canRequestFollowUp: record.canRequestFollowUp === true,
    }
  }

  async requestNextFollowUp(
    ticketId: string,
    submissionId: string,
    signal?: AbortSignal,
    retryAttempt?: 1 | 2,
  ): Promise<OfficialExamNextFollowUpResponse> {
    const query = retryAttempt ? `?retryAttempt=${retryAttempt}` : ''
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submissions/${encodeURIComponent(submissionId)}/next-followup${query}`,
      { method: 'POST', signal },
    )
    const record = unwrapRecord(payload, 'Phản hồi câu hỏi phụ không hợp lệ.')
    return {
      outcome: parseFollowUpOutcome(record.outcome),
      retryAttempts: parseRetryAttempts(record.retryAttempts),
      roleplayPlaybackState: playbackState(record.roleplayPlaybackState),
      hasMoreFollowUp: record.hasMoreFollowUp === true,
      isProcessing: record.isProcessing === true,
      followUpIndex: typeof record.followUpIndex === 'number' ? record.followUpIndex : 0,
      maxFollowUpQuestions: typeof record.maxFollowUpQuestions === 'number' ? record.maxFollowUpQuestions : 0,
      parentSubmissionId: requiredString(record, 'parentSubmissionId', 'Phản hồi thiếu parentSubmissionId.'),
      questionId: requiredString(record, 'questionId', 'Phản hồi thiếu questionId.'),
      followUpPrompt: nullableString(record, 'followUpPrompt'),
    }
  }

  async roleplayAudio(ticketId: string, submissionId: string, signal?: AbortSignal) {
    const payload = await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submissions/${encodeURIComponent(submissionId)}/roleplay-audio`,
      { method: 'POST', signal },
    )
    const record = unwrapRecord(payload, 'Phản hồi âm thanh không hợp lệ.')
    const state = playbackState(record.playbackState)
    if (!state) throw new Error('Trạng thái phát không hợp lệ.')
    return {
      audioBase64: requiredString(record, 'audioBase64', 'Thiếu âm thanh.'),
      contentType: requiredString(record, 'contentType', 'Thiếu định dạng âm thanh.'),
      playbackState: state,
    }
  }

  async roleplayPlayback(ticketId: string, submissionId: string, state: 'PLAYING' | 'COMPLETED', signal?: AbortSignal): Promise<void> {
    const timeout = AbortSignal.timeout(5000)
    await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submissions/${encodeURIComponent(submissionId)}/roleplay-playback`,
      { method: 'POST', body: { playbackState: state }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout },
    )
  }

  async finishRoleplay(ticketId: string, questionId: string): Promise<void> {
    await this.request<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/finish-roleplay`,
      { method: 'POST', signal: AbortSignal.timeout(5000) },
    )
  }

  async submitExam(
    ticketId: string,
    answers: ExamAnswer[] = [],
    finalizePerTurn: boolean = answers.length === 0,
  ): Promise<SubmitResponse> {
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`, {
      method: 'PUT',
      body: {
        answers,
        finalizePerTurn,
      },
    })
    const record = unwrapRecord(payload, 'Phản hồi nộp bài không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi nộp bài thiếu mã vé.'),
      status: requiredString(record, 'status', 'Phản hồi nộp bài thiếu trạng thái.'),
      submittedAt: requiredString(record, 'submittedAt', 'Phản hồi nộp bài thiếu thời điểm.'),
      submissionCount: requiredNumber(record, 'submissionCount', 'Phản hồi nộp bài thiếu số lượng.'),
      isKioskLocked: record.isKioskLocked === true,
    }
  }

  async getSubmissionStatus(ticketId: string): Promise<SubmissionStatus> {
    const payload = await this.request<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`)
    const record = unwrapRecord(payload, 'Trạng thái nộp bài không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Thiếu mã vé.'),
      status: requiredString(record, 'status', 'Thiếu trạng thái.'),
      submittedAt: nullableString(record, 'submittedAt'),
      totalSubmissions: requiredNumber(record, 'totalSubmissions', 'Thiếu tổng submission.'),
      pendingSubmissions: requiredNumber(record, 'pendingSubmissions', 'Thiếu submission đang chờ.'),
      gradedSubmissions: requiredNumber(record, 'gradedSubmissions', 'Thiếu submission đã chấm.'),
      failedSubmissions: requiredNumber(record, 'failedSubmissions', 'Thiếu submission lỗi.'),
      examConfigVersion: nullableString(record, 'examConfigVersion'),
      storageNamespace: ticketScope(record.storageNamespace, ticketId) || null,
      requiredAnswers: record.requiredAnswers,
    }
  }

  private responseError(path: string, epoch: number, response: Response, payload: unknown) {
    const problem = parseProblem(payload, response.status, response.statusText)
    const ticket = /^\/official-exams\/tickets\/([^/?]+)/.exec(path)
    if (ticket && epoch === this.sessionEpoch && response.status === 409 &&
        [problem.errorCode, problem.title, problem.detail, problem.type].some(value =>
          typeof value === 'string' && /\bSESSION_RESUME_REQUIRED\b/.test(value))) {
      this.onResumeRequired?.(decodeURIComponent(ticket[1]))
    }
    return new ApiProblemError(problem, response.status)
  }

  private async request<T>(path: string, options: RequestOptions = {}, retried = false): Promise<T> {
    const requestHeaders: Record<string, string> = { Accept: 'application/json', ...options.headers }
    const sentSessionEpoch = this.sessionEpoch
    const sentAccessToken = this.accessToken
    if (sentAccessToken && !options.skipAuth) requestHeaders.Authorization = `Bearer ${sentAccessToken}`
    const isKioskAuthPath = path.startsWith('/auth/kiosk/')
    const isOfficialExamPath = path.startsWith('/official-exams/')
    if (isKioskAuthPath || isOfficialExamPath) {
      if (this.deviceId) requestHeaders['X-Device-Id'] = this.deviceId
      if (this.kioskVersion) requestHeaders['X-Kiosk-Version'] = this.kioskVersion
    }
    if (!options.skipAuth && isOfficialExamPath && this.kioskSessionToken) {
      requestHeaders['X-Kiosk-Session-Token'] = this.kioskSessionToken
    }

    let body: BodyInit | undefined
    if (options.body instanceof FormData || options.body instanceof Blob || typeof options.body === 'string') {
      body = options.body
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body)
      requestHeaders['Content-Type'] = 'application/json'
    }

    const response = await this.fetchApi(path, {
      method: options.method ?? 'GET',
      headers: requestHeaders,
      body,
      signal: options.signal,
    })

    const normalizedPath = path.split('?')[0]
    const isRefreshExcludedPath =
      normalizedPath === '/auth/kiosk/password-login' || normalizedPath === '/auth/kiosk/refresh-token'

    if (response.status === 401 && !retried && !options.skipRefresh && !isRefreshExcludedPath) {
      if (this.sessionRevoked || this.sessionEpoch !== sentSessionEpoch) {
        const revokedPayload = await readResponsePayload(response)
        throw new ApiProblemError(parseProblem(revokedPayload, response.status, response.statusText), response.status)
      }
      if (this.accessToken && this.accessToken !== sentAccessToken && !options.skipAuth) {
        return this.request<T>(path, options, true)
      }
      const refreshed = await this.refresh()
      if (refreshed) return this.request<T>(path, options, true)
    }

    const payload = await readResponsePayload(response)
    if (!response.ok) {
      throw this.responseError(path, sentSessionEpoch, response, payload)
    }

    return payload as T
  }

  private async requestBinary(path: string, options: RequestOptions = {}, retried = false): Promise<Blob> {
    if (options.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    const requestHeaders: Record<string, string> = { ...options.headers }
    const sentSessionEpoch = this.sessionEpoch
    const sentAccessToken = this.accessToken
    if (sentAccessToken && !options.skipAuth) requestHeaders.Authorization = `Bearer ${sentAccessToken}`
    if (this.deviceId) requestHeaders['X-Device-Id'] = this.deviceId
    if (this.kioskVersion) requestHeaders['X-Kiosk-Version'] = this.kioskVersion
    if (!options.skipAuth && this.kioskSessionToken) {
      requestHeaders['X-Kiosk-Session-Token'] = this.kioskSessionToken
    }

    let body: BodyInit | undefined
    if (options.body instanceof FormData || options.body instanceof Blob || typeof options.body === 'string') {
      body = options.body
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body)
      requestHeaders['Content-Type'] = 'application/json'
    }

    const response = await this.fetchApi(path, {
      method: options.method ?? 'GET',
      headers: requestHeaders,
      body,
      signal: options.signal,
    })

    if (response.status === 401 && !retried && !options.skipRefresh) {
      if (this.sessionRevoked || this.sessionEpoch !== sentSessionEpoch) {
        const revokedPayload = await readResponsePayload(response)
        throw new ApiProblemError(parseProblem(revokedPayload, response.status, response.statusText), response.status)
      }
      if (this.accessToken && this.accessToken !== sentAccessToken && !options.skipAuth) {
        return this.requestBinary(path, options, true)
      }
      const refreshed = await this.refresh()
      if (refreshed) return this.requestBinary(path, options, true)
    }

    if (!response.ok) {
      const payload = await readResponsePayload(response)
      throw this.responseError(path, sentSessionEpoch, response, payload)
    }

    const rawContentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const isAudioBinaryContentType =
      rawContentType.startsWith('audio/') || rawContentType === 'application/octet-stream'
    if (!isAudioBinaryContentType) {
      throw new Error(
        `Máy chủ trả về định dạng âm thanh không hợp lệ (${rawContentType || 'không xác định'}).`,
      )
    }

    const blob = await response.blob()
    if (blob.size === 0) {
      throw new Error('Máy chủ không trả về dữ liệu âm thanh hợp lệ.')
    }
    return blob
  }
}

function buildSessionRevokedEvent(error: unknown): SessionRevokedEvent {
  if (error instanceof ApiProblemError) {
    let reason: SessionRevocationReason = 'SESSION_REVOKED'
    let fallbackMessage = 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi (401). Vui lòng đăng nhập lại.'
    if (error.status === 403) {
      reason = 'ACCOUNT_LOCKED'
      fallbackMessage = 'Tài khoản bị khóa hoặc không có quyền sử dụng Kiosk (403).'
    } else if (error.status === 409) {
      reason = 'REFRESH_CONFLICT'
      fallbackMessage = 'Phiên đăng nhập gặp xung đột làm mới token (409). Vui lòng đăng nhập lại.'
    }
    return {
      status: error.status,
      reason,
      errorCode: error.problem.errorCode,
      message: error.problem.detail ?? fallbackMessage,
      error,
    }
  }

  return {
    status: 401,
    reason: 'SESSION_REVOKED',
    message: error instanceof Error ? error.message : 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi.',
    error,
  }
}

async function readResponsePayload(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined
  const contentType = response.headers.get('content-type') ?? ''
  const text = await response.text()
  if (!text) return undefined
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return { detail: text }
    }
  }
  return { detail: text }
}

function unwrapRecord(payload: unknown, message: string): JsonRecord {
  const unwrapped = unwrap<unknown>(payload)
  if (!isRecord(unwrapped)) throw new Error(message)
  return unwrapped
}

function requiredString(record: JsonRecord, key: string, message: string): string {
  const value = record[key]
  if (typeof value !== 'string' || !value.trim()) throw new Error(message)
  return value
}

function requiredStringAllowEmpty(record: JsonRecord, key: string, message: string): string {
  const value = record[key]
  if (typeof value !== 'string') throw new Error(message)
  return value
}

function requiredAnyString(record: JsonRecord, keys: string[], message: string): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  throw new Error(message)
}

function nullableString(record: JsonRecord, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value : null
}

function requiredNumber(record: JsonRecord, key: string, message: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(message)
  return value
}

function optionalNumber(record: JsonRecord, key: string): number | undefined {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function normalizeSectionState(payload: unknown): KioskSectionState {
  const record = unwrapRecord(payload, 'Trạng thái Phần thi không hợp lệ.')
  const status = requiredString(record, 'status', 'Trạng thái Phần thi thiếu status.')
  if (!['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT'].includes(status)) {
    throw new Error('Trạng thái Phần thi không được hỗ trợ.')
  }
  const completionReason = nullableString(record, 'completionReason')
  return {
    sectionStateId: requiredString(record, 'sectionStateId', 'Trạng thái Phần thi thiếu mã.'),
    sectionId: requiredString(record, 'sectionId', 'Trạng thái Phần thi thiếu sectionId.'),
    sectionOrderIndex: requiredNumber(record, 'sectionOrderIndex', 'Trạng thái Phần thi thiếu thứ tự.'),
    status: status as KioskSectionState['status'],
    allocatedSeconds: optionalNumber(record, 'allocatedSeconds') ?? 0,
    carryOverSeconds: optionalNumber(record, 'carryOverSeconds') ?? 0,
    startedAt: nullableString(record, 'startedAt'),
    deadlineUtc: nullableString(record, 'deadlineUtc'),
    completedAt: nullableString(record, 'completedAt'),
    completionReason: completionReason as KioskSectionState['completionReason'],
    unusedSecondsCarriedOut: optionalNumber(record, 'unusedSecondsCarriedOut') ?? 0,
    remainingSeconds: optionalNumber(record, 'remainingSeconds') ?? 0,
  }
}

function normalizeSectionStates(payload: unknown): KioskSectionState[] {
  return Array.isArray(payload) ? payload.map(normalizeSectionState) : []
}

function normalizeSlotState(payload: unknown): KioskSlotState {
  const record = unwrapRecord(payload, 'Trạng thái Slot thi không hợp lệ.')
  const status = requiredString(record, 'status', 'Trạng thái Slot thi thiếu status.')
  if (!['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT'].includes(status)) throw new Error('Trạng thái Slot thi không được hỗ trợ.')
  return {
    slotStateId: requiredString(record, 'slotStateId', 'Trạng thái Slot thi thiếu mã.'),
    sectionStateId: requiredString(record, 'sectionStateId', 'Trạng thái Slot thi thiếu sectionStateId.'),
    slotId: requiredString(record, 'slotId', 'Trạng thái Slot thi thiếu slotId.'),
    sectionId: requiredString(record, 'sectionId', 'Trạng thái Slot thi thiếu sectionId.'),
    slotOrderInSection: requiredNumber(record, 'slotOrderInSection', 'Trạng thái Slot thi thiếu thứ tự.'),
    status: status as KioskSlotState['status'],
    allocatedSeconds: optionalNumber(record, 'allocatedSeconds') ?? null,
    carryOverSeconds: optionalNumber(record, 'carryOverSeconds') ?? 0,
    startedAt: nullableString(record, 'startedAt'), deadlineUtc: nullableString(record, 'deadlineUtc'),
    completedAt: nullableString(record, 'completedAt'),
    completionReason: nullableString(record, 'completionReason') as KioskSlotState['completionReason'],
    unusedSecondsCarriedOut: optionalNumber(record, 'unusedSecondsCarriedOut') ?? 0,
    remainingSeconds: optionalNumber(record, 'remainingSeconds') ?? 0,
    audioPlayCount: optionalNumber(record, 'audioPlayCount') ?? 0,
    maxAudioPlays: optionalNumber(record, 'maxAudioPlays') ?? null,
    remainingAudioPlays: optionalNumber(record, 'remainingAudioPlays') ?? null,
    lastAudioPlayedAt: nullableString(record, 'lastAudioPlayedAt'),
  }
}

function normalizeSlotStates(payload: unknown): KioskSlotState[] {
  return Array.isArray(payload) ? payload.map(normalizeSlotState) : []
}

function normalizeMediaPreCacheItem(payload: unknown): KioskMediaPreCacheItem {
  const record = unwrapRecord(payload, 'Media tải trước không hợp lệ.')
  const mediaKind = requiredString(record, 'mediaKind', 'Media tải trước thiếu loại.')
  if (mediaKind !== 'STIMULUS_AUDIO' && mediaKind !== 'ITEM_TTS_AUDIO') throw new Error('Loại media tải trước không được hỗ trợ.')
  return {
    questionId: requiredString(record, 'questionId', 'Media tải trước thiếu questionId.'),
    questionItemId: nullableString(record, 'questionItemId'), mediaKind,
    objectKey: requiredString(record, 'objectKey', 'Media tải trước thiếu objectKey.'),
    downloadUrl: requiredString(record, 'downloadUrl', 'Media tải trước thiếu downloadUrl.'),
    expiresAt: requiredString(record, 'expiresAt', 'Media tải trước thiếu expiresAt.'),
  }
}

function normalizeMediaPreCache(payload: unknown): KioskMediaPreCacheItem[] {
  return Array.isArray(payload) ? payload.map(normalizeMediaPreCacheItem) : []
}

function normalizeExamSections(payload: unknown): KioskExamSection[] {
  if (!Array.isArray(payload)) return []
  return payload.map((item) => {
    const record = unwrapRecord(item, 'Cấu trúc Phần thi không hợp lệ.')
    return {
      sectionId: requiredString(record, 'sectionId', 'Phần thi thiếu sectionId.'),
      orderIndex: requiredNumber(record, 'orderIndex', 'Phần thi thiếu thứ tự.'),
      title: requiredString(record, 'title', 'Phần thi thiếu tiêu đề.'),
      description: nullableString(record, 'description'),
      durationMinutes: requiredNumber(record, 'durationMinutes', 'Phần thi thiếu thời lượng.'),
      hasStrictSlotTimers: record.hasStrictSlotTimers === true,
      allowSlotCarryOver: record.allowSlotCarryOver === true,
      questionIds: Array.isArray(record.questionIds)
        ? record.questionIds.filter((value): value is string => typeof value === 'string')
        : [],
      slotIds: Array.isArray(record.slotIds) ? record.slotIds.filter((value): value is string => typeof value === 'string') : [],
    }
  })
}

function normalizeAudioUploadAuthorization(payload: unknown): AudioUploadAuthorization {
  const record = unwrapRecord(payload, 'Quyền tải audio không hợp lệ.')
  const requiredHeaders = isRecord(record.requiredHeaders) ? record.requiredHeaders : {}
  const normalizedHeaders: Record<string, string> = {}
  for (const [key, value] of Object.entries(requiredHeaders)) {
    if (typeof value === 'string') normalizedHeaders[key] = value
  }
  return {
    objectKey: requiredString(record, 'objectKey', 'Quyền tải audio thiếu object key.'),
    fileName: requiredString(record, 'fileName', 'Quyền tải audio thiếu tên file.'),
    uploadUrl: requiredString(record, 'uploadUrl', 'Quyền tải audio thiếu URL.'),
    expiresAt: requiredString(record, 'expiresAt', 'Quyền tải audio thiếu hạn URL.'),
    requiredHeaders: normalizedHeaders,
    recordingLeaseToken: nullableString(record, 'recordingLeaseToken'),
    recordingLeaseExpiresAtUtc: nullableString(record, 'recordingLeaseExpiresAtUtc'),
  }
}

function parseRetryAttempts(value: unknown) {
  return value === 0 || value === 1 || value === 2 ? value : undefined
}

function playbackState(value: unknown): WorkstationFollowUpItem['roleplayPlaybackState'] {
  return value === 'NOT_PLAYED' || value === 'PLAYING' || value === 'COMPLETED' ? value : undefined
}

function roleplayMode(value: unknown): RoleplayResponseMode | undefined {
  return value === 'AUDIO_ONLY' || value === 'AUDIO_AND_TEXT' || value === 'TEXT_ONLY' ? value : undefined
}

function normalizeFollowUps(rawFollowUps: unknown): WorkstationFollowUpItem[] {
  if (!Array.isArray(rawFollowUps)) return []
  return rawFollowUps
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) => ({
      submissionId: requiredString(item, 'submissionId', 'Follow-up thiếu submissionId.'),
      parentSubmissionId: nullableString(item, 'parentSubmissionId'),
      turnSubmittedAtUtc: nullableString(item, 'turnSubmittedAtUtc'),
      roleplayFinished: item.roleplayFinished === true,
      questionId: requiredAnyString(item, ['examQuestionId', 'questionId'], 'Follow-up thiếu examQuestionId.'),
      followUpIndex: typeof item.followUpIndex === 'number' ? item.followUpIndex : 0,
      roleplayResponseMode: roleplayMode(item.roleplayResponseMode),
      roleplayPlaybackState: playbackState(item.roleplayPlaybackState),
      followUpGenerationStatus: nullableString(item, 'followUpGenerationStatus'),
      retryAttempts: parseRetryAttempts(item.retryAttempts),
      followUpPrompt: item.roleplayResponseMode === 'AUDIO_ONLY' ? null : nullableString(item, 'followUpPrompt'),
      generatedFollowUpPrompt: item.roleplayResponseMode === 'AUDIO_ONLY' ? null : nullableString(item, 'generatedFollowUpPrompt'),
      transcriptWhisper: nullableString(item, 'transcriptWhisper'),
      audioObjectKey: nullableString(item, 'audioObjectKey'),
      audioHashSha256: nullableString(item, 'audioHashSha256'),
      questionItemId: nullableString(item, 'questionItemId'),
    }))
}

function normalizeQuestionItems(payload: unknown, audioOnly: boolean): KioskQuestionItem[] {
  if (!Array.isArray(payload)) return []
  return payload.map((item) => {
    const record = unwrapRecord(item, 'Câu hỏi con không hợp lệ.')
    return {
      id: requiredString(record, 'id', 'Câu hỏi con thiếu id.'),
      orderIndex: requiredNumber(record, 'orderIndex', 'Câu hỏi con thiếu thứ tự.'),
      promptText: audioOnly
        ? ''
        : requiredStringAllowEmpty(record, 'promptText', 'Câu hỏi con thiếu nội dung.'),
      internalWeight: requiredNumber(record, 'internalWeight', 'Câu hỏi con thiếu trọng số.'),
      promptTtsAudioKey: nullableString(record, 'promptTtsAudioKey'),
      promptTtsPresignedUrl: nullableString(record, 'promptTtsPresignedUrl'),
      promptTtsPresignedExpiresAt: nullableString(record, 'promptTtsPresignedExpiresAt'),
      savedWritingDraft: normalizeWritingDraftState(record.savedWritingDraft),
    }
  })
}

function normalizeWritingDraftState(payload: unknown): KioskWritingDraftState | null {
  if (payload == null) return null
  const record = unwrapRecord(payload, 'Nháp bài viết không hợp lệ.')
  const rawSubmitted = typeof record.isSubmitted === 'boolean' ? record.isSubmitted : null
  const rawFinalized = typeof record.isFinalized === 'boolean' ? record.isFinalized : null
  return {
    submissionId: requiredString(record, 'submissionId', 'Nháp bài viết thiếu submissionId.'),
    questionId: requiredString(record, 'questionId', 'Nháp bài viết thiếu questionId.'),
    questionItemId: nullableString(record, 'questionItemId'),
    writtenAnswerText: typeof record.writtenAnswerText === 'string' ? record.writtenAnswerText : '',
    draftVersion: requiredNumber(record, 'draftVersion', 'Nháp bài viết thiếu draftVersion.'),
    savedAt: requiredString(record, 'savedAt', 'Nháp bài viết thiếu savedAt.'),
    isSubmitted: Boolean(rawSubmitted ?? rawFinalized ?? false),
    isFinalized: Boolean(rawFinalized ?? rawSubmitted ?? false),
  }
}

function normalizeAntiCheatLogResponse(
  payload: unknown,
  fallbackRequest: AntiCheatLogRequest,
): ExamAntiCheatLogResponse {
  if (!isRecord(payload)) {
    return {
      id: '',
      clientEventId: fallbackRequest.clientEventId,
      ticketId: fallbackRequest.ticketId,
      shiftId: fallbackRequest.shiftId,
      studentId: fallbackRequest.studentId,
      studentCode: '',
      studentName: '',
      eventType: fallbackRequest.eventType,
      severity: fallbackRequest.severity,
      details: fallbackRequest.details ?? null,
      violationCount: 0,
      isLocked: false,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 4,
      occurredAt: new Date().toISOString(),
    }
  }
  const violationCount = typeof payload.violationCount === 'number' ? payload.violationCount : 0
  const maxViolations = typeof payload.maxViolations === 'number' ? payload.maxViolations : 3
  const lockThreshold = typeof payload.lockThreshold === 'number' ? payload.lockThreshold : 4
  const remainingStrikes =
    typeof payload.remainingStrikes === 'number'
      ? payload.remainingStrikes
      : Math.max(0, lockThreshold - violationCount)
  return {
    id: readString(payload, 'id', 'Id') ?? '',
    clientEventId: readString(payload, 'clientEventId', 'ClientEventId') ?? fallbackRequest.clientEventId,
    ticketId: readString(payload, 'ticketId', 'TicketId') ?? fallbackRequest.ticketId,
    shiftId: readString(payload, 'shiftId', 'ShiftId') ?? fallbackRequest.shiftId,
    studentId: readString(payload, 'studentId', 'StudentId') ?? fallbackRequest.studentId,
    studentCode: readString(payload, 'studentCode', 'StudentCode') ?? '',
    studentName: readString(payload, 'studentName', 'StudentName') ?? '',
    eventType: readString(payload, 'eventType', 'EventType') ?? fallbackRequest.eventType,
    severity: readString(payload, 'severity', 'Severity') ?? fallbackRequest.severity,
    details: nullableString(payload, 'details'),
    violationCount,
    isLocked: payload.isLocked === true,
    maxViolations,
    lockThreshold,
    remainingStrikes,
    occurredAt: readString(payload, 'occurredAt', 'OccurredAt') ?? new Date().toISOString(),
  }
}

function normalizeSubmittedQuestionItemIds(payload: unknown): string[] {
  if (!Array.isArray(payload)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of payload) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

function normalizeCheckInPhotoPolicy(value: unknown): 'REQUIRED_WITH_PROCTOR_FALLBACK' | 'REQUIRED_PHOTO_ONLY' | 'DISABLED' {
  return value === 'REQUIRED_WITH_PROCTOR_FALLBACK' || value === 'REQUIRED_PHOTO_ONLY'
    ? value
    : 'DISABLED'
}

function normalizeDirectVerificationStatus(value: unknown): 'NONE' | 'PENDING' | 'CONFIRMED' {
  return value === 'PENDING' || value === 'CONFIRMED' ? value : 'NONE'
}

function recoveryClock(record: JsonRecord) {
  return {
    checkedInAt: nullableString(record, 'checkedInAt'),
    recoveryMode: nullableString(record, 'recoveryMode'),
    frozenRemainingSeconds: optionalNumber(record, 'frozenRemainingSeconds') ?? null,
    frozenRemainingSlotSeconds: optionalNumber(record, 'frozenRemainingSlotSeconds') ?? null,
    shiftEndTimeUtc: nullableString(record, 'shiftEndTimeUtc'),
  }
}

function normalizeTicket(payload: unknown): StudentWorkstationTicket {
  const record = unwrapRecord(payload, 'Vé thi tại máy trạm không hợp lệ.')
  let storageNamespace: string | null
  try {
    storageNamespace = record.storageNamespace != null
      ? ticketScope(record.storageNamespace, requiredString(record, 'id', 'Thiếu mã vé.'), requiredString(record, 'shiftId', 'Thiếu mã ca.'))
      : normalizeAttemptScope(record.recoveryNamespace) || null
  }
  catch { throw new VersionUnavailable() }
  const examStartedAt = nullableString(record, 'examStartedAt')
  const resumeState = nullableString(record, 'resumeState')
  const questionsValue = record.questions
  const questions = Array.isArray(questionsValue)
    ? questionsValue.map((value) => {
        const question = unwrapRecord(value, 'Câu hỏi thi thật không hợp lệ.')
        const questionTypeCode = nullableString(question, 'questionTypeCode')
        const archetypeCode = nullableString(question, 'archetypeCode')
        const audioOnly = questionTypeCode === 'AUDIO_QA' || archetypeCode === 'AUDIO_PROMPT_ORAL'
        const wordReading = questionTypeCode === 'READ_ALOUD_CLOZE' || archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
        return {
          questionTypeCode,
          questionId: requiredString(question, 'questionId', 'Câu hỏi thiếu mã.'),
          orderIndex: requiredNumber(question, 'orderIndex', 'Câu hỏi thiếu thứ tự.'),
          title: audioOnly ? 'Nghe và trả lời' : requiredString(question, 'title', 'Câu hỏi thiếu tiêu đề.'),
          maxReRecordings: optionalNumber(question, 'maxReRecordings') ?? 0,
          allowRecordingPlayback: question.allowRecordingPlayback !== false,
          recordingStates: examStartedAt && Array.isArray(question.recordingStates)
            ? question.recordingStates.map(value => {
                const state = unwrapRecord(value, 'Invalid recording state')
                return {
                  questionItemId: nullableString(state, 'questionItemId'),
                  recordingCount: requiredNumber(state, 'recordingCount', 'Invalid recording count'),
                  selectedTakeNumber: optionalNumber(state, 'selectedTakeNumber') ?? undefined,
                  isFinalized: state.isFinalized === true,
                  takes: Array.isArray(state.takes) ? state.takes.map(raw => {
                    const take = unwrapRecord(raw, 'Invalid recording')
                    return {
                      takeNumber: requiredNumber(take, 'takeNumber', 'Invalid take number'),
                      playbackUrl: nullableString(take, 'playbackUrl'),
                    }
                  }) : [],
                  playbackUrl: nullableString(state, 'playbackUrl'),
                }
              }) : [],
          content: audioOnly || (wordReading && Array.isArray(question.items) && question.items.length &&
            !(typeof question.content === 'string' && /\[\d+:[A-Za-z'-]*_+\]/.test(question.content))) ? '' : ((examStartedAt && resumeState !== 'SYNC_ONLY' && resumeState !== 'SEALED_SYNC') ? requiredString : requiredStringAllowEmpty)(
            question, 'content', 'Câu hỏi thiếu nội dung.',
          ),
          bloomLevel: requiredString(question, 'bloomLevel', 'Câu hỏi thiếu Bloom.'),
          difficulty: requiredString(question, 'difficulty', 'Câu hỏi thiếu độ khó.'),
          imageUrl: audioOnly ? null : nullableString(question, 'imageUrl'),
          imageDescription: audioOnly ? null : nullableString(question, 'imageDescription'),
          structureSlotId: nullableString(question, 'structureSlotId'),
          sectionId: nullableString(question, 'sectionId'),
          sectionOrderIndex: optionalNumber(question, 'sectionOrderIndex'),
          slotOrderInSection: optionalNumber(question, 'slotOrderInSection'),
          questionTypeName: nullableString(question, 'questionTypeName'),
          maxPoints: optionalNumber(question, 'maxPoints'),
          inputMode: nullableString(question, 'inputMode'),
          transcriptBufferSeconds: optionalNumber(question, 'transcriptBufferSeconds') ?? null,
          hasFollowUp: typeof question.hasFollowUp === 'boolean' ? question.hasFollowUp : undefined,
          roleplayResponseMode: roleplayMode(question.roleplayResponseMode),
          roleplayFinished: question.roleplayFinished === true,
          maxFollowUpQuestions: optionalNumber(question, 'maxFollowUpQuestions'),
          archetypeCode: (archetypeCode ?? undefined) as WorkstationExamQuestion['archetypeCode'],
          gradingMode: (nullableString(question, 'gradingMode') ?? undefined) as WorkstationExamQuestion['gradingMode'],
          durationSeconds: optionalNumber(question, 'durationSeconds') ?? null,
          prepSeconds: optionalNumber(question, 'prepSeconds') ?? null,
          minSubItems: optionalNumber(question, 'minSubItems'), maxSubItems: optionalNumber(question, 'maxSubItems'),
          contextSourceSlotId: nullableString(question, 'contextSourceSlotId'),
          maxAudioPlays: optionalNumber(question, 'maxAudioPlays') ?? null,
          allowNotepad: question.allowNotepad === true,
          keepStimulusVisible: typeof question.keepStimulusVisible === 'boolean' ? question.keepStimulusVisible : true,
          audioObjectKey: nullableString(question, 'audioObjectKey'), audioPresignedUrl: nullableString(question, 'audioPresignedUrl'),
          audioPresignedExpiresAt: nullableString(question, 'audioPresignedExpiresAt'),
          authoringConfigJson: audioOnly ? null : nullableString(question, 'authoringConfigJson'),
          items: normalizeQuestionItems(question.items, audioOnly), savedWritingDraft: normalizeWritingDraftState(question.savedWritingDraft),
          englishStt: question.englishStt === true,
        }
      })
    : []

  return {
    requiredKioskVersion: nullableString(record, 'requiredKioskVersion') ?? undefined,
    examConfigVersion: nullableString(record, 'examConfigVersion') ?? undefined,
    storageNamespace,
    id: requiredString(record, 'id', 'Vé thi thiếu mã.'),
    shiftId: requiredString(record, 'shiftId', 'Vé thi thiếu ca.'),
    shiftName: requiredString(record, 'shiftName', 'Vé thi thiếu tên ca.'),
    roomLab: requiredString(record, 'roomLab', 'Vé thi thiếu phòng.'),
    startTime: requiredString(record, 'startTime', 'Vé thi thiếu giờ bắt đầu.'),
    endTime: requiredString(record, 'endTime', 'Vé thi thiếu giờ kết thúc.'),
    shiftStatus: requiredString(record, 'shiftStatus', 'Vé thi thiếu trạng thái ca.'),
    sessionTitle: requiredString(record, 'sessionTitle', 'Vé thi thiếu tên kỳ thi.'),
    examDistributionMode: record.examDistributionMode === 'SHARED_PER_SHIFT'
      || record.examDistributionMode === 'UNIQUE_PER_STUDENT'
      || record.examDistributionMode === 'LEGACY'
      ? record.examDistributionMode
      : null,
    courseCode: nullableString(record, 'courseCode'),
    courseName: nullableString(record, 'courseName'),
    hasCheckInPhoto: record.hasCheckInPhoto === true,
    checkInPhotoCapturedAtUtc: nullableString(record, 'checkInPhotoCapturedAtUtc'),
    requireCheckInPhoto: record.requireCheckInPhoto === true,
    checkInPhotoPolicy: normalizeCheckInPhotoPolicy(record.checkInPhotoPolicy),
    directCheckInVerificationStatus: normalizeDirectVerificationStatus(record.directCheckInVerificationStatus),
    directCheckInVerificationRequestedAtUtc: nullableString(record, 'directCheckInVerificationRequestedAtUtc'),
    directCheckInVerificationConfirmedAtUtc: nullableString(record, 'directCheckInVerificationConfirmedAtUtc'),
    studentId: requiredString(record, 'studentId', 'Vé thi thiếu mã sinh viên.'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Vé thi thiếu số ghế.'),
    status: requiredString(record, 'status', 'Vé thi thiếu trạng thái.'),
    examSetId: nullableString(record, 'examSetId'),
    examSetCode: nullableString(record, 'examSetCode'),
    examCode: nullableString(record, 'examCode'),
    examInputMode: nullableString(record, 'examInputMode'),
    transcriptBufferSeconds: optionalNumber(record, 'transcriptBufferSeconds') ?? 0,
    hasFollowUp: record.hasFollowUp === true,
    maxFollowUpQuestions: typeof record.maxFollowUpQuestions === 'number' ? record.maxFollowUpQuestions : 0,
    serverTimeUtc: requiredAnyString(
      record,
      ['serverNowUtc', 'serverTimeUtc', 'serverUtcNow'],
      'Vé thi thiếu thời gian máy chủ.',
    ),
    questions,
    isExamPublished: typeof record.isExamPublished === 'boolean' ? record.isExamPublished : undefined,
    isKioskLocked: record.isKioskLocked === true,
    isSuspended: record.isSuspended === true,
    deviceId: nullableString(record, 'deviceId'),
    deviceLockedAt: nullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: typeof record.deviceUnlockCount === 'number' ? record.deviceUnlockCount : 0,
    violationCount: typeof record.violationCount === 'number' ? record.violationCount : 0,
    maxViolations: typeof record.maxViolations === 'number' ? record.maxViolations : 3,
    lockThreshold: typeof record.lockThreshold === 'number' ? record.lockThreshold : 4,
    remainingStrikes:
      typeof record.remainingStrikes === 'number'
        ? record.remainingStrikes
        : Math.max(
            0,
            (typeof record.lockThreshold === 'number' ? record.lockThreshold : 4) -
              (typeof record.violationCount === 'number' ? record.violationCount : 0),
          ),
    examAttemptType: nullableString(record, 'examAttemptType'),
    followUps: normalizeFollowUps(record.followUps),
    sessionSetId: nullableString(record, 'sessionSetId'),
    ...recoveryClock(record),
    resumeState,
    compensatedSeconds: optionalNumber(record, 'compensatedSeconds') ?? 0,
    examStartedAt,
    examDeadlineUtc: nullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: optionalNumber(record, 'remainingExamSeconds') ?? null,
    activeSectionId: nullableString(record, 'activeSectionId'),
    sections: normalizeExamSections(record.sections),
    sectionStates: normalizeSectionStates(record.sectionStates),
    activeSlotId: nullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: nullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: optionalNumber(record, 'activeSlotRemainingSeconds') ?? null,
    slotStates: normalizeSlotStates(record.slotStates),
    mediaPreCache: normalizeMediaPreCache(record.mediaPreCache),
    submittedQuestionItemIds: normalizeSubmittedQuestionItemIds(record.submittedQuestionItemIds),
  }
}

function normalizeTicketResponse(payload: unknown): ExamTicketResponse {
  const record = unwrapRecord(payload, 'Phản hồi điểm danh không hợp lệ.')
  return {
    id: requiredString(record, 'id', 'Phản hồi điểm danh thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Phản hồi điểm danh thiếu ca.'),
    studentId: requiredString(record, 'studentId', 'Phản hồi điểm danh thiếu sinh viên.'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Phản hồi điểm danh thiếu số ghế.'),
    ipAddress: nullableString(record, 'ipAddress'),
    status: requiredString(record, 'status', 'Phản hồi điểm danh thiếu trạng thái.'),
    checkedInAt: requiredString(record, 'checkedInAt', 'Phản hồi điểm danh thiếu thời điểm.'),
    hasCheckInPhoto: record.hasCheckInPhoto === true,
    checkInPhotoCapturedAtUtc: nullableString(record, 'checkInPhotoCapturedAtUtc'),
    requireCheckInPhoto: record.requireCheckInPhoto === true,
    checkInPhotoPolicy: normalizeCheckInPhotoPolicy(record.checkInPhotoPolicy),
    directCheckInVerificationStatus: normalizeDirectVerificationStatus(record.directCheckInVerificationStatus),
    directCheckInVerificationRequestedAtUtc: nullableString(record, 'directCheckInVerificationRequestedAtUtc'),
    directCheckInVerificationConfirmedAtUtc: nullableString(record, 'directCheckInVerificationConfirmedAtUtc'),
    examSetId: nullableString(record, 'examSetId'),
    examSetCode: nullableString(record, 'examSetCode'),
    examCode: nullableString(record, 'examCode'),
    activeSessionToken: nullableString(record, 'activeSessionToken'),
    deviceId: nullableString(record, 'deviceId'),
    deviceLockedAt: nullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: typeof record.deviceUnlockCount === 'number' ? record.deviceUnlockCount : 0,
    sessionSetId: nullableString(record, 'sessionSetId'),
    examStartedAt: nullableString(record, 'examStartedAt'),
    examDeadlineUtc: nullableString(record, 'examDeadlineUtc'),
    activeSectionId: nullableString(record, 'activeSectionId'),
    sectionStates: normalizeSectionStates(record.sectionStates),
    activeSlotId: nullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: nullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: optionalNumber(record, 'activeSlotRemainingSeconds') ?? null,
    slotStates: normalizeSlotStates(record.slotStates),
    mediaPreCache: normalizeMediaPreCache(record.mediaPreCache),
    autoSubmittedOnTimeout: record.autoSubmittedOnTimeout === true,
  }
}

function normalizeCheckInPhotoResponse(payload: unknown): TicketCheckInPhotoResponse {
  const record = unwrapRecord(payload, 'Phản hồi ảnh điểm danh không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi ảnh thiếu mã vé.'),
    hasCheckInPhoto: record.hasCheckInPhoto === true,
    capturedAtUtc: requiredString(record, 'capturedAtUtc', 'Phản hồi ảnh thiếu thời điểm chụp.'),
    sha256: requiredString(record, 'sha256', 'Phản hồi ảnh thiếu mã kiểm tra.'),
    previewUrl: requiredString(record, 'previewUrl', 'Phản hồi ảnh thiếu đường dẫn xem trước.'),
    previewExpiresAtUtc: requiredString(record, 'previewExpiresAtUtc', 'Phản hồi ảnh thiếu hạn xem trước.'),
    contentType: requiredString(record, 'contentType', 'Phản hồi ảnh thiếu định dạng.'),
    sizeBytes: requiredNumber(record, 'sizeBytes', 'Phản hồi ảnh thiếu kích thước.'),
  }
}

function normalizeCheckInPhotoUrlResponse(payload: unknown): CheckInPhotoUrlResponse {
  const record = unwrapRecord(payload, 'Phản hồi xem ảnh điểm danh không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi xem ảnh thiếu mã vé.'),
    previewUrl: requiredString(record, 'previewUrl', 'Phản hồi xem ảnh thiếu đường dẫn.'),
    expiresAtUtc: requiredString(record, 'expiresAtUtc', 'Phản hồi xem ảnh thiếu hạn xem trước.'),
    capturedAtUtc: nullableString(record, 'capturedAtUtc'),
    sha256: nullableString(record, 'sha256'),
  }
}

function normalizeDirectCheckInVerificationResponse(payload: unknown): DirectCheckInVerificationResponse {
  const record = unwrapRecord(payload, 'Phản hồi đối chiếu trực tiếp không hợp lệ.')
  const status = normalizeDirectVerificationStatus(record.status)
  if (status === 'NONE') throw new Error('Phản hồi đối chiếu trực tiếp thiếu trạng thái.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi đối chiếu thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Phản hồi đối chiếu thiếu mã ca.'),
    status,
    reason: requiredString(record, 'reason', 'Phản hồi đối chiếu thiếu lý do.'),
    requestedAtUtc: requiredString(record, 'requestedAtUtc', 'Phản hồi đối chiếu thiếu thời điểm yêu cầu.'),
    confirmedByUserId: nullableString(record, 'confirmedByUserId'),
    confirmedAtUtc: nullableString(record, 'confirmedAtUtc'),
    note: nullableString(record, 'note'),
  }
}

function normalizeTicketState(payload: unknown): OfficialExamTicketStateResponse {
  const record = unwrapRecord(payload, 'Trạng thái khôi phục vé thi không hợp lệ.')
  const followUps = normalizeFollowUps(record.followUps)

  return {
    ticketId: requiredString(record, 'ticketId', 'Trạng thái vé thiếu ticketId.'),
    ...recoveryClock(record),
    resumeState: nullableString(record, 'resumeState'),
    shiftId: requiredString(record, 'shiftId', 'Trạng thái vé thiếu shiftId.'),
    status: requiredString(record, 'status', 'Trạng thái vé thiếu status.'),
    examCode: nullableString(record, 'examCode'),
    isExamPublished: record.isExamPublished === true,
    isKioskLocked: record.isKioskLocked === true,
    isSuspended: record.isSuspended === true,
    hasCheckInPhoto: record.hasCheckInPhoto === true,
    checkInPhotoCapturedAtUtc: nullableString(record, 'checkInPhotoCapturedAtUtc'),
    requireCheckInPhoto: record.requireCheckInPhoto === true,
    checkInPhotoPolicy: normalizeCheckInPhotoPolicy(record.checkInPhotoPolicy),
    directCheckInVerificationStatus: normalizeDirectVerificationStatus(record.directCheckInVerificationStatus),
    directCheckInVerificationRequestedAtUtc: nullableString(record, 'directCheckInVerificationRequestedAtUtc'),
    directCheckInVerificationConfirmedAtUtc: nullableString(record, 'directCheckInVerificationConfirmedAtUtc'),
    violationCount: typeof record.violationCount === 'number' ? record.violationCount : 0,
    maxAllowedWindowBlurs:
      typeof record.maxViolations === 'number'
        ? record.maxViolations
        : typeof record.maxAllowedWindowBlurs === 'number'
          ? record.maxAllowedWindowBlurs
          : 3,
    windowBlurLockThreshold:
      typeof record.lockThreshold === 'number'
        ? record.lockThreshold
        : typeof record.windowBlurLockThreshold === 'number'
          ? record.windowBlurLockThreshold
          : 4,
    remainingStrikes:
      typeof record.remainingStrikes === 'number'
        ? record.remainingStrikes
        : Math.max(
            0,
            (typeof record.lockThreshold === 'number'
              ? record.lockThreshold
              : typeof record.windowBlurLockThreshold === 'number'
                ? record.windowBlurLockThreshold
                : 4) - (typeof record.violationCount === 'number' ? record.violationCount : 0),
          ),
    serverUtcNow: requiredAnyString(
      record,
      ['serverNowUtc', 'serverUtcNow', 'serverTimeUtc'],
      'Trạng thái vé thiếu serverNowUtc.',
    ),
    deviceId: nullableString(record, 'deviceId'),
    deviceLockedAt: nullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: typeof record.deviceUnlockCount === 'number' ? record.deviceUnlockCount : 0,
    followUps,
    examDeadlineUtc: nullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: optionalNumber(record, 'remainingExamSeconds') ?? null,
    activeSectionId: nullableString(record, 'activeSectionId'),
    activeSectionDeadlineUtc: nullableString(record, 'activeSectionDeadlineUtc'),
    activeSectionRemainingSeconds: optionalNumber(record, 'activeSectionRemainingSeconds') ?? null,
    sectionStates: normalizeSectionStates(record.sectionStates),
    activeSlotId: nullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: nullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: optionalNumber(record, 'activeSlotRemainingSeconds') ?? null,
    slotStates: normalizeSlotStates(record.slotStates),
    mediaPreCache: normalizeMediaPreCache(record.mediaPreCache),
    submittedQuestionItemIds: normalizeSubmittedQuestionItemIds(record.submittedQuestionItemIds),
  }
}

function normalizeHeartbeatResponse(payload: unknown): KioskHeartbeatResponse {
  const record = unwrapRecord(payload, 'Phản hồi heartbeat không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Heartbeat thiếu ticketId.'),
    shiftId: requiredString(record, 'shiftId', 'Heartbeat thiếu shiftId.'),
    ticketStatus: requiredString(record, 'ticketStatus', 'Heartbeat thiếu ticketStatus.'),
    shiftStatus: requiredString(record, 'shiftStatus', 'Heartbeat thiếu shiftStatus.'),
    serverUtcNow: requiredString(record, 'serverUtcNow', 'Heartbeat thiếu serverUtcNow.'),
    remainingShiftSeconds: typeof record.remainingShiftSeconds === 'number' ? record.remainingShiftSeconds : 0,
    isLocked: record.isLocked === true || record.isSuspended === true,
    isSuspended: record.isSuspended === true,
    deviceUnlockRequired: record.deviceUnlockRequired === true,
    shouldTerminateExam: record.shouldTerminateExam === true || record.isSuspended === true,
    notice: nullableString(record, 'notice'),
    examDeadlineUtc: record.examDeadlineUtc === undefined ? undefined : nullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: optionalNumber(record, 'remainingExamSeconds') ?? null,
    activeSectionId: record.activeSectionId === undefined ? undefined : nullableString(record, 'activeSectionId'),
    activeSectionDeadlineUtc: nullableString(record, 'activeSectionDeadlineUtc'),
    activeSectionRemainingSeconds: optionalNumber(record, 'activeSectionRemainingSeconds') ?? null,
    sectionStates: normalizeSectionStates(record.sectionStates),
    activeSlotId: record.activeSlotId === undefined ? undefined : nullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: record.activeSlotDeadlineUtc === undefined ? undefined : nullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: record.activeSlotRemainingSeconds === undefined ? undefined : optionalNumber(record, 'activeSlotRemainingSeconds') ?? null,
    slotStates: normalizeSlotStates(record.slotStates),
    allowMultipleDisplays: record.allowMultipleDisplays === true,
    enableFocusMonitoring: record.enableFocusMonitoring !== false,
  }
}

function normalizeCompleteTicketSectionResponse(payload: unknown): CompleteTicketSectionResponse {
  const record = unwrapRecord(payload, 'Phản hồi hoàn thành Phần thi không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi hoàn thành Phần thiếu ticketId.'),
    completedSection: normalizeSectionState(record.completedSection),
    nextSection: record.nextSection == null ? null : normalizeSectionState(record.nextSection),
    unusedSecondsCarriedOver: optionalNumber(record, 'unusedSecondsCarriedOver') ?? 0,
    activeSectionId: nullableString(record, 'activeSectionId'),
    activeSlotId: nullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: nullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: optionalNumber(record, 'activeSlotRemainingSeconds') ?? null,
    allSectionsFinished: record.allSectionsFinished === true,
    serverUtcNow: requiredAnyString(
      record,
      ['serverUtcNow', 'serverNowUtc', 'serverTimeUtc'],
      'Phản hồi hoàn thành Phần thiếu thời gian máy chủ.',
    ),
    sectionStates: normalizeSectionStates(record.sectionStates),
    slotStates: normalizeSlotStates(record.slotStates),
  }
}

function normalizeCompleteTicketSlotResponse(payload: unknown): CompleteTicketSlotResponse {
  const record = unwrapRecord(payload, 'Phản hồi hoàn thành Slot thi không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi hoàn thành Slot thiếu ticketId.'),
    completedSlot: normalizeSlotState(record.completedSlot),
    nextSlot: record.nextSlot == null ? null : normalizeSlotState(record.nextSlot),
    unusedSecondsCarriedOver: optionalNumber(record, 'unusedSecondsCarriedOver') ?? 0,
    activeSlotId: nullableString(record, 'activeSlotId'), activeSectionId: nullableString(record, 'activeSectionId'),
    allSlotsInSectionFinished: record.allSlotsInSectionFinished === true,
    serverUtcNow: requiredAnyString(record, ['serverUtcNow', 'serverNowUtc', 'serverTimeUtc'], 'Phản hồi hoàn thành Slot thiếu thời gian máy chủ.'),
    sectionStates: normalizeSectionStates(record.sectionStates), slotStates: normalizeSlotStates(record.slotStates),
  }
}

function normalizeConsumeSlotAudioPlayResponse(payload: unknown): ConsumeSlotAudioPlayResponse {
  const record = unwrapRecord(payload, 'Phản hồi lượt nghe audio không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi lượt nghe thiếu ticketId.'),
    slotId: requiredString(record, 'slotId', 'Phản hồi lượt nghe thiếu slotId.'),
    audioPlayCount: requiredNumber(record, 'audioPlayCount', 'Phản hồi lượt nghe thiếu audioPlayCount.'),
    maxAudioPlays: optionalNumber(record, 'maxAudioPlays') ?? null,
    remainingAudioPlays: optionalNumber(record, 'remainingAudioPlays') ?? null,
    lastAudioPlayedAt: requiredString(record, 'lastAudioPlayedAt', 'Phản hồi lượt nghe thiếu thời điểm.'),
  }
}

function normalizeSaveWritingDraftResponse(payload: unknown): SaveWritingDraftResponse {
  const record = unwrapRecord(payload, 'Phản hồi lưu nháp bài viết không hợp lệ.')
  return {
    submissionId: requiredString(record, 'submissionId', 'Phản hồi lưu nháp thiếu submissionId.'),
    ticketId: requiredString(record, 'ticketId', 'Phản hồi lưu nháp thiếu ticketId.'),
    questionId: requiredString(record, 'questionId', 'Phản hồi lưu nháp thiếu questionId.'),
    questionItemId: nullableString(record, 'questionItemId'),
    draftVersion: requiredNumber(record, 'draftVersion', 'Phản hồi lưu nháp thiếu draftVersion.'),
    wordCount: requiredNumber(record, 'wordCount', 'Phản hồi lưu nháp thiếu wordCount.'),
    savedAt: requiredString(record, 'savedAt', 'Phản hồi lưu nháp thiếu savedAt.'), idempotentReplay: record.idempotentReplay === true,
  }
}

function normalizeRefreshMediaUrlsResponse(payload: unknown): RefreshMediaUrlsResponse {
  const record = unwrapRecord(payload, 'Phản hồi làm mới media không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi media thiếu ticketId.'),
    serverUtcNow: requiredAnyString(record, ['serverUtcNow', 'serverNowUtc', 'serverTimeUtc'], 'Phản hồi media thiếu thời gian máy chủ.'),
    mediaPreCache: normalizeMediaPreCache(record.mediaPreCache),
  }
}
