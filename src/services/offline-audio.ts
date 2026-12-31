import { ApiProblemError, type ApiClient } from './api'
import { accessTicketCache } from './offline-draft'
import { currentAttemptScope } from './storage-scope'
import type { OfflineAudioCounter, OfflineAudioResponse, StudentWorkstationTicket, WorkstationExamQuestion } from '../types/official-exam.types'
import { getActiveSectionState, isStrictSlotTimersSection, recordingDeadline } from '../utils/section-runtime'

type Lease = OfflineAudioResponse & { deviceId: string; acknowledged: Record<string, number> }
type Store = (value?: string) => Promise<string | null>

function validate(response: OfflineAudioResponse, ticketId: string, leaseId: string) {
  if (!leaseId || response?.ticketId !== ticketId || response.leaseId !== leaseId || !Array.isArray(response.slots)) {
    throw new Error('Invalid listening permission')
  }
  const seen = new Set<string>()
  for (const { slotId, audioPlayCount, maxAudioPlays, remainingAudioPlays } of response.slots) {
    if (!slotId || seen.has(slotId) || !Number.isSafeInteger(maxAudioPlays) || !Number.isSafeInteger(audioPlayCount) ||
        audioPlayCount < 0 || audioPlayCount > maxAudioPlays || remainingAudioPlays !== maxAudioPlays - audioPlayCount) {
      throw new Error('Invalid listening counter')
    }
    seen.add(slotId)
  }
}

// A permit can cover future parts; the exam clock still controls when it may be used.
export function mayPlayOffline(ticket: StudentWorkstationTicket, question: WorkstationExamQuestion, slotId: string, now: number) {
  const section = getActiveSectionState(ticket)
  const slot = ticket.slotStates?.find(s => s.slotId === slotId)
  const sectionId = question.sectionId ?? slot?.sectionId
  const deadline = recordingDeadline(ticket, sectionId, slotId)
  return ticket.status === 'IN_PROGRESS' && !ticket.isSuspended && !ticket.isKioskLocked &&
    (!ticket.resumeState || ticket.resumeState === 'ACTIVE') && deadline != null && now < deadline &&
    !!section && section.status === 'IN_PROGRESS' && section.sectionId === sectionId &&
    question.structureSlotId === slotId && (!slot || (slot.sectionId === sectionId && !slot.completedAt &&
      (slot.status === 'IN_PROGRESS' || slot.status === 'NOT_STARTED'))) &&
    (!isStrictSlotTimersSection(ticket) || (ticket.activeSlotId === slotId && slot?.status === 'IN_PROGRESS'))
}

// Serialize encrypted read-modify-write across renderer instances. Never wait for
// the network inside this lock: an offline play must not stall behind a sync.
export class OfflineAudio {
  private readonly scope = currentAttemptScope()
  private readonly store: Store
  private inFlight?: Promise<void>
  private flushAgain = false
  private denied?: ApiProblemError
  private readonly ticketId: string
  private readonly deviceId: string
  private readonly api: Pick<ApiClient, 'syncOfflineAudio'>
  private readonly onChange: (slots: OfflineAudioCounter[]) => void

  constructor(ticketId: string, deviceId: string, api: Pick<ApiClient, 'syncOfflineAudio'>,
    onChange: (slots: OfflineAudioCounter[]) => void = () => {}, store?: Store) {
    this.ticketId = ticketId
    this.deviceId = deviceId
    this.api = api
    this.onChange = onChange
    this.store = store ?? (value => accessTicketCache(ticketId, 'slot-audio-v1', null, value, this.scope))
  }

  private locked<T>(run: (lease: Lease | null) => Promise<T>) {
    return navigator.locks.request('exam-audio:' + this.scope + ':' + this.ticketId, async () => {
      if (!this.deviceId || currentAttemptScope() !== this.scope) throw new Error('Listening session changed')
      const raw = await this.store()
      if (raw === null) return run(null)
      const lease: Lease = JSON.parse(raw)
      validate(lease, this.ticketId, lease.leaseId)
      if (lease.deviceId !== this.deviceId) throw new Error('Listening device changed')
      return run(lease)
    })
  }

  private async save(lease: Lease) {
    await this.store(JSON.stringify(lease))
    this.onChange(lease.slots)
  }

  async restore() {
    await this.locked(async lease => { if (lease) this.onChange(lease.slots) })
  }

  sync(): Promise<void> {
    if (!this.inFlight) {
      this.inFlight = this.reconcile().then(async () => {
        // A final play can be committed while a previous upload awaits its receipt.
        while (this.flushAgain) {
          this.flushAgain = false
          await this.reconcile()
        }
      }).finally(() => { this.inFlight = undefined; this.flushAgain = false })
    } else {
      this.flushAgain = true
    }
    return this.inFlight
  }

  private async reconcile() {
    const snapshot = await this.locked(async lease => {
      if (lease) {
        this.onChange(lease.slots)
        return lease
      }
      // Persist the opaque identifier before the first request, including lost-response retries.
      const initial: Lease = { ticketId: this.ticketId, deviceId: this.deviceId,
        leaseId: crypto.randomUUID(), slots: [], acknowledged: {} }
      await this.save(initial)
      return initial
    })
    const plays = snapshot.slots.filter(s => s.audioPlayCount > snapshot.acknowledged[s.slotId])
      .map(({ slotId, audioPlayCount }) => ({ slotId, audioPlayCount }))
    if (!plays.length && snapshot.slots.length && !this.denied) return
    if (navigator.onLine === false || currentAttemptScope() !== this.scope) return
    let response: OfflineAudioResponse
    try {
      response = await this.api.syncOfflineAudio(this.ticketId, snapshot.leaseId, plays)
    } catch (error) {
      if (error instanceof ApiProblemError && [401, 403, 409, 423, 426].includes(error.status)) this.denied = error
      throw error
    }
    validate(response, this.ticketId, snapshot.leaseId)
    await this.locked(async latest => {
      if (!latest || latest.leaseId !== snapshot.leaseId) throw new Error('Listening session changed')
      // A play can commit while this request is in flight. Never roll the local count back.
      const acknowledged = { ...latest.acknowledged }
      const slots = response.slots.map(server => {
        const local = latest.slots.find(s => s.slotId === server.slotId)
        if (local && local.maxAudioPlays !== server.maxAudioPlays) throw new Error('Listening limit changed')
        acknowledged[server.slotId] = Math.max(server.audioPlayCount, acknowledged[server.slotId] ?? 0)
        return local && local.audioPlayCount > server.audioPlayCount ? local : server
      })
      if (latest.slots.some(s => !slots.some(row => row.slotId === s.slotId))) throw new Error('Missing listening counter')
      await this.save({ ...latest, slots, acknowledged })
      this.denied = undefined
    })
  }

  async consume(slotId: string, expectedMax: number, serverCount = 0, isCurrent = () => true) {
    const debit = () => this.locked(async lease => {
      if (this.denied) throw this.denied
      const slot = lease?.slots.find(s => s.slotId === slotId)
      if (!lease || !slot) return null // Only the authenticated online endpoint may authorize an unreserved slot.
      if (!isCurrent()) throw new DOMException('Playback scope changed', 'AbortError')
      if (slot.maxAudioPlays !== expectedMax || !Number.isSafeInteger(serverCount)) throw new Error('Listening limit changed')
      const count = Math.max(serverCount, slot.audioPlayCount)
      if (count >= expectedMax) throw new ApiProblemError({ errorCode: 'AUDIO_PLAY_LIMIT_EXCEEDED' }, 409)
      const counter = { ...slot, audioPlayCount: count + 1, remainingAudioPlays: expectedMax - count - 1 }
      await this.save({ ...lease, slots: lease.slots.map(s => s.slotId === slotId ? counter : s) })
      return { ...counter, ticketId: this.ticketId, lastAudioPlayedAt: new Date().toISOString() }
    })
    const pending = this.inFlight
    const counter = await debit()
    if (counter || !pending) return counter
    // The first play raced the reservation. Re-read its committed allowance, outside
    // the IDB lock, instead of immediately attempting the incompatible legacy route.
    await pending.catch(() => undefined)
    return debit()
  }
}
