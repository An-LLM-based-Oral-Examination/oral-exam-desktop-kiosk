import type { StudentWorkstationTicket } from '../types/official-exam.types'
import type { RecoveryReport } from './api'
import { getReceiptEncryptionKey } from './offline-draft'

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
  schedule: RecoveryReport['offlineSections']
}

function identity(ticket: StudentWorkstationTicket, deviceId: string, revision: string) {
  return new TextEncoder().encode(JSON.stringify([
    store, 1, ticket.id, ticket.studentId, ticket.shiftId, ticket.examSetId, ticket.sessionSetId,
    deviceId, ticket.deviceUnlockCount ?? 0, ticket.examStartedAt, revision,
  ]))
}

async function database<T>(action: (db: IDBDatabase) => Promise<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('oral-exam-recovery', 1)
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
async function commit(id: string, expected: string | undefined, row?: Row) {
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
  }))
}

export async function restoreParts(ticket: StudentWorkstationTicket, deviceId: string, nowMs: number) {
  const row = await database(db => read(db, ticket.id))
  if (!row) return { pending: new Set<string>(), revision: undefined }
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: row.iv, additionalData: identity(ticket, deviceId, row.revision),
  }, await getReceiptEncryptionKey(), row.ciphertext)
  const saved: Manifest = JSON.parse(new TextDecoder().decode(data))
  const pending = new Set<string>()
  for (const id of saved.pending) {
    const section = ticket.sectionStates?.find(s => s.sectionId === id)
    if (!section) throw new Error('SECTION_NOT_FOUND')
    // Fresh server state takes priority, including reschedules or extended deadlines.
    if (section.status === 'COMPLETED' || section.status === 'TIMED_OUT') continue
    if (section.status !== 'IN_PROGRESS' || !section.deadlineUtc ||
        !(nowMs >= Date.parse(section.deadlineUtc)) ||
        !saved.schedule?.some(s => Date.parse(s.startsAt) === Date.parse(section.deadlineUtc!))) continue
    pending.add(id)
  }
  if (!pending.size) {
    await commit(ticket.id, row.revision)
    return { pending, revision: undefined }
  }
  return { pending, revision: row.revision }
}

export async function persistParts(ticket: StudentWorkstationTicket, deviceId: string,
  pending: Set<string>, report: RecoveryReport | undefined, expected: string | undefined) {
  if (!pending.size) {
    if (expected) await commit(ticket.id, expected)
    return undefined
  }
  if (!deviceId || report?.ticketId !== ticket.id || !report.offlineSections?.length)
    throw new Error('OFFLINE_SCHEDULE_REQUIRED')
  const manifest: Manifest = {
    shift: ticket.shiftId, startsAt: ticket.startTime, course: ticket.courseCode ?? null,
    pending: [...pending], schedule: report.offlineSections.map(({ sectionId, startsAt, deadlineUtc }) =>
      ({ sectionId, startsAt, deadlineUtc })),
  }
  const revision = crypto.randomUUID()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv, additionalData: identity(ticket, deviceId, revision),
  }, await getReceiptEncryptionKey(), new TextEncoder().encode(JSON.stringify(manifest)))
  await commit(ticket.id, expected, { id: ticket.id, revision, iv, ciphertext })
  return revision
}

// Store the student's explicit final confirmation independently of the section schedule.
export async function rememberFinal(ticket: StudentWorkstationTicket, deviceId: string, sectionId: string) {
  if (!deviceId || !ticket.examStartedAt || ticket.activeSectionId !== sectionId) throw new Error('INVALID_FINAL_SCOPE')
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
  }, await getReceiptEncryptionKey(), new TextEncoder().encode(sectionId))
  await commit(id, undefined, { id, revision, iv, ciphertext })
  return { sectionId, revision }
}

export async function readFinal(ticket: StudentWorkstationTicket, deviceId: string) {
  const row = await database(db => read(db, 'final:' + ticket.id))
  if (!row) return
  const data = await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: row.iv, additionalData: identity(ticket, deviceId, 'final:' + row.revision),
  }, await getReceiptEncryptionKey(), row.ciphertext)
  return { sectionId: new TextDecoder().decode(data), revision: row.revision }
}

export const clearFinal = (ticketId: string, revision: string) => commit('final:' + ticketId, revision)
