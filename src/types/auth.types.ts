export type SessionRevocationReason =
  | 'ACCOUNT_LOCKED'
  | 'REFRESH_CONFLICT'
  | 'SESSION_REVOKED'

export interface SessionRevokedEvent {
  status: number
  reason: SessionRevocationReason
  errorCode?: string
  message: string
  error: unknown
}

export interface AuthUser {
  id: string
  email: string
  fullName: string
  role: string
  studentCode?: string | null
  mustChangePassword?: boolean
}

export interface LoginResponse {
  accessToken: string
  refreshToken: string
  tokenType: string
  expiresIn: number
  mustChangePassword: boolean
  user: AuthUser
}

export interface RefreshTokenResponse {
  accessToken: string
  refreshToken: string
  tokenType: string
  expiresIn: number
}

export interface ChangePasswordResponse {
  accessToken: string
  refreshToken: string
  tokenType: string
  expiresIn: number
  mustChangePassword: boolean
}
