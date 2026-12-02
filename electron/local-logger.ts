import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024
const DEFAULT_MAX_FILES = 5
const MAX_STRING_LENGTH = 500
const REDACTED = '[REDACTED]'

const SENSITIVE_KEY_PATTERN =
  /(authorization|password|secret|token|transcript|question|audio|machineguid|devicefingerprint|uploadurl|presigned)/i
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi
const URL_QUERY_PATTERN = /(https?:\/\/[^\s?#]+)\?[^\s]*/gi
const MACHINE_GUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

export type LocalLogLevel = 'info' | 'warn' | 'error'
export type LocalLogMetadata = Record<string, unknown>

export interface LocalLogger {
  info(event: string, metadata?: LocalLogMetadata): void
  warn(event: string, metadata?: LocalLogMetadata): void
  error(event: string, metadata?: LocalLogMetadata): void
}

export interface LocalLoggerOptions {
  maxFileBytes?: number
  maxFiles?: number
  now?: () => Date
}

function sanitizeString(value: string): string {
  return value
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED)
    .replace(URL_QUERY_PATTERN, '$1?[REDACTED]')
    .replace(MACHINE_GUID_PATTERN, REDACTED)
    .slice(0, MAX_STRING_LENGTH)
}

export function sanitizeLogValue(value: unknown, key = ''): unknown {
  if (SENSITIVE_KEY_PATTERN.test(key)) return REDACTED
  if (typeof value === 'string') return sanitizeString(value)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (value instanceof Error) {
    return {
      name: sanitizeString(value.name),
      message: sanitizeString(value.message),
    }
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeLogValue(item))
  if (value && typeof value === 'object') {
    const sanitized: Record<string, unknown> = {}
    for (const [nestedKey, nestedValue] of Object.entries(value).slice(0, 40)) {
      sanitized[nestedKey] = sanitizeLogValue(nestedValue, nestedKey)
    }
    return sanitized
  }
  return String(value).slice(0, MAX_STRING_LENGTH)
}

function rotatedPath(activePath: string, index: number): string {
  return index === 0 ? activePath : `${activePath}.${index}`
}

function rotateLogs(activePath: string, maxFiles: number): void {
  const oldestPath = rotatedPath(activePath, maxFiles - 1)
  if (existsSync(oldestPath)) rmSync(oldestPath, { force: true })

  for (let index = maxFiles - 2; index >= 0; index -= 1) {
    const sourcePath = rotatedPath(activePath, index)
    if (existsSync(sourcePath)) renameSync(sourcePath, rotatedPath(activePath, index + 1))
  }
}

export function createLocalLogger(logDirectory: string, options: LocalLoggerOptions = {}): LocalLogger {
  const maxFileBytes = Math.max(1_024, options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES)
  const maxFiles = Math.max(2, Math.min(10, options.maxFiles ?? DEFAULT_MAX_FILES))
  const now = options.now ?? (() => new Date())
  const activePath = path.join(logDirectory, 'kiosk.log')

  mkdirSync(logDirectory, { recursive: true })

  const write = (level: LocalLogLevel, event: string, metadata: LocalLogMetadata = {}): void => {
    try {
      const entry = `${JSON.stringify({
        timestampUtc: now().toISOString(),
        level,
        event: sanitizeString(event),
        metadata: sanitizeLogValue(metadata),
      })}\n`

      if (existsSync(activePath) && statSync(activePath).size + Buffer.byteLength(entry, 'utf8') > maxFileBytes) {
        rotateLogs(activePath, maxFiles)
      }
      appendFileSync(activePath, entry, { encoding: 'utf8', mode: 0o600 })
    } catch {
      // Logging must never crash or unlock the exam client.
    }
  }

  return {
    info: (event, metadata) => write('info', event, metadata),
    warn: (event, metadata) => write('warn', event, metadata),
    error: (event, metadata) => write('error', event, metadata),
  }
}
