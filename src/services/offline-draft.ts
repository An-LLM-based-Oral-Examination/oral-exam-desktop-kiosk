import type {
  PendingAntiCheatLogRecord,
  TurnDraft,
  TurnDraftMetadata,
  TurnDraftStage,
  LocalWritingDraft,
  LocalMediaCacheEntry,
} from '../types/offline-draft.types'
import type { AntiCheatLogRequest } from '../types/anti-cheat.types'

const databaseName = 'oral-exam-desktop-kiosk'
const databaseVersion = 4
const turnDraftStoreName = 'encrypted-turn-drafts'
const legacyDraftStoreName = 'encrypted-drafts'
const antiCheatQueueStoreName = 'pending-anti-cheat-logs'
const writingDraftStoreName = 'encrypted-writing-drafts'
const mediaCacheStoreName = 'encrypted-media-cache'
const keyStoreName = 'encryption-keys'
const keyId = 'kiosk-journal-key'
let pendingEncryptionKeyPromise: Promise<CryptoKey> | null = null

interface EncryptedTurnRecord {
  evidenceOnly?: boolean
  id: string
  ticketId: string
  metadataIv: ArrayBuffer
  metadataCiphertext: ArrayBuffer
  audioIv: ArrayBuffer
  audioCiphertext: ArrayBuffer
  updatedAt: number
}

interface TurnDraftPayload {
  metadata: TurnDraftMetadata
}

interface EncryptedPayloadRecord {
  id: string
  ticketId: string
  iv: ArrayBuffer
  ciphertext: ArrayBuffer
  updatedAt: number
}

interface EncryptedMediaRecord {
  id: string
  ticketId: string
  metadataIv: ArrayBuffer
  metadataCiphertext: ArrayBuffer
  dataIv: ArrayBuffer
  dataCiphertext: ArrayBuffer
  updatedAt: number
}

export function buildTurnDraftKey(
  ticketId: string,
  questionId: string,
  followUpIndex: number,
  questionItemId: string | null = null,
): string {
  return `${ticketId}:${questionId}:${questionItemId ?? 'root'}:${followUpIndex}`
}

export function buildWritingDraftKey(ticketId: string, questionId: string, questionItemId: string | null = null): string {
  return `${ticketId}:${questionId}:${questionItemId ?? 'root'}`
}

export function buildMediaCacheKey(ticketId: string, objectKey: string): string {
  return `${ticketId}:${objectKey}`
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Môi trường không hỗ trợ IndexedDB.'))
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion)
    request.onerror = () => reject(request.error ?? new Error('Không mở được kho bản nháp cục bộ.'))
    request.onblocked = () =>
      reject(new Error('Kho bản nháp cục bộ đang bị khóa bởi một kết nối khác.'))
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(turnDraftStoreName)) {
        const store = database.createObjectStore(turnDraftStoreName, { keyPath: 'id' })
        store.createIndex('byTicketId', 'ticketId', { unique: false })
      }
      if (!database.objectStoreNames.contains(legacyDraftStoreName)) {
        database.createObjectStore(legacyDraftStoreName, { keyPath: 'id' })
      }
      if (!database.objectStoreNames.contains(antiCheatQueueStoreName)) {
        const antiCheatStore = database.createObjectStore(antiCheatQueueStoreName, { keyPath: 'clientEventId' })
        antiCheatStore.createIndex('byTicketId', 'ticketId', { unique: false })
      }
      if (!database.objectStoreNames.contains(writingDraftStoreName)) {
        const writingStore = database.createObjectStore(writingDraftStoreName, { keyPath: 'id' })
        writingStore.createIndex('byTicketId', 'ticketId', { unique: false })
      }
      if (!database.objectStoreNames.contains(mediaCacheStoreName)) {
        const mediaStore = database.createObjectStore(mediaCacheStoreName, { keyPath: 'id' })
        mediaStore.createIndex('byTicketId', 'ticketId', { unique: false })
      }
      if (!database.objectStoreNames.contains(keyStoreName)) {
        database.createObjectStore(keyStoreName, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
  })
}

async function getEncryptionKey(database: IDBDatabase): Promise<CryptoKey> {
  while (pendingEncryptionKeyPromise) {
    await pendingEncryptionKeyPromise.catch(() => undefined)
  }

  const task = (async () => {
    const existing = await idbGet<{ id: string; key: CryptoKey }>(database, keyStoreName, keyId)
    if (existing?.key) return existing.key

    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await idbPut(database, keyStoreName, { id: keyId, key })
    return key
  })()

  pendingEncryptionKeyPromise = task
  try {
    return await task
  } finally {
    if (pendingEncryptionKeyPromise === task) {
      pendingEncryptionKeyPromise = null
    }
  }
}

async function encryptBytes(key: CryptoKey, bytes: BufferSource): Promise<{ iv: ArrayBuffer; ciphertext: ArrayBuffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)
  return { iv: iv.buffer, ciphertext }
}

async function decryptBytes(key: CryptoKey, iv: ArrayBuffer, ciphertext: ArrayBuffer): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv.slice(0) }, key, ciphertext)
}

function isTurnDraftStage(value: unknown): value is TurnDraftStage {
  return (
    value === 'RECORDED' ||
    value === 'UPLOAD_AUTHORIZED' ||
    value === 'AUDIO_UPLOADED' ||
    value === 'ANSWER_SUBMITTED'
  )
}

export async function saveTurnDraft(draft: TurnDraft, archiveReview = true): Promise<void> {
  const m = draft.metadata
  if (!m.seal && m.sha256 && !isUnconfirmedTake(m) && typeof window !== 'undefined') {
    const seal = await window.kioskApi?.sealAnswer?.(m.ticketId, m.questionId, m.questionItemId ?? null, m.sha256).catch(() => undefined)
    if (seal) draft = { ...draft, metadata: { ...m, seal } }
  }
  const { draftKey, reviewCount } = draft.metadata
  if (archiveReview && reviewCount && !draft.metadata.selectedTakeNumber) {
    await saveTurnDraft({ ...draft, metadata: { ...draft.metadata, draftKey: takeBackupKey(draftKey, reviewCount) } }, false)
  }
  if (!crypto?.subtle || typeof indexedDB === 'undefined') {
    throw new Error('Môi trường không hỗ trợ nhật ký mã hóa cục bộ.')
  }
  const database = await openDatabase()
  try {
    const key = await getEncryptionKey(database)
    const metadataBytes = new TextEncoder().encode(JSON.stringify({ metadata: draft.metadata } satisfies TurnDraftPayload))
    const audioBytes = await draft.audio.arrayBuffer()
    const encryptedMetadata = await encryptBytes(key, metadataBytes)
    const encryptedAudio = await encryptBytes(key, audioBytes)
    const record: EncryptedTurnRecord = {
      id: draft.metadata.draftKey,
      ticketId: draft.metadata.ticketId,
      metadataIv: encryptedMetadata.iv,
      metadataCiphertext: encryptedMetadata.ciphertext,
      audioIv: encryptedAudio.iv,
      audioCiphertext: encryptedAudio.ciphertext,
      updatedAt: Date.now(),
    }
    await idbPut(database, turnDraftStoreName, record)
  } finally {
    database.close()
  }
}

export function takeBackupKey(turnKey: string, number: number) {
  return turnKey + ':take:' + number
}

// Optional audit evidence. Only decrypt metadata for the confirmed answer's own takes.
export async function loadLocalTakeTimes(ticketId: string, draftKey: string, count: number): Promise<(string | null)[]> {
  const times = Array<string | null>(count).fill(null)
  const database = await openDatabase()
  try {
    const key = await getEncryptionKey(database)
    for (let i = 0; i < count; i++) {
      const id = takeBackupKey(draftKey, i + 1)
      const record = await idbGet<EncryptedTurnRecord>(database, turnDraftStoreName, id)
      if (record?.ticketId !== ticketId || record.evidenceOnly) continue
      try {
        const bytes = await decryptBytes(key, record.metadataIv, record.metadataCiphertext)
        const { metadata } = JSON.parse(new TextDecoder().decode(bytes)) as TurnDraftPayload
        if (metadata.ticketId === ticketId && metadata.draftKey === id && metadata.reviewCount === i + 1 &&
            typeof metadata.createdAt === 'string' && Number.isFinite(Date.parse(metadata.createdAt))) {
          times[i] = new Date(metadata.createdAt).toISOString()
        }
      } catch {
        // Missing history must not block an intact confirmed answer.
      }
    }
    return times
  } finally {
    database.close()
  }
}

// A draft receipt is not a final submission receipt. Keep sealed answers pending.
export function pendingRecoveryData(
  drafts: TurnDraft[], essays: LocalWritingDraft[], pendingSections: number,
  syncedHashes: ReadonlyMap<string, string>, syncedVersions: ReadonlyMap<string, number>,
) {
  const audio = drafts.filter(d => !isUnconfirmedTake(d.metadata))
  const writing = essays.filter(d => {
    const key = buildWritingDraftKey(d.ticketId, d.questionId, d.questionItemId)
    return !!d.sealedAt || syncedHashes.get(key) !== d.contentHash || syncedVersions.get(key) !== d.draftVersion
  })
  return { audio, writing, pending: pendingSections + audio.length + writing.length }
}

export function isUnconfirmedTake(metadata: Pick<TurnDraftMetadata, 'reviewCount' | 'queued'>): boolean {
  return Boolean(metadata.reviewCount && !metadata.queued)
}

/** Closing a scope is not confirmation. Keep encrypted evidence, never create a receipt for it. */
export async function archiveUnconfirmedTakes(
  ticketId: string,
  scope: (metadata: TurnDraftMetadata) => boolean = () => true,
): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDatabase()
  try {
    const records = await idbGetAllByTicket<EncryptedTurnRecord>(db, turnDraftStoreName, ticketId)
    if (!records.length) return
    const key = await getEncryptionKey(db)
    const targets = new Map<string, Uint8Array>()
    for (const record of records) {
      if (record.evidenceOnly || record.id.includes(':take:')) continue
      const bytes = await decryptBytes(key, record.metadataIv, record.metadataCiphertext)
      const { metadata } = JSON.parse(new TextDecoder().decode(bytes)) as TurnDraftPayload
      if (metadata.ticketId !== ticketId || metadata.draftKey !== record.id) throw new Error('Invalid draft scope')
      if (isUnconfirmedTake(metadata) && scope(metadata)) targets.set(record.id, new Uint8Array(record.metadataIv))
    }
    if (!targets.size) return
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(turnDraftStoreName, 'readwrite', { durability: 'strict' })
      const store = tx.objectStore(turnDraftStoreName)
      const live = store.index('byTicketId').getAll(ticketId)
      tx.onabort = () => reject(tx.error ?? new Error('Draft changed during archive'))
      tx.oncomplete = () => resolve()
      live.onsuccess = () => {
        // Encryption happens outside IndexedDB. A concurrent confirmation writes a fresh IV.
        const rows: EncryptedTurnRecord[] = live.result
        for (const [id, iv] of targets) {
          const current = rows.find(row => row.id === id)
          if (!current || current.evidenceOnly) { targets.delete(id); continue }
          const actual = new Uint8Array(current.metadataIv)
          if (actual.length !== iv.length || !actual.every((byte, i) => byte === iv[i])) {
            tx.abort()
            return
          }
        }
        for (const row of rows) {
          if (targets.has(row.id.split(':take:')[0])) store.put({ ...row, evidenceOnly: true })
        }
      }
    })
  } finally { db.close() }
}

export async function loadTicketTurnDrafts(ticketId: string, backups = false): Promise<TurnDraft[]> {
  if (!crypto?.subtle || typeof indexedDB === 'undefined') return []
  const database = await openDatabase()
  try {
    const records = await idbGetAllByTicket<EncryptedTurnRecord>(database, turnDraftStoreName, ticketId)
    if (records.length === 0) return []
    const key = await getEncryptionKey(database)
    const drafts: TurnDraft[] = []

    for (const record of records) {
      if (record.evidenceOnly || record.id.includes(':take:') !== backups) continue
      try {
        const metadataBytes = await decryptBytes(key, record.metadataIv, record.metadataCiphertext)
        const audioBytes = await decryptBytes(key, record.audioIv, record.audioCiphertext)
        const payload = JSON.parse(new TextDecoder().decode(metadataBytes)) as TurnDraftPayload
        if (!payload.metadata || payload.metadata.ticketId !== ticketId) {
          throw new Error('Bản ghi âm dự phòng trên máy không khớp mã vé thi.')
        }
        const stage = isTurnDraftStage(payload.metadata.stage) ? payload.metadata.stage : 'RECORDED'
        drafts.push({
          metadata: { ...payload.metadata, stage },
          audio: new Blob([audioBytes], { type: 'audio/webm' }),
        })
      } catch {
        throw new Error(
          'Không thể đọc lại bản ghi âm đã lưu trên máy. Bài thi chưa được phép nộp; vui lòng báo Giám thị.',
        )
      }
    }

    return drafts.sort((a, b) => a.metadata.createdAt.localeCompare(b.metadata.createdAt))
  } finally {
    database.close()
  }
}

export async function deleteTurnDraft(draftKey: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    await idbDelete(database, turnDraftStoreName, draftKey)
  } finally {
    database.close()
  }
}

export async function saveWritingDraft(draft: LocalWritingDraft): Promise<void> {
  if (!draft.seal && typeof window !== 'undefined') {
    const seal = await window.kioskApi?.sealAnswer?.(draft.ticketId, draft.questionId, draft.questionItemId,
      draft.contentHash, draft.writtenAnswerText).catch(() => undefined)
    if (seal) draft = { ...draft, seal }
  }
  if (!crypto?.subtle || typeof indexedDB === 'undefined') throw new Error('Môi trường không hỗ trợ nhật ký mã hóa cục bộ.')
  const database = await openDatabase()
  try {
    const key = await getEncryptionKey(database)
    const encrypted = await encryptBytes(key, new TextEncoder().encode(JSON.stringify(draft)))
    const record: EncryptedPayloadRecord = {
      id: buildWritingDraftKey(draft.ticketId, draft.questionId, draft.questionItemId),
      ticketId: draft.ticketId,
      iv: encrypted.iv,
      ciphertext: encrypted.ciphertext,
      updatedAt: Date.now(),
    }
    await idbPut(database, writingDraftStoreName, record)
  } finally {
    database.close()
  }
}

export async function loadWritingDraft(
  ticketId: string,
  questionId: string,
  questionItemId: string | null = null,
): Promise<LocalWritingDraft | null> {
  if (!crypto?.subtle || typeof indexedDB === 'undefined') return null
  const database = await openDatabase()
  try {
    const record = await idbGet<EncryptedPayloadRecord>(
      database,
      writingDraftStoreName,
      buildWritingDraftKey(ticketId, questionId, questionItemId),
    )
    if (!record) return null
    const key = await getEncryptionKey(database)
    const bytes = await decryptBytes(key, record.iv, record.ciphertext)
    const draft = JSON.parse(new TextDecoder().decode(bytes)) as LocalWritingDraft
    if (draft.ticketId !== ticketId || draft.questionId !== questionId ||
      (draft.questionItemId ?? null) !== questionItemId ||
      typeof draft.writtenAnswerText !== 'string' || !Number.isSafeInteger(draft.draftVersion) ||
      draft.draftVersion < 0) {
      throw new Error('Bản nháp không khớp câu trả lời đang khôi phục.')
    }
    return draft
  } finally {
    database.close()
  }
}

export async function loadTicketWritingDrafts(ticketId: string): Promise<LocalWritingDraft[]> {
  if (!crypto?.subtle || typeof indexedDB === 'undefined') return []
  const database = await openDatabase()
  try {
    const records = await idbGetAllByTicket<EncryptedPayloadRecord>(
      database,
      writingDraftStoreName,
      ticketId,
    )
    if (records.length === 0) return []
    const key = await getEncryptionKey(database)
    const drafts: LocalWritingDraft[] = []
    for (const record of records) {
      try {
        const bytes = await decryptBytes(key, record.iv, record.ciphertext)
        const draft = JSON.parse(new TextDecoder().decode(bytes)) as LocalWritingDraft
        if (draft.ticketId === ticketId) drafts.push(draft)
      } catch {
        throw new Error(
          'Không thể đọc lại bản lưu bài viết trên máy. Bài thi chưa được phép nộp; vui lòng báo Giám thị.',
        )
      }
    }
    return drafts.sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
  } finally {
    database.close()
  }
}

export async function deleteWritingDraft(
  ticketId: string,
  questionId: string,
  questionItemId: string | null = null,
): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    await idbDelete(database, writingDraftStoreName, buildWritingDraftKey(ticketId, questionId, questionItemId))
  } finally {
    database.close()
  }
}

// Auxiliary encrypted data shares the ticket media retention policy, never the answer queue.
// The prefix cannot collide with media keys, which start with the ticket UUID.
export async function accessStudyCache(ticketId: string, sectionId: string | null, value?: string) {
  const id = JSON.stringify(['study-v1', ticketId, sectionId])
  const db = await openDatabase()
  try {
    const key = await getEncryptionKey(db)
    const additionalData = new TextEncoder().encode(id)
    if (value === undefined) {
      const row = await idbGet<{ iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }>(db, mediaCacheStoreName, id)
      if (!row) return null
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.iv, additionalData }, key, row.ciphertext)
      return new TextDecoder().decode(bytes)
    }
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, new TextEncoder().encode(value))
    await idbPut(db, mediaCacheStoreName, { id, ticketId, iv, ciphertext, updatedAt: Date.now() })
    return null
  } finally { db.close() }
}

export async function saveMediaCacheEntry(entry: LocalMediaCacheEntry): Promise<void> {
  if (!crypto?.subtle || typeof indexedDB === 'undefined') throw new Error('Môi trường không hỗ trợ bộ nhớ media mã hóa.')
  const database = await openDatabase()
  try {
    const key = await getEncryptionKey(database)
    const { data, ...metadata } = entry
    const encryptedMetadata = await encryptBytes(key, new TextEncoder().encode(JSON.stringify(metadata)))
    const encryptedData = await encryptBytes(key, data)
    const record: EncryptedMediaRecord = {
      id: buildMediaCacheKey(entry.ticketId, entry.objectKey),
      ticketId: entry.ticketId,
      metadataIv: encryptedMetadata.iv,
      metadataCiphertext: encryptedMetadata.ciphertext,
      dataIv: encryptedData.iv,
      dataCiphertext: encryptedData.ciphertext,
      updatedAt: Date.now(),
    }
    await idbPut(database, mediaCacheStoreName, record)
  } finally {
    database.close()
  }
}

export async function loadMediaCacheEntry(ticketId: string, objectKey: string): Promise<LocalMediaCacheEntry | null> {
  if (!crypto?.subtle || typeof indexedDB === 'undefined') return null
  const database = await openDatabase()
  try {
    const record = await idbGet<EncryptedMediaRecord>(database, mediaCacheStoreName, buildMediaCacheKey(ticketId, objectKey))
    if (!record) return null
    const key = await getEncryptionKey(database)
    const metadataBytes = await decryptBytes(key, record.metadataIv, record.metadataCiphertext)
    const data = await decryptBytes(key, record.dataIv, record.dataCiphertext)
    const metadata = JSON.parse(new TextDecoder().decode(metadataBytes)) as Omit<LocalMediaCacheEntry, 'data'>
    return metadata.ticketId === ticketId && metadata.objectKey === objectKey ? { ...metadata, data } : null
  } catch {
    return null
  } finally {
    database.close()
  }
}

export async function deleteMediaCacheEntry(ticketId: string, objectKey: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    await idbDelete(database, mediaCacheStoreName, buildMediaCacheKey(ticketId, objectKey))
  } finally {
    database.close()
  }
}

export async function clearTicketDrafts(ticketId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    const records = await idbGetAllByTicket<EncryptedTurnRecord>(database, turnDraftStoreName, ticketId)
    for (const record of records) {
      if (!record.evidenceOnly) await idbDelete(database, turnDraftStoreName, record.id)
    }
    if (database.objectStoreNames.contains(legacyDraftStoreName)) {
      await idbDelete(database, legacyDraftStoreName, ticketId)
    }
    if (database.objectStoreNames.contains(antiCheatQueueStoreName)) {
      const antiCheatRecords = await idbGetAllByTicket<PendingAntiCheatLogRecord>(
        database,
        antiCheatQueueStoreName,
        ticketId,
      )
      for (const antiCheatRecord of antiCheatRecords) {
        await idbDelete(database, antiCheatQueueStoreName, antiCheatRecord.clientEventId)
      }
    }
    for (const storeName of [writingDraftStoreName, mediaCacheStoreName]) {
      if (!database.objectStoreNames.contains(storeName)) continue
      const records = await idbGetAllByTicket<{ id: string }>(database, storeName, ticketId)
      for (const record of records) await idbDelete(database, storeName, record.id)
    }
  } finally {
    database.close()
  }
}

export async function savePendingAntiCheatLog(request: AntiCheatLogRequest): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    const record: PendingAntiCheatLogRecord = {
      clientEventId: request.clientEventId,
      ticketId: request.ticketId,
      createdAt: Date.now(),
      request,
    }
    await idbPut(database, antiCheatQueueStoreName, record)
  } finally {
    database.close()
  }
}

export async function loadPendingAntiCheatLogs(ticketId: string): Promise<PendingAntiCheatLogRecord[]> {
  if (typeof indexedDB === 'undefined') return []
  const database = await openDatabase()
  try {
    const records = await idbGetAllByTicket<PendingAntiCheatLogRecord>(
      database,
      antiCheatQueueStoreName,
      ticketId,
    )
    return records.sort((a, b) => a.createdAt - b.createdAt)
  } finally {
    database.close()
  }
}

export async function deletePendingAntiCheatLog(clientEventId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    await idbDelete(database, antiCheatQueueStoreName, clientEventId)
  } finally {
    database.close()
  }
}

export async function clearTicketAntiCheatLogs(ticketId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const database = await openDatabase()
  try {
    const records = await idbGetAllByTicket<PendingAntiCheatLogRecord>(
      database,
      antiCheatQueueStoreName,
      ticketId,
    )
    for (const record of records) {
      await idbDelete(database, antiCheatQueueStoreName, record.clientEventId)
    }
  } finally {
    database.close()
  }
}

function idbGet<T>(database: IDBDatabase, storeName: string, id: IDBValidKey): Promise<T | null> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finishResolve = (value: T | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const finishReject = (err: unknown) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const transaction = database.transaction(storeName, 'readonly')
    const request = transaction.objectStore(storeName).get(id)
    transaction.onerror = () => finishReject(transaction.error ?? new Error('Không đọc được nhật ký cục bộ.'))
    transaction.onabort = () => finishReject(transaction.error ?? new Error('Giao dịch đọc nhật ký cục bộ bị hủy.'))
    request.onerror = () => finishReject(request.error ?? new Error('Không đọc được nhật ký cục bộ.'))
    request.onsuccess = () => finishResolve((request.result as T | undefined) ?? null)
  })
}

function idbGetAllByTicket<T>(database: IDBDatabase, storeName: string, ticketId: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finishResolve = (value: T[]) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const finishReject = (err: unknown) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const transaction = database.transaction(storeName, 'readonly')
    const store = transaction.objectStore(storeName)
    const index = store.index('byTicketId')
    const request = index.getAll(ticketId)
    transaction.onerror = () =>
      finishReject(transaction.error ?? new Error('Không đọc được danh sách nhật ký cục bộ.'))
    transaction.onabort = () =>
      finishReject(transaction.error ?? new Error('Giao dịch đọc danh sách nhật ký cục bộ bị hủy.'))
    request.onerror = () => finishReject(request.error ?? new Error('Không đọc được danh sách nhật ký cục bộ.'))
    request.onsuccess = () => finishResolve((request.result as T[] | undefined) ?? [])
  })
}

function idbPut(database: IDBDatabase, storeName: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finishResolve = () => {
      if (settled) return
      settled = true
      resolve()
    }
    const finishReject = (err: unknown) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const transaction = database.transaction(storeName, 'readwrite', { durability: 'strict' })
    const request = transaction.objectStore(storeName).put(value)
    transaction.onerror = () => finishReject(transaction.error ?? new Error('Không lưu được nhật ký cục bộ.'))
    transaction.onabort = () => finishReject(transaction.error ?? new Error('Giao dịch lưu nhật ký cục bộ bị hủy.'))
    request.onerror = () => finishReject(request.error ?? new Error('Không lưu được nhật ký cục bộ.'))
    transaction.oncomplete = () => finishResolve()
  })
}

function idbDelete(database: IDBDatabase, storeName: string, id: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finishResolve = () => {
      if (settled) return
      settled = true
      resolve()
    }
    const finishReject = (err: unknown) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const transaction = database.transaction(storeName, 'readwrite', { durability: 'strict' })
    const request = transaction.objectStore(storeName).delete(id)
    transaction.onerror = () => finishReject(transaction.error ?? new Error('Không xóa được nhật ký cục bộ.'))
    transaction.onabort = () => finishReject(transaction.error ?? new Error('Giao dịch xóa nhật ký cục bộ bị hủy.'))
    request.onerror = () => finishReject(request.error ?? new Error('Không xóa được nhật ký cục bộ.'))
    transaction.oncomplete = () => finishResolve()
  })
}

export async function checkLocalStorage(): Promise<void> {
  const estimate = await navigator.storage?.estimate?.()
  const reserve = 32 * 1024 * 1024
  if (estimate?.quota !== undefined && estimate.quota - (estimate.usage ?? 0) < reserve) {
    throw new Error('Insufficient storage / Không đủ dung lượng lưu bài. Vui lòng báo Giám thị.')
  }
  const db = await openDatabase()
  try {
    const key = await getEncryptionKey(db)
    const probe = await encryptBytes(key, new Uint8Array(4096))
    await idbPut(db, keyStoreName, { id: 'write-probe', ...probe })
    await idbDelete(db, keyStoreName, 'write-probe')
  } finally { db.close() }
}

/** Share the non-exportable journal key without exposing database handles. */
export async function getReceiptEncryptionKey(): Promise<CryptoKey> {
  const database = await openDatabase()
  try { return await getEncryptionKey(database) } finally { database.close() }
}

/** Only prune secondary copies. Recheck the live queues under the same write lock. */
export async function cleanReconciledBackups(ticketId: string, confirmedKeys: ReadonlySet<string>): Promise<boolean> {
  const database = await openDatabase()
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const stores = [turnDraftStoreName, writingDraftStoreName, legacyDraftStoreName, mediaCacheStoreName]
      const tx = database.transaction(stores, 'readwrite', { durability: 'strict' })
      const byTicket = (name: string) => tx.objectStore(name).index('byTicketId').getAll(ticketId)
      const turns = byTicket(turnDraftStoreName)
      const writing = byTicket(writingDraftStoreName)
      const legacy = tx.objectStore(legacyDraftStoreName).get(ticketId)
      const media = byTicket(mediaCacheStoreName)
      let safe = false
      tx.onabort = () => reject(tx.error ?? new Error('Cleanup transaction aborted'))
      tx.oncomplete = () => resolve(safe)
      media.onsuccess = () => {
        const active = turns.result.filter(row => !row.evidenceOnly)
        if (writing.result.length || legacy.result || active.some(({ id }) => {
          const match = /^(.+):take:[1-9]\d*$/.exec(id)
          return !match || !confirmedKeys.has(match[1])
        })) return
        for (const { id } of active) tx.objectStore(turnDraftStoreName).delete(id)
        for (const { id } of media.result) tx.objectStore(mediaCacheStoreName).delete(id)
        safe = true
      }
    })
  } finally { database.close() }
}
