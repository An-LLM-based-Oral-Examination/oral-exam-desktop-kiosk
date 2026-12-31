import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

// Real Chromium playback, Web Locks and IndexedDB. Only the Electron download
// bridge and the HTTP quota endpoint are simulated. No student audio is used.
const server = await createServer({
  configFile: false,
  esbuild: { jsx: 'automatic' },
  plugins: [{
    name: 'react-test',
    resolveId(id) { if (id === '/test-react.js') return id },
    load(id) {
      if (id === '/test-react.js') return 'export {createElement} from "react"; export {createRoot} from "react-dom/client"'
    },
  }],
  server: { host: '127.0.0.1', port: 0, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const context = await browser.newContext()
  const page = await context.newPage()
  const url = server.resolvedUrls.local[0]
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }))
  const setup = async () => {
    await page.goto(url)
    await page.evaluate(async () => {
      const { OfflineAudio } = await import('/src/services/offline-audio.ts')
      const media = await import('/src/services/media-cache.ts')
      const { QuestionStimulusPanel } = await import('/src/components/QuestionStimulusPanel.tsx')
      const { createElement, createRoot } = await import('/test-react.js')
      const root = createRoot(document.querySelector('main'))
      const api = { async syncOfflineAudio(ticketId, leaseId, plays) {
        if (!navigator.onLine) throw Error('Offline')
        const count = plays[0]?.audioPlayCount ?? 0
        window.calls.push({leaseId, count})
        return { ticketId, leaseId, slots: [{slotId:'slot', audioPlayCount:count, maxAudioPlays:2, remainingAudioPlays:2-count}] }
      } }
      window.calls = []
      window.media = media
      window.makeQuota = device => new OfflineAudio('ticket', device, api)
      window.quota = window.makeQuota('device')
      window.mount = left => root.render(createElement(QuestionStimulusPanel, {
        audioObjectKey:'clip', maxPlays:2, remainingPlays:left, submittedItemIds:new Set(),
        onPlayMedia:key => media.createCachedMediaObjectUrl('ticket', key),
        onCommitMediaPlay:async () => {
          const result = await window.quota.consume('slot', 2)
          if (!result) throw Error('Missing lease')
          window.mount(result.remainingAudioPlays)
        },
      }))
      window.ends = 0
      const original = Audio.prototype.play
      Audio.prototype.play = function () {
        this.addEventListener('ended', () => window.ends++, {once:true})
        return original.call(this)
      }
    })
  }
  await setup()
  const lease = await page.evaluate(async () => {
    // Silent PCM clip, 250 ms.
    const bytes = new ArrayBuffer(8044)
    const view = new DataView(bytes)
    for (const [offset, tag] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) new Uint8Array(bytes,offset,tag.length).set(new TextEncoder().encode(tag))
    for (const [offset,value] of [[4,8036],[16,16],[24,16000],[28,32000],[40,8000]]) view.setUint32(offset,value,true)
    for (const [offset,value] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(offset,value,true)
    const downloads = []
    window.kioskApi = { downloadMediaFromR2:async url => {
      downloads.push(url)
      return {ok:true,contentType:'audio/wav',data:bytes}
    }}
    const clip = { objectKey:'clip', mediaKind:'STIMULUS_AUDIO',downloadUrl:'signed' }
    const cache = () => window.media.ensurePrivateMediaCached('ticket',[clip,clip])
    await Promise.all([cache(),cache(),window.quota.sync()])
    if (downloads.length !== 1 || await window.media.loadCachedMediaBlob('different','clip')) throw Error('Wrong cache isolation')
    return window.calls[0].leaseId
  })
  for (const left of [2, 1]) {
    if (left === 1) {
      await context.setOffline(false)
      await setup() // new document and quota instance, same on-disk store
    }
    await context.setOffline(true)
    await page.evaluate(left => window.mount(left), left)
    await page.locator('button.exam-audio-toggle').click({timeout:5000})
    await page.waitForFunction(() => window.ends === 1, null, {timeout:5000})
  }
  assert.equal(await page.locator('button.exam-audio-toggle').isDisabled(), true)
  assert.equal(await page.evaluate(() => window.quota.consume('slot', 2).catch(e => e.problem?.errorCode)), 'AUDIO_PLAY_LIMIT_EXCEEDED')
  assert.equal(await page.evaluate(() => window.makeQuota('another').consume('slot', 2).catch(e => e.message)), 'Listening device changed')
  await context.setOffline(false)
  assert.deepEqual(await page.evaluate(async () => {
    await Promise.all([window.quota.sync(),window.quota.sync()])
    await window.quota.sync()
    return window.calls
  }), [{leaseId:lease,count:2}])
  console.log('PASS shared audio: two offline plays, reload, device isolation, no third play, one reconciliation')
} finally {
  await browser?.close()
  await server.close()
}

