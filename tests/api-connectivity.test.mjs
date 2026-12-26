import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiClient } from '../node_modules/.tmp/test-dist/services/api.js'

test('API loss and recovery are visible even if Windows stays online', async t => {
  const changes = []
  const api = new ApiClient({ baseUrl: 'http://127.0.0.1:5093', onConnectivity: v => changes.push(v) })
  let rejectOld
  const stale = new Promise((_,reject) => { rejectOld = reject })
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ticketId:'ticket',shiftId:'shift',status:'IN_PROGRESS',serverNowUtc:new Date().toISOString()}))
  fetch.mock.mockImplementationOnce(() => stale)
  const first = api.getTicketState('ticket').catch(() => {})
  fetch.mock.mockImplementationOnce(async () => { throw new TypeError('offline') })
  await assert.rejects(api.getTicketState('ticket'))
  await api.getTicketState('ticket')
  rejectOld(new TypeError('stale'))
  await first
  assert.deepEqual(changes, [false,true])
})
