import { cleanHandedOffCaptures } from './recording-journal'
import { cleanReconciledBackups, getReceiptEncryptionKey, loadTicketTurnDrafts, loadTicketWritingDrafts } from './offline-draft'

const store = 'receipts'
const ttl = 7 * 86_400_000
type Receipt = { key: string; hash: string; submissionId: string } | { receivedAt: number; answerIds: string[] }
interface Row { id: string; ticketId: string; iv: ArrayBuffer; ciphertext: ArrayBuffer }

async function usingStore<T>(operation: (db: IDBDatabase, key: CryptoKey) => Promise<T>) {
  const key = await getReceiptEncryptionKey()
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('oral-exam-submission-receipts', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(store, { keyPath: 'id' }).createIndex('ticket', 'ticketId')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try { return await operation(db, key) } finally { db.close() }
}

function commit(db: IDBDatabase, operation: (target: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Receipt write aborted'))
    try { operation(tx.objectStore(store)) } catch (error) { tx.abort(); reject(error) }
  })
}

function aad(id: string, ticketId: string) {
  return new TextEncoder().encode(JSON.stringify([id, ticketId]))
}

async function append(db: IDBDatabase, key: CryptoKey, ticketId: string, receipt: Receipt) {
  const id = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(id, ticketId) }, key, new TextEncoder().encode(JSON.stringify(receipt)),
  )
  await commit(db, target => target.add({ id, ticketId, iv: iv.buffer, ciphertext }))
}

async function read(db: IDBDatabase, key: CryptoKey, ticketId?: string) {
  const rows = await new Promise<Row[]>((resolve, reject) => {
    const target = db.transaction(store, 'readonly').objectStore(store)
    const request = ticketId ? target.index('ticket').getAll(ticketId) : target.getAll()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  return Promise.all(rows.map(async row => {
    const payload = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: row.iv, additionalData: aad(row.id, row.ticketId) }, key, row.ciphertext,
    )
    return { id: row.id, receipt: JSON.parse(new TextDecoder().decode(payload)) as Receipt }
  }))
}

export async function recordAnswerReceipt(ticketId: string, key: string, hash: string, submissionId: string): Promise<void> {
  if (!ticketId || !key.startsWith(ticketId + ':') || !hash || !submissionId) throw new Error('Invalid answer receipt')
  await usingStore((db, encryptionKey) => append(db, encryptionKey, ticketId, { key, hash, submissionId }))
}

/** Only call after the server acknowledges submission. A submitted ticket alone cannot authorize deletion. */
export async function reconcileSubmission(ticketId: string, nowMs: number, unresolved: boolean): Promise<boolean> {
  if (unresolved || !ticketId || !Number.isFinite(nowMs) || nowMs <= 0) return false
  if ((await loadTicketTurnDrafts(ticketId)).length || (await loadTicketWritingDrafts(ticketId)).length) return false
  return usingStore(async (db, encryptionKey) => {
    const rows = await read(db, encryptionKey, ticketId)
    const confirmed = new Set<string>()
    const covered = new Set<string>()
    const answerIds = []
    for (const { id, receipt } of rows) {
      if ('answerIds' in receipt) {
        for (const answerId of receipt.answerIds) covered.add(answerId)
      } else {
        confirmed.add(receipt.key)
        answerIds.push(id)
      }
    }
    // A blocked cleanup must not start the expiry clock for the proof needed on retry.
    if (!await cleanReconciledBackups(ticketId, confirmed)) return false
    await cleanHandedOffCaptures(ticketId, confirmed)
    const uncovered = answerIds.filter(id => !covered.has(id))
    if (!rows.some(row => 'answerIds' in row.receipt) || uncovered.length) {
      await append(db, encryptionKey, ticketId, { receivedAt: nowMs, answerIds: uncovered })
    }
    return true
  })
}

/** Expire only receipts linked to a finalized submission. Clock must come from the server. */
export async function pruneSubmissionReceipts(nowMs: number): Promise<number> {
  if (!Number.isFinite(nowMs) || nowMs <= 0) return 0
  return usingStore(async (db, key) => {
    const expired = new Set<string>()
    for (const { id, receipt } of await read(db, key)) {
      if ('receivedAt' in receipt && nowMs >= receipt.receivedAt + ttl) {
        expired.add(id)
        for (const answerId of receipt.answerIds) expired.add(answerId)
      }
    }
    if (expired.size) await commit(db, target => { for (const id of expired) target.delete(id) })
    return expired.size
  })
}
