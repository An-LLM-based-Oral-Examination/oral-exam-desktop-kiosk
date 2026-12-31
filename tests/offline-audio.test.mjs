import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiClient, ApiProblemError } from '../node_modules/.tmp/test-dist/services/api.js'
import { OfflineAudio, mayPlayOffline } from '../node_modules/.tmp/test-dist/services/offline-audio.js'

// Node 22 does not provide the Chromium Web Locks API.
if (!navigator.locks) {
  let job = Promise.resolve()
  Object.defineProperty(navigator, 'locks', { value: {
    request: (_name, run) => {
      const result = job.then(run)
      job = result.catch(() => {})
      return result
    },
  } })
}

function fixture() {
  let data = null
  const calls = []
  const store = async value => {
    if (value !== undefined) data = value
    return data
  }
  const api = {
    async syncOfflineAudio(ticketId, leaseId, plays) {
      assert.equal(JSON.parse(data).leaseId, leaseId, 'reserve after durable identifier')
      calls.push({ ticketId, leaseId, plays })
      const audioPlayCount = plays[0]?.audioPlayCount ?? 0
      return { ticketId, leaseId, slots: [{ slotId: 'slot', maxAudioPlays: 2, audioPlayCount, remainingAudioPlays: 2 - audioPlayCount }] }
    },
  }
  const open = (device = 'device') => new OfflineAudio('ticket', device, api, undefined, store)
  return { store, api, calls, open }
}

test('shared audio: two offline plays survive reload, retry after lost response sends same absolute count', async () => {
  const { open, api, calls } = fixture()
  const first = open()
  await first.sync()
  assert.equal((await first.consume('slot', 2)).remainingAudioPlays, 1)
  const second = open()
  assert.equal((await second.consume('slot', 2)).remainingAudioPlays, 0)
  assert.equal(calls.length, 1)
  const post = api.syncOfflineAudio
  api.syncOfflineAudio = async (...args) => { await post(...args); throw new TypeError('offline') }
  await assert.rejects(second.sync(), /offline/)
  api.syncOfflineAudio = post
  await second.sync()
  await second.sync()
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[1], calls[2])
  assert.deepEqual(calls[2].plays, [{ slotId: 'slot', audioPlayCount: 2 }])
  assert.equal(calls[0].leaseId, calls[2].leaseId)
  await assert.rejects(open().consume('slot', 2), error => error.problem.errorCode === 'AUDIO_PLAY_LIMIT_EXCEEDED')
  await assert.rejects(open('other').consume('slot', 2), /device/)
})

test('shared audio: no play on failed storage, stale task or unavailable permission', async () => {
  const { store, api, open } = fixture()
  const q = open()
  assert.equal(await q.consume('slot', 2), null)
  await q.sync()
  assert.equal(await q.consume('unreserved', 2), null)
  await assert.rejects(q.consume('slot', 2, 0, () => false), { name: 'AbortError' })
  const broken = new OfflineAudio('ticket', 'device', api, undefined, async value => {
    if (value !== undefined) throw new Error('disk full')
    return store()
  })
  await assert.rejects(broken.consume('slot', 2), /disk full/)
  assert.equal((await q.consume('slot', 2)).remainingAudioPlays, 1)
  api.syncOfflineAudio = async () => { throw new ApiProblemError({ errorCode: 'DEVICE_MISMATCH' }, 403) }
  await assert.rejects(q.sync())
  await assert.rejects(q.consume('slot', 2), { status: 403 })
})

test('shared audio: a response for play one never resets play two', async () => {
  const { api, open, calls } = fixture()
  const q = open()
  await q.sync()
  await q.consume('slot', 2)
  const { promise, resolve } = Promise.withResolvers()
  const start = Promise.withResolvers()
  const post = api.syncOfflineAudio
  api.syncOfflineAudio = async (...args) => { start.resolve(); await promise; return post(...args) }
  const syncing = q.sync()
  await start.promise
  await open().consume('slot', 2)
  resolve()
  await syncing
  await assert.rejects(q.consume('slot', 2))
  await q.sync()
  assert.equal(calls.at(-1).plays[0].audioPlayCount, 2)
})

test('shared audio: never accept mismatched server lease or corrupt counters', async () => {
  const { api, open } = fixture()
  const q = open()
  const original = api.syncOfflineAudio
  api.syncOfflineAudio = async (...args) => ({ ...await original(...args), ticketId: 'other' })
  await assert.rejects(q.sync(), /permission/)
  api.syncOfflineAudio = async (...args) => {
    const response = await original(...args)
    response.slots[0].remainingAudioPlays = 5
    return response
  }
  await assert.rejects(q.sync(), /counter/)
  assert.equal(await q.consume('slot', 2), null)
})

test('shared audio: offline use is limited to the current section, timer, slot and active ticket', () => {
  const deadlineUtc = new Date(10000).toISOString()
  const question = { structureSlotId: 'slot', sectionId: 'part' }
  const ticket = { status: 'IN_PROGRESS', examDeadlineUtc: deadlineUtc, activeSectionId: 'part',
    sections: [{ sectionId: 'part', hasStrictSlotTimers: false }],
    sectionStates: [{ sectionId: 'part', status: 'IN_PROGRESS', deadlineUtc }] }
  assert.equal(mayPlayOffline(ticket, question, 'slot', 9999), true)
  assert.equal(mayPlayOffline(ticket, question, 'slot', 10000), false)
  assert.equal(mayPlayOffline(ticket, { ...question, sectionId: 'next' }, 'slot', 5000), false)
  assert.equal(mayPlayOffline({ ...ticket, resumeState: 'HOLD' }, question, 'slot', 5000), false)
  ticket.sections[0].hasStrictSlotTimers = true
  assert.equal(mayPlayOffline(ticket, question, 'slot', 5000), false)
  ticket.activeSlotId = 'slot'
  ticket.slotStates = [{ slotId: 'slot', sectionId: 'part', status: 'IN_PROGRESS', deadlineUtc }]
  assert.equal(mayPlayOffline(ticket, question, 'slot', 5000), true)
})

test('shared audio: client posts the bound session and high water marks to Backend', async t => {
  const client = new ApiClient({ baseUrl: 'https://example.invalid' })
  client.setDeviceId('device-id-123456789')
  client.setKioskSessionToken('local-session')
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /official-exams\/tickets\/t1\/offline-audio$/)
    assert.equal(init.method, 'POST')
    assert.equal(new Headers(init.headers).get('X-Kiosk-Session-Token'), 'local-session')
    assert.equal(new Headers(init.headers).get('X-Device-Id'), 'device-id-123456789')
    assert.deepEqual(JSON.parse(init.body), { leaseId: 'lease', plays: [{ slotId: 'slot', audioPlayCount: 2 }] })
    return Response.json({ ticketId: 't1', leaseId: 'lease', slots: [] })
  }
  assert.equal((await client.syncOfflineAudio('t1', 'lease', [{ slotId: 'slot', audioPlayCount: 2 }])).ticketId, 't1')
})
