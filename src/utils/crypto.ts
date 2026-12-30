import { ApiProblemError } from '../services/api'

export { sha256Hex, sha256HexAndBase64, type Sha256DigestPair } from './digest'

const PERMANENT_CLIENT_ERROR_STATUSES = new Set([400, 401, 403, 404, 409, 413, 415, 422])

function isRetryableError(error: unknown, shouldRetry?: (error: unknown) => boolean): boolean {
  if (shouldRetry) {
    return shouldRetry(error)
  }
  if (error instanceof ApiProblemError && PERMANENT_CLIENT_ERROR_STATUSES.has(error.status)) {
    return false
  }
  return true
}

export async function retryOnce<T>(
  operation: () => Promise<T>,
  delayMs = 600,
  shouldRetry?: (error: unknown) => boolean,
): Promise<T> {
  try {
    return await operation()
  } catch (firstError) {
    if (!isRetryableError(firstError, shouldRetry)) {
      throw firstError
    }
    await new Promise((resolve) => globalThis.setTimeout(resolve, delayMs))
    try {
      return await operation()
    } catch {
      throw firstError
    }
  }
}
