import type { KioskMediaPreCacheItem } from '../types/official-exam.types'
import { loadMediaCacheEntry, saveMediaCacheEntry } from './offline-draft'

export async function cachePrivateMedia(ticketId: string, item: KioskMediaPreCacheItem): Promise<void> {
  const bridge = window.kioskApi?.downloadMediaFromR2
  if (!bridge) throw new Error('Electron media bridge is unavailable.')
  const response = await bridge(item.downloadUrl)
  if (!response.ok) {
    const detail = response.errorMessage || 'Media download failed.'
    const error = new Error(`${detail} (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''})`)
    Object.assign(error, { status: response.status })
    throw error
  }
  await saveMediaCacheEntry({
    ticketId, questionId: item.questionId, questionItemId: item.questionItemId,
    mediaKind: item.mediaKind, objectKey: item.objectKey,
    contentType: response.contentType || 'application/octet-stream',
    data: response.data, cachedAt: new Date().toISOString(),
  })
}

export async function ensurePrivateMediaCached(ticketId: string, items: KioskMediaPreCacheItem[]): Promise<void> {
  for (const item of items) {
    if (await loadMediaCacheEntry(ticketId, item.objectKey)) continue
    await cachePrivateMedia(ticketId, item)
  }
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
