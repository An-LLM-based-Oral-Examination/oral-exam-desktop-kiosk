import type { StudentWorkstationTicket } from '../types/official-exam.types'

// The server namespace identifies the ticket + shift. Legacy encrypted data must
// continue to use its original IndexedDB key store and archive AAD, in place.
const guid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const serverName = new RegExp('^' + guid + '(?:_' + guid + ')?$', 'i')
const legacyName = /^[a-f0-9]{32}$/i
let attemptNamespace = ''
let serverNamespace = ''

export function currentAttemptScope() { return attemptNamespace }
export function currentServerScope() { return serverNamespace }

export function normalizeAttemptScope(value: unknown): string {
  if (value == null) return ''
  if (typeof value !== 'string' || (!serverName.test(value) && !legacyName.test(value))) throw new Error('Invalid exam attempt')
  return value.toLowerCase()
}

export function ticketScope(value: unknown, ticket: string, shift?: string): string {
  const name = normalizeAttemptScope(value)
  if (!name) return ''
  const [id, session] = name.split('_')
  if (!serverName.test(name) || id !== ticket.toLowerCase() ||
      (shift !== undefined && (session ?? '00000000-0000-0000-0000-000000000000') !== shift.toLowerCase())) {
    throw new Error('Exam attempt mismatch')
  }
  return name
}

export function setExamAttemptStorageScope(namespace?: string | null): void {
  attemptNamespace = normalizeAttemptScope(namespace)
  serverNamespace = serverName.test(attemptNamespace) ? attemptNamespace : ''
}

export function scopedDatabaseName(base: string, scope = attemptNamespace): string {
  return scope ? base + '-' + scope : base
}

// Only inspect existing indexes. Never copy keys or decrypt unrelated answers.
const journals: Record<string, string[]> = {
  'oral-exam-desktop-kiosk': ['encrypted-turn-drafts', 'encrypted-writing-drafts', 'encrypted-media-cache', 'pending-anti-cheat-logs'],
  'oral-exam-recording-journal': ['records'],
  'oral-exam-recovery': ['deferred-parts'],
  'oral-exam-submission-receipts': ['receipts'],
}

async function hasTicket(name: string, stores: string[], ticket: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name)
    req.onupgradeneeded = () => req.transaction?.abort()
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    for (const store of stores) {
      if (!db.objectStoreNames.contains(store)) continue
      const keys = store === 'deferred-parts' ? [ticket, 'final:' + ticket] : [ticket]
      for (const key of keys) {
        const target = db.transaction(store).objectStore(store)
        const request = store === 'deferred-parts' ? target.getKey(key)
          : target.index(store === 'receipts' ? 'ticket' : 'byTicketId').getKey(key)
        if (await new Promise<boolean>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result !== undefined)
          request.onerror = () => reject(request.error)
        })) return true
      }
    }
    return false
  } finally { db.close() }
}

type Attempt = Pick<StudentWorkstationTicket, 'id' | 'shiftId' | 'storageNamespace' | 'examStartedAt'>
export async function activateTicketStorage(ticket: Attempt) {
  const scope = normalizeAttemptScope(ticket.storageNamespace)
  if (!serverName.test(scope)) return setExamAttemptStorageScope(ticket.storageNamespace)
  ticketScope(scope, ticket.id, ticket.shiftId)
  const matches = new Set<string>()
  if (ticket.examStartedAt) {
    const existing = await indexedDB.databases()
    for (const { name } of existing) {
      if (!name) continue
      for (const [base, stores] of Object.entries(journals)) {
        if (name !== base && !name.startsWith(base + '-')) continue
        const suffix = name.slice(base.length + 1)
        if (suffix && suffix !== scope && !legacyName.test(suffix)) continue
        if (!matches.has(suffix) && await hasTicket(name, stores, ticket.id)) matches.add(suffix)
      }
    }
  }
  if (!matches.has(scope) && matches.size > 1) throw new Error('Không thể xác định bài thi. Vui lòng báo Giám thị.')
  attemptNamespace = matches.has(scope) ? scope : matches.values().next().value ?? scope
  serverNamespace = scope
}
