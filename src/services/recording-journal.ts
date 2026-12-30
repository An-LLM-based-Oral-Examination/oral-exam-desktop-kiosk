// A separate database avoids changing or clearing the existing answer journal during recovery.
import type { RecordingCaptureMetadata, RecordingCaptureWriter, RecordingEvidenceRepository, RecordingEvidenceSummary } from '../types/recording-evidence.types'
import { currentAttemptScope, scopedDatabaseName } from './storage-scope'
export type { RecordingCaptureMetadata, RecordingCaptureWriter } from '../types/recording-evidence.types'

const DATABASE_NAME = 'oral-exam-recording-journal'
const DATABASE_VERSION = 2
const STORE_NAME = 'records'
const KEY_ID = 'recording-key'

type CaptureManifest = RecordingEvidenceSummary

interface EncryptedCaptureRecord {
  id: string
  captureId: string
  ticketId: string
  deviceId: string
  sequence: number
  iv: ArrayBuffer
  ciphertext: ArrayBuffer
}

export interface RecoveredRecordingCapture extends CaptureManifest {
  audio: Blob
  persistedChunkCount: number
}

const keyTasks = new Map<string, Promise<CryptoKey>>()

function openDatabase(attempt?: string): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) {
    return Promise.reject(new Error('Không thể mở kho ghi âm an toàn trên máy.'))
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(scopedDatabaseName(DATABASE_NAME, attempt), DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains(STORE_NAME)
        ? request.transaction!.objectStore(STORE_NAME)
        : request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      if (!store.indexNames.contains('byTicketId')) store.createIndex('byTicketId', 'ticketId')
      if (!store.indexNames.contains('byCaptureId')) store.createIndex('byCaptureId', 'captureId')
      if (!store.indexNames.contains('bySequence')) store.createIndex('bySequence', 'sequence')
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => reject(request.error ?? new Error('Không mở được kho ghi âm trên máy.'))
    request.onblocked = () => reject(new Error('Kho ghi âm đang bị khóa. Vui lòng báo Giám thị.'))
  })
}

// Request success is not a durable write: an IDB transaction may still abort afterwards.
function committedWrite(database: IDBDatabase, value: unknown, addOnly = false, manifest?: EncryptedCaptureRecord, replacementId?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Chưa lưu được đoạn ghi âm trên máy.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('Không ghi được đoạn ghi âm trên máy.'))
    const store = transaction.objectStore(STORE_NAME)
    // A second crash or a concurrent renderer cannot spend the same replacement permission twice.
    if (replacementId) store.add({ id: 'use:' + replacementId })
    if (addOnly) store.add(value)
    else store.put(value)
    if (manifest) store.put(manifest)
  })
}

function read<T>(database: IDBDatabase, id: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).get(id)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

function readByIndex(database: IDBDatabase, index: string, value: IDBValidKey): Promise<EncryptedCaptureRecord[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const request = transaction.objectStore(STORE_NAME).index(index).getAll(value)
    request.onsuccess = () => resolve(request.result as EncryptedCaptureRecord[])
    request.onerror = () => reject(request.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

async function decryptManifest(record: EncryptedCaptureRecord, key: CryptoKey): Promise<CaptureManifest> {
  if (record.sequence !== -1 || record.id !== `${record.captureId}:-1`) throw new Error('Thông tin bản lưu ghi âm không hợp lệ.')
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.iv, additionalData: additionalData(record) }, key, record.ciphertext,
  )
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as CaptureManifest
  if (!manifest.metadata || manifest.metadata.captureId !== record.captureId ||
    manifest.metadata.ticketId !== record.ticketId || manifest.metadata.deviceId !== record.deviceId ||
    !Number.isFinite(Date.parse(manifest.metadata.startedAtUtc)) ||
    !['RECORDING', 'STOPPED'].includes(manifest.state) ||
    !Number.isSafeInteger(manifest.chunkCount) || manifest.chunkCount < 0) {
    throw new Error('Thông tin bản lưu ghi âm không còn nguyên vẹn.')
  }
  return manifest
}

export async function listRecordingEvidenceSummaries(ticketId: string, deviceId: string): Promise<RecordingEvidenceSummary[]> {
  const database = await openDatabase()
  try {
    const headers = (await readByIndex(database, 'bySequence', -1)).filter((record) => record.ticketId === ticketId)
    if (!headers.length) return []
    const key = await getKey(database)
    const summaries: RecordingEvidenceSummary[] = []
    for (const header of headers) {
      const manifest = await decryptManifest(header, key)
      if (manifest.metadata.deviceId !== deviceId) throw new Error('Bản lưu ghi âm thuộc thiết bị khác. Vui lòng báo Giám thị.')
      summaries.push(manifest)
    }
    return summaries
  } finally { database.close() }
}

/** B05 supplies per-ticket expiry from Backend. Never infer expiry from capture start or Windows time. */
export async function pruneExpiredRecordingEvidence(trustedNowMs: number, serverExpiries: ReadonlyMap<string, string>): Promise<number> {
  if (!Number.isFinite(trustedNowMs)) throw new Error('Chưa có thời gian máy chủ để kiểm tra hạn lưu bằng chứng.')
  const database = await openDatabase()
  try {
    const headers = await readByIndex(database, 'bySequence', -1)
    if (!headers.length) return 0
    const key = await getKey(database)
    let removed = 0
    for (const header of headers) {
      const manifest = await decryptManifest(header, key)
      const authorizedExpiry = serverExpiries.get(manifest.metadata.ticketId)
      const expiresAtMs = authorizedExpiry ? Date.parse(authorizedExpiry) : NaN
      if (!Number.isFinite(expiresAtMs) || trustedNowMs < expiresAtMs) continue
      const records = await readByIndex(database, 'byCaptureId', header.captureId)
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(transaction.error ?? new Error('Chưa dọn được bằng chứng hết hạn.'))
        transaction.onerror = () => reject(transaction.error)
        for (const record of records) transaction.objectStore(STORE_NAME).delete(record.id)
        const replacementId = manifest.metadata.replacementIncidentId ?? manifest.metadata.grantedByIncidentId
        if (replacementId) transaction.objectStore(STORE_NAME).delete('use:' + replacementId)
      })
      removed++
    }
    return removed
  } finally { database.close() }
}

export const recordingEvidenceRepository: RecordingEvidenceRepository = {
  createCapture: createRecordingCapture,
  listSummaries: listRecordingEvidenceSummaries,
}

async function getKey(database: IDBDatabase): Promise<CryptoKey> {
  let current = keyTasks.get(database.name)
  if (!current) {
    const task = (async () => {
      const record = await read<{ key: CryptoKey }>(database, KEY_ID)
      if (record) return record.key
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await committedWrite(database, { id: KEY_ID, key }, true)
      return key
    })()
    current = task
    keyTasks.set(database.name, task)
  }
  try {
    return await current
  } finally {
    if (keyTasks.get(database.name) === current) keyTasks.delete(database.name)
  }
}

function additionalData(record: Pick<EncryptedCaptureRecord, 'id' | 'captureId' | 'ticketId' | 'deviceId' | 'sequence'>): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify([
    record.id, record.captureId, record.ticketId, record.deviceId, record.sequence,
  ]))
}

async function encryptRecord(metadata: RecordingCaptureMetadata, sequence: number, bytes: ArrayBuffer, key: CryptoKey): Promise<EncryptedCaptureRecord> {
  const identity = {
    id: `${metadata.captureId}:${sequence}`, captureId: metadata.captureId,
    ticketId: metadata.ticketId, deviceId: metadata.deviceId, sequence,
  }
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(identity) }, key, bytes,
  )
  return { ...identity, iv: iv.buffer, ciphertext }
}

function encodeManifest(manifest: CaptureManifest): ArrayBuffer {
  return new TextEncoder().encode(JSON.stringify(manifest)).buffer
}

export async function createRecordingCapture(metadata: RecordingCaptureMetadata): Promise<RecordingCaptureWriter> {
  if (!metadata.captureId || !metadata.ticketId || !metadata.deviceId || !metadata.questionId ||
    !Number.isFinite(Date.parse(metadata.startedAtUtc)) || metadata.mimeType !== 'audio/webm') {
    throw new Error('Thông tin bản ghi âm không hợp lệ.')
  }
  // Keep scope immutable even if the caller changes its current question during a pending write.
  const scope = Object.freeze({ ...metadata })
  const attempt = currentAttemptScope()
  const database = await openDatabase(attempt)
  try {
    const key = await getKey(database)
    const record = await encryptRecord(scope, -1, encodeManifest({ metadata: scope, state: 'RECORDING', chunkCount: 0 }), key)
    await committedWrite(database, record, true, undefined, scope.replacementIncidentId ?? scope.grantedByIncidentId)
  } finally {
    database.close()
  }

  const origin = performance.now()
  const captureStart = Date.parse(scope.startedAtUtc)
  let lastChunkAtUtc: string | undefined
  let nextSequence = 0
  let stopped = false
  let pending = Promise.resolve()
  const queue = (operation: () => Promise<void>) => {
    pending = pending.then(operation)
    // Mark rejection handled immediately; flush/stop still propagate the original failure.
    void pending.catch(() => undefined)
    return pending
  }
  return {
    metadata: scope,
    append(chunk) {
      if (stopped) return Promise.reject(new Error('Bản ghi đã dừng; không được ghi nối.'))
      if (!chunk.size) return pending
      const sequence = nextSequence++
      const capturedAtUtc = new Date(captureStart + performance.now() - origin).toISOString()
      return queue(async () => {
        const db = await openDatabase(attempt)
        try {
          const key = await getKey(db)
          const record = await encryptRecord(scope, sequence, await chunk.arrayBuffer(), key)
          const manifest = await encryptRecord(scope, -1, encodeManifest({ metadata: scope, state: 'RECORDING', lastChunkAtUtc: capturedAtUtc, chunkCount: sequence + 1 }), key)
          await committedWrite(db, record, true, manifest)
          lastChunkAtUtc = capturedAtUtc
        } finally { db.close() }
      })
    },
    flush: () => pending,
    preserveInterrupted() {
      stopped = true
      return queue(async () => {
        const db = await openDatabase(attempt)
        try {
          const key = await getKey(db)
          const record = await encryptRecord(scope, -1, encodeManifest({ metadata: scope, state: 'RECORDING', lastChunkAtUtc, chunkCount: nextSequence }), key)
          await committedWrite(db, record)
        } finally { db.close() }
      })
    },
    stop() {
      if (stopped) return pending
      stopped = true
      return queue(async () => {
        const db = await openDatabase(attempt)
        try {
          const key = await getKey(db)
          const record = await encryptRecord(scope, -1, encodeManifest({ metadata: scope, state: 'STOPPED', chunkCount: nextSequence }), key)
          await committedWrite(db, record)
        } finally { db.close() }
      })
    },
  }
}

export async function loadRecordingCaptures(ticketId: string, deviceId: string, onlyCaptureId?: string): Promise<RecoveredRecordingCapture[]> {
  const database = await openDatabase()
  try {
    const records = onlyCaptureId ? await readByIndex(database, 'byCaptureId', onlyCaptureId) : await new Promise<EncryptedCaptureRecord[]>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly')
      const request = transaction.objectStore(STORE_NAME).index('byTicketId').getAll(ticketId)
      request.onsuccess = () => resolve(request.result as EncryptedCaptureRecord[])
      request.onerror = () => reject(request.error)
      transaction.onabort = () => reject(transaction.error)
    })
    if (!records.length) return []
    const key = await getKey(database)
    const captures = new Map<string, EncryptedCaptureRecord[]>()
    for (const record of records) {
      if (record.deviceId !== deviceId || record.ticketId !== ticketId || record.id !== `${record.captureId}:${record.sequence}`) {
        throw new Error('Bản lưu ghi âm không khớp thiết bị hoặc vé thi. Vui lòng báo Giám thị.')
      }
      const group = captures.get(record.captureId) ?? []
      group.push(record)
      captures.set(record.captureId, group)
    }
    const recovered: RecoveredRecordingCapture[] = []
    for (const [captureId, group] of captures) {
      const sorted = group.sort((a, b) => a.sequence - b.sequence)
      const header = sorted.shift()
      if (!header || header.sequence !== -1) throw new Error('Bản lưu ghi âm thiếu thông tin đối chiếu.')
      const decrypt = (record: EncryptedCaptureRecord) => crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: record.iv, additionalData: additionalData(record) }, key, record.ciphertext,
      )
      const manifest = JSON.parse(new TextDecoder().decode(await decrypt(header))) as CaptureManifest
      if (!manifest.metadata || manifest.metadata.captureId !== captureId || manifest.metadata.ticketId !== ticketId ||
        manifest.metadata.deviceId !== deviceId || !['RECORDING', 'STOPPED'].includes(manifest.state) ||
        !Number.isSafeInteger(manifest.chunkCount) || manifest.chunkCount !== sorted.length) {
        throw new Error('Bản lưu ghi âm không còn nguyên vẹn. Vui lòng báo Giám thị.')
      }
      const chunks: ArrayBuffer[] = []
      for (let sequence = 0; sequence < sorted.length; sequence++) {
        const chunk = sorted[sequence]
        if (chunk.sequence !== sequence) throw new Error('Bản lưu ghi âm thiếu đoạn. Vui lòng báo Giám thị.')
        chunks.push(await decrypt(chunk))
      }
      recovered.push({ ...manifest, audio: new Blob(chunks, { type: manifest.metadata.mimeType }), persistedChunkCount: chunks.length })
    }
    return recovered
  } finally {
    database.close()
  }
}

/** Update only after validation or durable handoff. Keep the chunks for reconciliation. */
export async function markCaptureDisposition(captureId: string, disposition: 'HANDED_OFF' | 'INVALID') {
  const database = await openDatabase()
  try {
    const header = await read<EncryptedCaptureRecord>(database, captureId + ':-1')
    if (!header) throw new Error('Missing recording manifest')
    const key = await getKey(database)
    const manifest = await decryptManifest(header, key)
    await committedWrite(database, await encryptRecord(manifest.metadata, -1, encodeManifest({ ...manifest, disposition }), key))
  } finally { database.close() }
}

/** Called only after the ticket receipt is durable. Interrupted and unacknowledged evidence stays intact. */
export async function cleanHandedOffCaptures(ticketId: string, confirmedKeys: ReadonlySet<string>, scope?: string): Promise<void> {
  const database = await openDatabase(scope)
  try {
    const headers = (await readByIndex(database, 'bySequence', -1)).filter(record => record.ticketId === ticketId)
    if (!headers.length) return
    const key = await getKey(database)
    for (const header of headers) {
      const manifest = await decryptManifest(header, key)
      const m = manifest.metadata
      const answerKey = [ticketId, m.questionId, m.questionItemId ?? 'root', m.followUpIndex].join(':')
      if (manifest.disposition !== 'HANDED_OFF' || !confirmedKeys.has(answerKey)) continue
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error ?? new Error('Capture cleanup aborted'))
        const store = tx.objectStore(STORE_NAME)
        store.delete(header.id)
        for (let index = 0; index < manifest.chunkCount; index++) store.delete(m.captureId + ':' + index)
        const replacementId = m.replacementIncidentId ?? m.grantedByIncidentId
        if (replacementId) store.delete('use:' + replacementId)
      })
    }
  } finally { database.close() }
}
