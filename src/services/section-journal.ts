import type { StudentWorkstationTicket } from '../types/official-exam.types'
import type { RecoveryReport } from './api'
import { sha256HexAndBase64 } from '../utils/crypto'
import { getReceiptEncryptionKey, loadTicketTurnDrafts, loadTicketWritingDrafts, isUnconfirmedTake } from './offline-draft'
import { currentAttemptScope, scopedDatabaseName } from './storage-scope'

const store = 'deferred-parts'
interface Row {
  id: string
  revision: string
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}
interface Manifest {
  shift: string
  course: string | null
  startsAt: string
  pending: string[]
  manualTimes?: [string, string][]
  schedule: RecoveryReport['offlineSections']
}

function identity(ticket: StudentWorkstationTicket, deviceId: string, revision: string) {
  return new TextEncoder().encode(JSON.stringify([
    store, 1, ticket.id, ticket.studentId, ticket.shiftId, ticket.examSetId, ticket.sessionSetId,
    deviceId, ticket.deviceUnlockCount ?? 0, ticket.examStartedAt, revision,
  ]))
}

async function database<T>(action: (db: IDBDatabase) => Promise<T>, scope?: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(scopedDatabaseName('oral-exam-recovery', scope), 1)
    req.onupgradeneeded = () => req.result.createObjectStore(store, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try { return await action(db) } finally { db.close() }
}

function read(db: IDBDatabase, id: string) {
  return new Promise<Row | undefined>((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(id)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// A delayed ACK from an older renderer must not erase a later handoff.
async function commit(id: string, expected: string | undefined, scope: string, row?: Row) {
  await database(db => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('STALE_SECTION_JOURNAL'))
    const entries = tx.objectStore(store)
    const request = entries.get(id)
    request.onsuccess = () => {
      if (request.result?.revision !== expected) return tx.abort()
      if (row) entries.put(row)
      else entries.delete(id)
    }
  }), scope)
}

export async function restoreParts(ticket: StudentWorkstationTicket, deviceId: string, nowMs: number) {
  const scope = currentAttemptScope()
  const manualTimes = new Map<string, string>()
  const row = await database(db => read(db, ticket.id), scope)
  if (!row) return { pending: new Set<string>(), revision: undefined, manualTimes }
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: row.iv, additionalData: identity(ticket, deviceId, row.revision),
  }, await getReceiptEncryptionKey(scope), row.ciphertext)
  const saved: Manifest = JSON.parse(new TextDecoder().decode(data))
  const pending = new Set<string>()
  const times = new Map(saved.manualTimes)
  const states = [...(ticket.sectionStates ?? [])].sort((a, b) => a.sectionOrderIndex - b.sectionOrderIndex)
  let cursor: number | undefined
  for (const id of saved.pending) {
    const index = states.findIndex(s => s.sectionId === id)
    const section = states[index]
    if (!section) throw new Error('SECTION_NOT_FOUND')
    if (section.status === 'COMPLETED' || section.status === 'TIMED_OUT') continue
    // Never drop a sealed manual transition on restart, even if the server changed
    // the deadline. Only the backend may reconcile its timestamp or reject it.
    if (section.status !== 'IN_PROGRESS' && !(section.status === 'NOT_STARTED' && cursor === index)) break
    const manual = times.get(id)
    if (manual !== undefined) {
      if (!Number.isFinite(Date.parse(manual))) throw new Error('INVALID_OFFLINE_TIMESTAMP')
      manualTimes.set(id, manual)
    } else if (cursor === undefined && !times.size && (!section.deadlineUtc ||
        !(nowMs >= Date.parse(section.deadlineUtc)) ||
        !saved.schedule?.some(s => Date.parse(s.startsAt) === Date.parse(section.deadlineUtc!)))) break
    pending.add(id)
    cursor = index + 1
  }
  if (!pending.size) {
    await commit(ticket.id, row.revision, scope)
    return { pending, revision: undefined, manualTimes }
  }
  return { pending, revision: row.revision, manualTimes }
}

export async function persistParts(ticket: StudentWorkstationTicket, deviceId: string,
  pending: Set<string>, report: RecoveryReport | undefined, expected: string | undefined,
  manualTimes = new Map<string, string>()) {
  const scope = currentAttemptScope()
  if (!pending.size) {
    if (expected) await commit(ticket.id, expected, scope)
    return undefined
  }
  if (!deviceId || report?.ticketId !== ticket.id || !report.offlineSections?.length)
    throw new Error('OFFLINE_SCHEDULE_REQUIRED')
  const manifest: Manifest = {
    shift: ticket.shiftId, startsAt: ticket.startTime, course: ticket.courseCode ?? null,
    pending: [...pending], manualTimes: [...manualTimes].filter(([id]) => pending.has(id)),
    schedule: report.offlineSections.map(({ sectionId, startsAt, deadlineUtc }) =>
      ({ sectionId, startsAt, deadlineUtc })),
  }
  const revision = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: identity(ticket, deviceId, revision),
  }, await getReceiptEncryptionKey(scope), new TextEncoder().encode(JSON.stringify(manifest)))
  await commit(ticket.id, expected, scope, { id: ticket.id, revision, iv, ciphertext })
  return revision
}

// Store the student's explicit final confirmation independently of the section schedule.
export async function rememberFinal(ticket: StudentWorkstationTicket, deviceId: string, sectionId: string) {
  const scope = currentAttemptScope()
  if (!deviceId || !ticket.examStartedAt || (ticket.activeSectionId ?? '') !== sectionId) throw new Error('INVALID_FINAL_SCOPE')
  const id = 'final:' + ticket.id
  const previous = await readFinal(ticket, deviceId)
  if (previous) {
    if (previous.sectionId !== sectionId) throw new Error('STALE_FINAL_SCOPE')
    return previous
  }
  const revision = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: identity(ticket, deviceId, 'final:' + revision),
  }, await getReceiptEncryptionKey(scope), new TextEncoder().encode(sectionId))
  await commit(id, undefined, scope, { id, revision, iv, ciphertext })
  return { sectionId, revision }
}

export async function readFinal(ticket: StudentWorkstationTicket, deviceId: string) {
  const scope = currentAttemptScope()
  const row = await database(db => read(db, 'final:' + ticket.id), scope)
  if (!row) return
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: row.iv, additionalData: identity(ticket, deviceId, 'final:' + row.revision),
  }, await getReceiptEncryptionKey(scope), row.ciphertext)
  return { sectionId: new TextDecoder().decode(data), revision: row.revision }
}

export const finalRetryMs = 15_000

// Read back durable encrypted storage. A timer or an HTTP timeout alone never authorizes exit.
export async function verifyFinalDelivery(ticket: StudentWorkstationTicket, deviceId: string,
  revision: string, partsRevision?: string) {
  const scope = currentAttemptScope()
  const final = await readFinal(ticket, deviceId)
  if (!revision || !deviceId || final?.revision !== revision) throw new Error('FINAL_NOT_SAVED')
  if (partsRevision) {
    const row = await database(db => read(db, ticket.id), scope)
    if (row?.revision !== partsRevision) throw new Error('STALE_SECTION_JOURNAL')
    await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: row.iv, additionalData: identity(ticket, deviceId, row.revision),
    }, await getReceiptEncryptionKey(scope), row.ciphertext)
  }
  const [turns, essays] = await Promise.all([loadTicketTurnDrafts(ticket.id), loadTicketWritingDrafts(ticket.id)])
  for (const { audio, metadata } of turns) {
    if (isUnconfirmedTake(metadata) || !audio.size || !metadata.sha256 ||
        (await sha256HexAndBase64(audio)).hex !== metadata.sha256.toLowerCase()) throw new Error('INVALID_RECORDING')
  }
  for (const essay of essays) {
    if (!essay.sealedAt || !essay.contentHash ||
        (await sha256HexAndBase64(new Blob([essay.writtenAnswerText.trimEnd()]))).hex !== essay.contentHash.toLowerCase())
      throw new Error('INVALID_WRITING')
  }
  if (scope !== currentAttemptScope() || (await readFinal(ticket, deviceId))?.revision !== revision)
    throw new Error('STALE_FINAL_SCOPE')
}

export function hasDeferredWork(ticketId: string, scope?: string) {
  return database(async db => Boolean(await read(db, ticketId) || await read(db, 'final:' + ticketId)), scope)
}

export const clearFinal = (ticketId: string, revision: string) =>
  commit('final:' + ticketId, revision, currentAttemptScope())
