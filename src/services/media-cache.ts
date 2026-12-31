import type { KioskMediaPreCacheItem } from '../types/official-exam.types'
import { loadMediaCacheEntry, saveMediaCacheEntry } from './offline-draft'
import { currentAttemptScope } from './storage-scope'

const downloads = new Map<string, Promise<void>>()

async function cachePrivateMedia(ticketId: string, item: KioskMediaPreCacheItem, scope: string): Promise<void> {
  if (await loadMediaCacheEntry(ticketId, item.objectKey, scope)) return
  if (scope !== currentAttemptScope()) throw new Error('Exam changed.')
  const bridge = window.kioskApi?.downloadMediaFromR2
  if (!bridge) throw new Error('Electron media bridge is unavailable.')
  const response = await bridge(item.downloadUrl)
  if (!response.ok) {
    const detail = response.errorMessage || 'Media download failed.'
    const error = new Error(`${detail} (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''})`)
    Object.assign(error, { status: response.status })
    throw error
  }
  if (!response.data.byteLength || /^(text\/|application\/(json|xml))/i.test(response.contentType)) {
    throw new Error('Invalid audio response.')
  }
  if (scope !== currentAttemptScope()) throw new Error('Exam changed.')
  await saveMediaCacheEntry({
    ticketId, questionId: item.questionId, questionItemId: item.questionItemId,
    mediaKind: item.mediaKind, objectKey: item.objectKey,
    contentType: response.contentType || 'application/octet-stream',
    data: response.data, cachedAt: new Date().toISOString(),
  }, scope)
}

export async function ensurePrivateMediaCached(ticketId: string, items: KioskMediaPreCacheItem[]): Promise<void> {
  const scope = currentAttemptScope()
  // A failed optional prompt must not prevent later listening slots being cached.
  const queue = [...new Map(items.map(item => [item.objectKey, item])).values()]
    .sort((a, b) => Number(b.mediaKind === 'STIMULUS_AUDIO') - Number(a.mediaKind === 'STIMULUS_AUDIO'))
  let failure: unknown
  async function worker() {
    while (queue.length) {
      const item = queue.shift()!
      const key = JSON.stringify([scope, ticketId, item.objectKey])
      let task = downloads.get(key)
      if (!task) {
        task = cachePrivateMedia(ticketId, item, scope).finally(() => downloads.delete(key))
        downloads.set(key, task)
      }
      try {
        await task
      } catch (error) {
        const status = (error as { status?: number } | null)?.status
        if (status === 401 || status === 403 || scope !== currentAttemptScope()) {
          queue.length = 0
          failure = error
        } else {
          failure ??= error
        }
      }
    }
  }
  await Promise.all([worker(), worker()])
  if (failure) throw failure
}

export async function loadCachedMediaBlob(ticketId: string, objectKey: string): Promise<Blob | null> {
  const cached = await loadMediaCacheEntry(ticketId, objectKey)
  if (!cached) return null
  return new Blob([cached.data], { type: cached.contentType })
}

export async function createCachedMediaObjectUrl(ticketId: string, objectKey: string): Promise<string> {
  const blob = await loadCachedMediaBlob(ticketId, objectKey)
  if (!blob) throw new Error('Media has not been cached for this exam.')
  return URL.createObjectURL(blob)
}
