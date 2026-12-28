import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import {
  buildTurnDraftKey,
  loadTicketTurnDrafts,
  saveTurnDraft,
} from '../node_modules/.tmp/test-dist/services/offline-draft.js'
import { flushPendingTurnDraftsQueue } from '../node_modules/.tmp/test-dist/services/turn-sync.js'
import { WritingAnswerPanel } from '../node_modules/.tmp/test-dist/components/WritingAnswerPanel.js'

const require = createRequire(import.meta.url)
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relativePath) => readFileSync(path.join(rootDir, relativePath), 'utf8')

test('P0 R5: Electron main resets exitAuthorized on mode switches, validates senderFrame URL, registers check-api-health once, and tightens CSP', () => {
  const mainSource = read('electron/main.ts')
  const indexHtml = read('index.html')
  const viteConfig = read('vite.config.ts')

  // 1. exitAuthorized reset in both enter-authenticated-mode and enter-sign-in-mode
  const enterAuthBlock = mainSource.slice(
    mainSource.indexOf("ipcMain.handle('enter-authenticated-mode'"),
    mainSource.indexOf("ipcMain.handle('enter-sign-in-mode'"),
  )
  const enterSignInBlock = mainSource.slice(
    mainSource.indexOf("ipcMain.handle('enter-sign-in-mode'"),
    mainSource.indexOf("ipcMain.handle('upload-audio-to-r2'"),
  )
  assert.match(enterAuthBlock, /authenticatedWindowMode = true\s+exitAuthorized = false/)
  assert.match(enterSignInBlock, /authenticatedWindowMode = false\s+exitAuthorized = false/)

  // 2. isTrustedSender validates senderFrame via isTrustedRendererUrl and every IPC handler forwards event.senderFrame
  assert.match(
    mainSource,
    /function isTrustedSender\(\s*sender: Electron\.WebContents,\s*senderFrame\?: Electron\.WebFrameMain \| null,\s*\): boolean/,
  )
  assert.match(mainSource, /if \(senderFrame === null\) return false/)
  assert.match(mainSource, /return isTrustedRendererUrl\(frameUrl, electronDirectory\)/)
  assert.doesNotMatch(mainSource, /isTrustedSender\(event\.sender\)/)

  // 3. check-api-health is registered once in configureIpc(), never inside createMainWindow()
  const configureIpcBlock = mainSource.slice(
    mainSource.indexOf('function configureIpc()'),
    mainSource.indexOf('async function createMainWindow()'),
  )
  const createMainWindowBlock = mainSource.slice(
    mainSource.indexOf('async function createMainWindow()'),
    mainSource.indexOf('function applyPackagedContentSecurityPolicyHeader'),
  )
  assert.match(configureIpcBlock, /ipcMain\.handle\('check-api-health'/)
  assert.doesNotMatch(createMainWindowBlock, /ipcMain\.handle\('check-api-health'/)

  // 4. Single onHeadersReceived listener avoids packaged CSP overwriting CORS bridge
  const onHeadersReceivedMatches = mainSource.match(/webRequest\.onHeadersReceived\(/g) ?? []
  assert.equal(onHeadersReceivedMatches.length, 1, 'Expected a single unified onHeadersReceived handler')

  // 5. index.html CSP removes wildcard https: and adds hardened directives; vite build strips dev HMR origins
  assert.doesNotMatch(indexHtml, /\bhttps:;|\bhttps:\s+http:/)
  assert.match(indexHtml, /object-src 'none'/)
  assert.match(indexHtml, /frame-src 'none'/)
  assert.match(indexHtml, /base-uri 'self'/)
  assert.match(indexHtml, /form-action 'self'/)
  assert.match(viteConfig, /tighten-built-csp/)

  // 6. package:win enables KIOSK_PACKAGED_CSP=1 via build:packaged -> build:renderer:packaged
  const pkg = JSON.parse(read('package.json'))
  assert.match(pkg.scripts?.['build:renderer:packaged'] ?? '', /KIOSK_PACKAGED_CSP='1'/)
  assert.match(pkg.scripts?.['build:packaged'] ?? '', /build:renderer:packaged/)
  assert.match(pkg.scripts?.['package:win'] ?? '', /npm run build:packaged/)
})

test('P0 R4: loadTicketTurnDrafts fails closed on corrupted encrypted records and retains evidence without wiping', async () => {
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  let database
  try {
    const ticketId = 'ticket-r4-corrupt'
    const draftKey = buildTurnDraftKey(ticketId, 'q1', 0, null)
    const now = '2026-12-19T08:00:00Z'
    await saveTurnDraft({
      metadata: {
        draftKey,
        ticketId,
        shiftId: 'shift-1',
        studentId: 'sv-1',
        questionId: 'q1',
        questionItemId: null,
        sectionId: 'sec-1',
        structureSlotId: 'slot-1',
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        initialVoiceTranscript: 'raw',
        transcriptWhisper: 'answer',
        timestampsWhisper: null,
        timeSpentSeconds: 10,
        isManuallyEdited: false,
        objectKey: null,
        sha256: null,
        sha256Base64: null,
        uploadAuthorization: null,
        stage: 'RECORDED',
        reviewCount: 1,
        createdAt: now,
        updatedAt: now,
      },
      audio: new Blob(['valid-webm-audio'], { type: 'audio/webm' }),
    })

    // Sanity check: readable before corruption
    const valid = await loadTicketTurnDrafts(ticketId)
    assert.equal(valid.length, 1)

    // Corrupt audioCiphertext directly in IndexedDB
    database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('oral-exam-desktop-kiosk', 4)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const requestResult = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const store = database.transaction('encrypted-turn-drafts', 'readwrite').objectStore('encrypted-turn-drafts')
    const record = await requestResult(store.get(draftKey))
    assert.ok(record)
    const damagedAudio = record.audioCiphertext.slice(0)
    new Uint8Array(damagedAudio)[0] ^= 0xff
    await requestResult(store.put({ ...record, audioCiphertext: damagedAudio }))

    // Must fail closed instead of returning [] and letting submitExam call clearTicketDrafts
    await assert.rejects(
      () => loadTicketTurnDrafts(ticketId),
      /Không thể đọc lại bản ghi âm đã lưu trên máy/,
    )

    // Evidence must remain intact in IndexedDB for forensic/proctor inspection
    const stillPresent = await requestResult(
      database.transaction('encrypted-turn-drafts', 'readonly').objectStore('encrypted-turn-drafts').get(draftKey),
    )
    assert.ok(stillPresent, 'Corrupted encrypted turn draft must not be silently deleted')
  } finally {
    database?.close()
    globalThis.indexedDB = originalIndexedDb
  }
})

test('P0 R4 & R3: preserve review metadata during capture and replay only an explicitly queued choice', async t => {
  const originalWindow = globalThis.window
  t.after(() => { globalThis.window = originalWindow })
  globalThis.window = { kioskApi: { recoveryArchive: async () => true } }
  const appSource = read('src/App.tsx')

  // R4: post-transcribe saveTurnDraft preserves reviewCount
  const transcribeStart = appSource.indexOf('const transcription = await apiClient.transcribe(')
  const postTranscribeSave = appSource.slice(transcribeStart, transcribeStart + 2600)
  assert.match(postTranscribeSave, /expectedRecordingCount,\s*reviewCount: capturedCount,/)

  // R3: pendingTurnDraftsCount updated BEFORE early return when reviewCount && isVoiceOnly
  const voiceReviewBranchStart = appSource.indexOf('if (reviewCount && isVoiceOnly && answerScopeIsCurrent())')
  const voiceReviewBranch = appSource.slice(voiceReviewBranchStart, voiceReviewBranchStart + 600)
  const countUpdateIdx = voiceReviewBranch.indexOf('setPendingTurnDraftsCount(savedDrafts.filter(d => !isUnconfirmedTake(d.metadata)).length)')
  const earlyReturnIdx = voiceReviewBranch.indexOf('if (reviewCount && isVoiceOnly) return null')
  assert.ok(countUpdateIdx > 0 && earlyReturnIdx > countUpdateIdx, 'setPendingTurnDraftsCount must run before early return for reviewCount && isVoiceOnly')

  // R3: sealActiveVoiceDraftForSlotTimeout preserves reviewCount and selectedTakeNumber
  const sealStart = appSource.indexOf('async function sealActiveVoiceDraftForSlotTimeout')
  const sealEnd = appSource.indexOf('async function completeActiveSlot', sealStart)
  const sealSource = appSource.slice(sealStart, sealEnd)
  assert.match(sealSource, /if \(stoppingCapture\) existingDraft = undefined/)
  assert.match(sealSource, /const preservedReviewCount = existingDraft\?\.metadata\.reviewCount/)
  assert.match(sealSource, /const preservedSelectedTakeNumber = existingDraft\?\.metadata\.selectedTakeNumber/)
  assert.match(sealSource, /reviewCount:\s*preservedReviewCount/)
  assert.match(sealSource, /selectedTakeNumber:\s*preservedSelectedTakeNumber/)

  // R3: SLOT_TIMEOUT awaits in-flight completeQuestionPromiseRef.current with bounded 4s timeout before completeSlot
  const slotStart = appSource.indexOf('async function completeActiveSlot')
  const slotEnd = appSource.indexOf('async function completeActiveSection', slotStart)
  const slotSource = appSource.slice(slotStart, slotEnd)
  assert.match(slotSource, /const inFlightTurn = completeQuestionPromiseRef\.current/)
  assert.match(slotSource, /await Promise\.race\(\[\s*inFlightTurn\.catch\(\(\) => undefined\)/)
  assert.match(slotSource, /window\.clearTimeout\(inFlightTimeoutId\)/)
  assert.ok(
    slotSource.indexOf('inFlightTurn.catch(() => undefined)') <
      slotSource.indexOf('apiClient.completeSlot(currentTicket.id, activeSlot.slotId'),
    'SLOT_TIMEOUT must await bounded in-flight completeQuestion before completeSlot',
  )

  // A previously confirmed answer must still be sent on final flush.
  const originalIndexedDb = globalThis.indexedDB
  globalThis.indexedDB = createFakeIndexedDb()
  try {
    const ticket = {
      id: 'ticket-r3-flush',
      shiftId: 'shift-1',
      studentId: 'sv-1',
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 0,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      questions: [{ questionId: 'q-voice', sectionId: 'sec-1', maxReRecordings: 1 }],
    }
    const draftKey = buildTurnDraftKey(ticket.id, 'q-voice', 0, null)
    const now = '2026-12-19T08:05:00Z'
    await saveTurnDraft({
      metadata: {
        draftKey,
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        questionId: 'q-voice',
        questionItemId: null,
        sectionId: 'sec-1',
        structureSlotId: 'slot-1',
        followUpIndex: 0,
        parentSubmissionId: null,
        followUpPrompt: null,
        initialVoiceTranscript: null,
        transcriptWhisper: '',
        timestampsWhisper: null,
        timeSpentSeconds: 12,
        isManuallyEdited: false,
        objectKey: null,
        sha256: null,
        sha256Base64: null,
        uploadAuthorization: null,
        expectedRecordingCount: 0,
        reviewCount: 2,
        selectedTakeNumber: 1,
        queued: true,
        stage: 'RECORDED',
        createdAt: now,
        updatedAt: now,
      },
      audio: new Blob(['selected-take-1'], { type: 'audio/webm' }),
    }, false)

    const submittedBodies = []
    await flushPendingTurnDraftsQueue({
      ticket,
      requestFollowUp: false,
      apiClient: {
        async createQuestionAudioUploadAuthorization() {
          return {
            objectKey: 'audio/q-voice.webm',
            fileName: 'q-voice.webm',
            uploadUrl: 'https://bucket.r2.cloudflarestorage.com/q-voice.webm',
            expiresAt: '2099-01-01T00:00:00Z',
            requiredHeaders: {},
          }
        },
        async uploadAudio() {},
        async submitQuestionAnswer(_t, _q, body) {
          submittedBodies.push(body)
          return {
            submissionId: 'sub-voice-1',
            audioHashSha256: createHash('sha256').update('selected-take-1').digest('hex'),
            ticketId: ticket.id,
            questionId: 'q-voice',
            followUpIndex: 0,
            status: 'RECORDED',
            recordingCount: 2,
            canRequestFollowUp: false,
          }
        },
        async requestNextFollowUp() { throw new Error('must not request follow-up when requestFollowUp is false') },
        async getTicketState() { return { followUps: [] } },
      },
    })

    assert.equal(submittedBodies.length, 1)
    assert.equal(submittedBodies[0].localRecordingCount, 2)
    assert.equal(submittedBodies[0].confirmedTakeNumber, 1)
    assert.equal((await loadTicketTurnDrafts(ticket.id)).length, 0)
  } finally {
    globalThis.indexedDB = originalIndexedDb
  }
})

test('P1 #18: ExamScreen Writing auto-save depends on activeQuestionItemId and WritingAnswerPanel binds beforeinput once across keystrokes', async () => {
  const examScreenSource = read('src/screens/ExamScreen.tsx')
  // Both schedulers must follow the item without restarting on each keystroke.
  assert.match(examScreenSource, /const writingRecoveryKey = JSON\.stringify\(\[ticket\.id, question\.questionId, activeQuestionItemId\]\)/)
  for (const marker of ['const scheduler = scheduleSnapshots(', 'const sync = () => {']) {
    const start = examScreenSource.indexOf(marker)
    assert.ok(start >= 0, marker)
    const dependencies = examScreenSource.slice(start).match(/\n  \}, \[([^\]]+)\]\)/)?.[1].split(',').map(key => key.trim())
    assert.ok(dependencies?.includes('writingRecoveryKey'), marker)
    assert.ok(dependencies.includes('sealedWriting'), marker)
    assert.ok(!dependencies.includes('writingText'), marker)
  }

  // Runtime render test: WritingAnswerPanel must NOT re-bind beforeinput listener on every keystroke
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  let beforeInputAddCount = 0
  let beforeInputRemoveCount = 0
  class MiniNode {
    constructor(nodeType, nodeName) {
      this.nodeType = nodeType
      this.nodeName = nodeName
      this.parentNode = null
      this.childNodes = []
      this.ownerDocument = null
      this.listeners = new Map()
    }
    get firstChild() { return this.childNodes[0] ?? null }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null }
    get nextSibling() {
      if (!this.parentNode) return null
      const idx = this.parentNode.childNodes.indexOf(this)
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
    }
    appendChild(child) { return this.insertBefore(child, null) }
    insertBefore(child, refChild) {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = this
      child.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument
      if (!refChild) this.childNodes.push(child)
      else {
        const idx = this.childNodes.indexOf(refChild)
        if (idx >= 0) this.childNodes.splice(idx, 0, child)
        else this.childNodes.push(child)
      }
      return child
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child)
      if (idx >= 0) {
        this.childNodes.splice(idx, 1)
        child.parentNode = null
      }
      return child
    }
    addEventListener(type, fn) {
      if (type === 'beforeinput') beforeInputAddCount += 1
      const set = this.listeners.get(type) ?? new Set()
      set.add(fn)
      this.listeners.set(type, set)
    }
    removeEventListener(type, fn) {
      if (type === 'beforeinput') beforeInputRemoveCount += 1
      this.listeners.get(type)?.delete(fn)
    }
  }
  class MiniText extends MiniNode {
    constructor(text) { super(3, '#text'); this.nodeValue = String(text) }
  }
  class MiniElement extends MiniNode {
    constructor(tag) {
      super(1, tag.toUpperCase())
      this.tagName = tag.toUpperCase()
      this.attrs = new Map()
      this.style = {}
      this.value = ''
      this.defaultValue = ''
      this.disabled = false
      this.selectionStart = 0
      this.selectionEnd = 0
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)) }
    removeAttribute(k) { this.attrs.delete(k) }
    getAttribute(k) { return this.attrs.get(k) ?? null }
    focus() {}
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end }
  }

  const doc = new MiniNode(9, '#document')
  doc.createElement = (tag) => { const el = new MiniElement(tag); el.ownerDocument = doc; return el }
  doc.createElementNS = (_ns, tag) => doc.createElement(tag)
  doc.createTextNode = (text) => { const t = new MiniText(text); t.ownerDocument = doc; return t }
  doc.createComment = (text) => new MiniNode(8, text)
  const fakeWindow = {
    document: doc,
    HTMLElement: MiniElement,
    HTMLInputElement: MiniElement,
    HTMLTextAreaElement: MiniElement,
    HTMLIFrameElement: class {},
  }
  doc.defaultView = fakeWindow
  doc.activeElement = null
  globalThis.document = doc
  globalThis.window = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const container = doc.createElement('div')
  const root = createRoot(container)
  try {
    const baseProps = {
      historyKey: 'q1:item1',
      busy: false,
      finalizing: false,
      submitted: false,
      onChange() {},
      onSubmit() {},
    }
    await act(async () => {
      root.render(React.createElement(WritingAnswerPanel, { ...baseProps, value: 'a' }))
    })
    assert.equal(beforeInputAddCount, 1)
    assert.equal(beforeInputRemoveCount, 0)

    for (const nextValue of ['ab', 'abc', 'abcd', 'abcde']) {
      await act(async () => {
        root.render(React.createElement(WritingAnswerPanel, { ...baseProps, value: nextValue }))
      })
    }
    assert.equal(beforeInputAddCount, 1, 'beforeinput listener must not re-bind on every keystroke')
    assert.equal(beforeInputRemoveCount, 0, 'beforeinput listener must remain stable across keystrokes')
  } finally {
    await act(async () => { root.unmount() })
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
  }
})

test('P1 #18: startExam performs a fresh getSecuritySnapshot(true) pre-check before POST /start and blocks disallowed environments', () => {
  const appSource = read('src/App.tsx')
  const startExamStart = appSource.indexOf('async function startExam()')
  const startExamEnd = appSource.indexOf('function handleToggleRecording()', startExamStart)
  const startExamSource = appSource.slice(startExamStart, startExamEnd)

  const snapshotIdx = startExamSource.indexOf('window.kioskApi.getSecuritySnapshot(true)')
  const startApiIdx = startExamSource.indexOf('apiClient.startExam(ticket.id)')
  assert.ok(snapshotIdx > 0, 'startExam must invoke getSecuritySnapshot(true) when Electron IPC is present')
  assert.ok(snapshotIdx < startApiIdx, 'getSecuritySnapshot(true) must run BEFORE POST /start')
  assert.match(startExamSource, /if \(runtimeInfo\.isKioskMode && !runtimeInfo\.altTabTestMode\)/)
  assert.match(startExamSource, /agent\?\.remoteControlDetected/)
  assert.match(startExamSource, /agent\?\.vmDetected/)
  assert.match(startExamSource, /agent\.disallowedProcesses\.length > 0/)
})

test('P0 R5 runtime: compiled main.cjs rejects null/untrusted senderFrame and resets exitAuthorized on mode switches', async () => {
  const Module = require('node:module')
  const originalLoad = Module._load
  const mainBundlePath = path.join(rootDir, 'dist-electron', 'main.cjs')
  const ipcHandlers = new Map()
  const appListeners = new Map()
  let whenReadyCallback = null
  let quitCount = 0
  const trustedUrl = pathToFileURL(path.join(rootDir, 'dist', 'index.html')).href

  const fakeWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    isKiosk: () => false,
    isFullScreen: () => false,
    isMaximized: () => false,
    setKiosk: () => {},
    setFullScreen: () => {},
    setAlwaysOnTop: () => {},
    setContentProtection: () => {},
    maximize: () => {},
    unmaximize: () => {},
    setSize: () => {},
    center: () => {},
    focus: () => {},
    show: () => {},
    webContents: {
      id: 42,
      send: () => {},
      setWindowOpenHandler: () => {},
      on: () => {},
      getURL: () => trustedUrl,
    },
    once: () => {},
    on: () => {},
    loadURL: async () => {},
    loadFile: async () => {},
  }

  Module._load = function patchedLoad(request) {
    if (request === 'electron/main') {
      return {
        app: {
          isPackaged: true,
          getVersion: () => '0.3.0',
          getPath: () => path.join(rootDir, 'node_modules', '.tmp'),
          requestSingleInstanceLock: () => true,
          quit: () => { quitCount += 1 },
          whenReady: () => ({
            then: (fn) => {
              whenReadyCallback = fn
              return Promise.resolve()
            },
          }),
          on: (evt, fn) => { appListeners.set(evt, fn) },
        },
        BrowserWindow: Object.assign(
          function FakeBrowserWindow() { return fakeWindow },
          { getAllWindows: () => [] },
        ),
        ipcMain: {
          handle: (channel, fn) => {
            if (ipcHandlers.has(channel)) {
              throw new Error(`Duplicate ipcMain.handle registration for channel: ${channel}`)
            }
            ipcHandlers.set(channel, fn)
          },
        },
        Menu: { setApplicationMenu: () => {} },
        net: { fetch: async () => new Response(null, { status: 200 }) },
        safeStorage: {
          isEncryptionAvailable: () => false,
          encryptString: (s) => Buffer.from(s),
          decryptString: (b) => b.toString('utf8'),
        },
        screen: {
          getAllDisplays: () => [{ id: 1 }],
          on: () => {},
          removeListener: () => {},
        },
        session: {
          defaultSession: {
            webRequest: { onBeforeSendHeaders: () => {}, onHeadersReceived: () => {} },
            setPermissionRequestHandler: () => {},
            setPermissionCheckHandler: () => {},
          },
        },
      }
    }
    return originalLoad.apply(this, arguments)
  }

  try {
    delete require.cache[mainBundlePath]
    require(mainBundlePath)
    assert.ok(whenReadyCallback)
    await whenReadyCallback()

    // Re-activating window must NOT re-register check-api-health
    await appListeners.get('activate')?.()

    const trustedEvent = { sender: fakeWindow.webContents, senderFrame: { url: trustedUrl } }
    const nullFrameEvent = { sender: fakeWindow.webContents, senderFrame: null }
    const evilUrlEvent = { sender: fakeWindow.webContents, senderFrame: { url: 'https://evil.example.com/index.html' } }
    const wrongFileEvent = { sender: fakeWindow.webContents, senderFrame: { url: 'file:///C:/Windows/evil.html' } }

    // Untrusted senderFrames rejected
    assert.equal(await ipcHandlers.get('authorize-exit-after-submit')(nullFrameEvent), false)
    assert.equal(await ipcHandlers.get('authorize-exit-after-submit')(evilUrlEvent), false)
    assert.equal(await ipcHandlers.get('authorize-exit-after-submit')(wrongFileEvent), false)
    assert.deepEqual(await ipcHandlers.get('check-api-health')(evilUrlEvent), { online: false, status: 403 })

    // exitAuthorized resets on both enter-sign-in-mode and enter-authenticated-mode
    assert.equal(await ipcHandlers.get('enter-authenticated-mode')(trustedEvent), true)
    assert.equal(await ipcHandlers.get('authorize-exit-after-submit')(trustedEvent), true)
    assert.equal(await ipcHandlers.get('enter-sign-in-mode')(trustedEvent), true)
    assert.equal(await ipcHandlers.get('enter-authenticated-mode')(trustedEvent), true)
    assert.equal(await ipcHandlers.get('request-exit')(trustedEvent), false)
    assert.equal(quitCount, 0)
  } finally {
    appListeners.get('before-quit')?.()
    Module._load = originalLoad
    delete require.cache[mainBundlePath]
  }
})
