import type { ArchiveRequest, Proof } from '../../electron/archive-contract'
import { KeyedQueue } from './loss-prevention'
import { sha256HexAndBase64 } from '../utils/crypto'
import { hasDeferredWork } from './section-journal'
import { cleanHandedOffCaptures } from './recording-journal'
import type { SubmissionStatus } from '../types/official-exam.types'
import {
  buildTurnDraftKey, buildWritingDraftKey, cleanReconciledBackups,
  deleteTurnDraft, deleteWritingDraft, isUnconfirmedTake, getReceiptEncryptionKey, loadTicketTurnDrafts, loadTicketWritingDrafts,
} from './offline-draft'
import { currentAttemptScope, currentServerScope, normalizeAttemptScope, scopedDatabaseName, ticketScope } from './storage-scope'

const lifecycle = new KeyedQueue()
const store = 'receipts'
const receiptsDb = 'oral-exam-submission-receipts'
const ttl = 10 * 86_400_000
type Receipt = (Proof & { archived?: boolean }) | {
  receivedAt: number; answerIds: string[]; version?: string; studentId?: string; assignment?: string; storageNamespace?: string; expiryPrepared?: boolean
}
interface Row { id: string; ticketId: string; iv: ArrayBuffer; ciphertext: ArrayBuffer }

async function usingStore<T>(operation: (db: IDBDatabase, key: CryptoKey) => Promise<T>, scope = currentAttemptScope()) {
  const key = await getReceiptEncryptionKey(scope)
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(scopedDatabaseName(receiptsDb, scope), 1)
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
  // A replay after an interrupted commit must have the same receipt id.
  const id = 'key' in receipt
    ? (await sha256HexAndBase64(new Blob([JSON.stringify([ticketId, receipt.key, receipt.hash, receipt.submissionId])]))).hex
    : crypto.randomUUID()
  await putReceipt(db, key, ticketId, id, receipt)
}

async function putReceipt(db: IDBDatabase, key: CryptoKey, ticketId: string, id: string, receipt: Receipt) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad(id, ticketId) }, key, new TextEncoder().encode(JSON.stringify(receipt)),
  )
  await commit(db, target => target.put({ id, ticketId, iv: iv.buffer, ciphertext }))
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
    return { id: row.id, ticketId: row.ticketId, receipt: JSON.parse(new TextDecoder().decode(payload)) as Receipt }
  }))
}

async function archive(message: ArchiveRequest, scope = currentAttemptScope()) {
  if (!await window.kioskApi?.recoveryArchive?.(scope ? { ...message, recoveryNamespace: scope } : message)) {
    throw new Error('Không thể xác nhận bản sao bài làm. Vui lòng báo Giám thị.')
  }
}

// An acknowledged answer must survive independently of the active upload queue.
// Never remove the draft if either the encrypted file or the IndexedDB receipt failed.
export async function recordAnswerReceipt(ticketId: string, key: string, hash: string, submissionId: string,
  content: Blob | string): Promise<void> {
  const scope = currentAttemptScope()
  return lifecycle.run(ticketId, () => storeAnswer(ticketId, key, hash, submissionId, content, scope))
}

async function storeAnswer(ticketId: string, key: string, hash: string, submissionId: string,
  content: Blob | string, scope = currentAttemptScope()): Promise<void> {
  if (!ticketId || !key.startsWith(ticketId + ':') || !hash || !submissionId) throw new Error('Invalid answer receipt')
  const proof = { key, hash: hash.toLowerCase(), submissionId }
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content).buffer : await content.arrayBuffer()
  await archive({ action: 'save', ticket: ticketId, proof, bytes, kind: typeof content === 'string' ? 'WRITING' : 'AUDIO' }, scope)
  await usingStore((db, encryptionKey) => append(db, encryptionKey, ticketId, { ...proof, archived: true }), scope)
}

/** Read only the server's assignment. Unanswered generated prompts have no submission id. */
function requiredReceipts(ticketId: string, version: string, status: SubmissionStatus, expectedScope: string) {
  const scope = ticketScope(status.storageNamespace, ticketId)
  if (expectedScope && scope !== expectedScope) return null
  if (status.ticketId !== ticketId || status.examConfigVersion !== version ||
      !['SUBMITTED', 'AI_GRADED', 'AUDITED', 'LOCKED', 'PUBLISHED'].includes(status.status) ||
      !status.submittedAt || !Number.isFinite(Date.parse(status.submittedAt)) ||
      !Array.isArray(status.requiredAnswers) || !status.requiredAnswers.length) return null
  const ids = new Set<string>()
  const slots = new Set<string>()
  const records = new Map<string, { hash: string; submissionId: string }>()
  for (const row of status.requiredAnswers) {
    if (!row || typeof row.questionId !== 'string' || !row.questionId ||
        row.questionItemId != null && (typeof row.questionItemId !== 'string' || !row.questionItemId) ||
        !Number.isSafeInteger(row.followUpIndex) || row.followUpIndex < 0) return null
    const slot = buildTurnDraftKey(ticketId, row.questionId, row.followUpIndex, row.questionItemId)
    if (slots.has(slot)) return null
    slots.add(slot)
    if (row.submissionId != null) {
      if (typeof row.submissionId !== 'string' || !row.submissionId || ids.has(row.submissionId)) return null
      ids.add(row.submissionId)
    }
    // A blank root may not have a submission row. Missing evidence never
    // counts as a blank and must block finalization and retention cleanup.
    if (row.state === 'MISSING_EVIDENCE') return null
    if (row.state === 'UNANSWERED' && row.sha256 == null && row.answerKind == null) continue
    if (row.state === 'NOT_ATTEMPTED' && !row.sha256 && (row.submissionId || row.followUpIndex > 0)) continue
    if (row.state !== 'RECEIVED' || !row.submissionId || typeof row.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(row.sha256) || !['WRITING', 'AUDIO'].includes(row.answerKind)) return null
    const key = row.answerKind === 'WRITING' ? buildWritingDraftKey(ticketId, row.questionId, row.questionItemId) : slot
    if (records.has(key)) return null
    records.set(key, { hash: row.sha256.toLowerCase(), submissionId: row.submissionId })
  }
  return ids.size === status.totalSubmissions ? records : null
}

type Rows = Awaited<ReturnType<typeof read>>
type Remote = NonNullable<ReturnType<typeof requiredReceipts>>

async function assignmentDigest(remote: Remote) {
  const sorted = [...remote].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  return (await sha256HexAndBase64(new Blob([JSON.stringify(sorted)]))).hex
}

function inspect(rows: Rows, remote: Remote) {
  const proofs = new Map<string, Proof>()
  const covered = new Set<string>()
  const confirmed = new Set<string>()
  const answerIds = []
  let latest = 0
  for (const { id, receipt } of rows) {
    if ('answerIds' in receipt) {
      for (const answerId of receipt.answerIds) covered.add(answerId)
      latest = Math.max(latest, receipt.receivedAt)
    } else {
      const server = remote.get(receipt.key)
      if (!server || server.hash !== receipt.hash.toLowerCase() || server.submissionId !== receipt.submissionId) return null
      confirmed.add(receipt.key)
      if (receipt.archived) proofs.set(receipt.key, { key: receipt.key, ...server })
      answerIds.push(id)
    }
  }
  return { proofs: [...proofs.values()], confirmed, latest, answerIds, covered }
}

// Crash after Backend acceptance but before the local receipt committed. Only the exact
// accepted bytes can leave the queue. Never pick a different take or resubmit here.
async function recoverAccepted(ticketId: string, remote: Remote, scope: string) {
  const recover = async (key: string, body: Blob | string) => {
    const proof = remote.get(key)
    if (!proof) return false
    const hash = await sha256HexAndBase64(typeof body === 'string' ? new Blob([body]) : body)
    if (hash.hex !== proof.hash || currentAttemptScope() !== scope) return false
    await storeAnswer(ticketId, key, proof.hash, proof.submissionId, body, scope)
    return currentAttemptScope() === scope
  }
  for (const { metadata: m, audio } of await loadTicketTurnDrafts(ticketId)) {
    if (isUnconfirmedTake(m) || !await recover(m.draftKey, audio) || currentAttemptScope() !== scope) return false
    await deleteTurnDraft(m.draftKey, remote.get(m.draftKey)!.hash)
  }
  if (currentAttemptScope() !== scope) return false
  for (const draft of await loadTicketWritingDrafts(ticketId)) {
    const key = buildWritingDraftKey(ticketId, draft.questionId, draft.questionItemId)
    if (!await recover(key, draft.writtenAnswerText.trimEnd()) || currentAttemptScope() !== scope) return false
    await deleteWritingDraft(ticketId, draft.questionId, draft.questionItemId, remote.get(key)!.hash)
  }
  return true
}

export async function reconcileSubmission(ticketId: string, nowMs: number, unresolved: boolean,
  version: string | undefined, getStatus: () => Promise<SubmissionStatus>, studentId?: string): Promise<boolean> {
  if (unresolved || !ticketId || !Number.isFinite(nowMs) || nowMs <= 0 || !version) return false
  const scope = currentAttemptScope()
  const expected = currentServerScope()
  const remote = await getStatus().then(status => requiredReceipts(ticketId, version, status, expected)).catch(() => null)
  if (!remote) return false
  return lifecycle.run(ticketId, async () => scope === currentAttemptScope() && expected === currentServerScope() && finalize(ticketId, nowMs, version, studentId, remote, scope))
}

async function finalize(ticketId: string, nowMs: number, version: string, studentId: string | undefined, remote: Remote, scope: string) {
  if (!await recoverAccepted(ticketId, remote, scope) || scope !== currentAttemptScope()) return false
  return usingStore(async (db, encryptionKey) => {
    const rows = await read(db, encryptionKey, ticketId)
    const info = inspect(rows, remote)
    if (!info || !await cleanReconciledBackups(ticketId, info.confirmed, false, scope)) return false
    const { proofs, latest, answerIds, covered } = info
    const uncovered = answerIds.filter(id => !covered.has(id))
    const assignment = await assignmentDigest(remote)
    const bound = rows.map(row => row.receipt).filter(r => 'receivedAt' in r).filter(r => r.assignment)
    if (bound.some(r => (r.storageNamespace && r.storageNamespace !== currentServerScope()) || r.assignment !== assignment || r.studentId !== studentId || r.version !== version)) return false
    const fresh = !bound.length || uncovered.length > 0
    const receivedAt = fresh ? Math.floor(nowMs) : latest
    // Persist the same timestamp across a crash between the two stores.
    if (fresh) await append(db, encryptionKey, ticketId, { receivedAt, version, studentId, assignment, storageNamespace: currentServerScope(), answerIds: uncovered })
    if (proofs.length) await archive({ action: 'finalize', ticket: ticketId, proofs, version, receivedAt, now: receivedAt }, scope)
    return scope === currentAttemptScope()
  }, scope)
}

interface RetentionSession {
  studentId: string
  getStatus: (ticket: string) => Promise<SubmissionStatus>
}

/** A new login supplies server time. Only query this student's own tickets. */
export async function pruneSubmissionReceipts(nowMs: number, session: RetentionSession): Promise<number> {
  if (!Number.isSafeInteger(nowMs) || nowMs <= 0 || !session?.studentId) return 0
  // A later login may be for a different exam. Inspect existing stores without
  // changing the active attempt or creating stores for unrelated tickets.
  const scopes = new Set([currentAttemptScope()])
  if (typeof indexedDB.databases === 'function') {
    for (const { name } of await indexedDB.databases()) {
      if (name === receiptsDb) scopes.add('')
      else if (name?.startsWith(receiptsDb + '-')) {
        const suffix = name.slice(receiptsDb.length + 1)
        try { if (normalizeAttemptScope(suffix) === suffix) scopes.add(suffix) } catch { /* Ignore unrelated databases. */ }
      }
    }
  }
  let removed = 0
  for (const scope of scopes) removed += await pruneAttempt(nowMs, session, scope)
  return removed
}

async function pruneAttempt(nowMs: number, session: RetentionSession, scope: string) {
  return usingStore(async (db, key) => {
    let removed = 0
    const rows = await read(db, key)
    for (const ticketId of new Set(rows.map(row => row.ticketId))) {
      const group = rows.filter(row => row.ticketId === ticketId)
      const final = group.map(row => row.receipt).filter(r => 'receivedAt' in r)
        .sort((a,b) => b.receivedAt - a.receivedAt)[0]
      if (!final?.version || final.studentId !== session.studentId || nowMs < final.receivedAt + ttl) continue
      const version = final.version
      const remote = await session.getStatus(ticketId)
        .then(status => requiredReceipts(ticketId, version, status, final.storageNamespace || (scope.includes('-') ? scope : ''))).catch(() => null)
      if (!remote || !final.assignment || final.assignment !== await assignmentDigest(remote)) continue
      removed += await lifecycle.run(ticketId, async () => {
        const current = await read(db, key, ticketId)
        const info = inspect(current, remote)
        if (!info || info.latest !== final.receivedAt || info.answerIds.some(id => !info.covered.has(id)) ||
            await hasDeferredWork(ticketId, scope) || !await cleanReconciledBackups(ticketId, info.confirmed, false, scope)) return 0
        if (info.proofs.length) {
          const latest = current.find(row => 'receivedAt' in row.receipt &&
            row.receipt.receivedAt === final.receivedAt && row.receipt.assignment === final.assignment &&
            row.receipt.studentId === session.studentId && row.receipt.version === version)
          if (!latest || !('receivedAt' in latest.receipt)) return 0
          const request = { ticket: ticketId, proofs: info.proofs, version, receivedAt: final.receivedAt, now: nowMs }
          // Stage the verified folder, then persist authorization before deleting any file.
          // After a crash an absent folder alone is never proof of a completed cleanup.
          if (!latest.receipt.expiryPrepared) {
            await archive({ ...request, action: 'prepare-expiry' }, scope)
            await putReceipt(db, key, ticketId, latest.id, { ...latest.receipt, expiryPrepared: true })
          }
          await archive({ ...request, action: 'expire' }, scope)
        }
        if (!await cleanReconciledBackups(ticketId, info.confirmed, true, scope)) return 0
        await cleanHandedOffCaptures(ticketId, info.confirmed, scope)
        await commit(db, target => { for (const row of current) target.delete(row.id) })
        return current.length
      }).catch(() => 0)
    }
    return removed
  }, scope)
}
