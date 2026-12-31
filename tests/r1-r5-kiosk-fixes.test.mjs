import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClient } from '../node_modules/.tmp/test-dist/services/api.js'
import { saveWritingDraft, loadWritingDraft, loadTicketWritingDrafts } from '../node_modules/.tmp/test-dist/services/offline-draft.js'
import { resolveQuestionPolicy } from '../node_modules/.tmp/test-dist/utils/question-policy.js'
import * as questionPolicyModule from '../node_modules/.tmp/test-dist/utils/question-policy.js'
import {
  firstQuestionIndexForActiveScope,
  isStrictSlotTimersSection,
  isWritingDraftFinalized,
  resolveCompletedMainQuestionIds,
} from '../node_modules/.tmp/test-dist/utils/section-runtime.js'
import { ExamOutline } from '../node_modules/.tmp/test-dist/components/ExamOutline.js'
import { ExamSessionInfo } from '../node_modules/.tmp/test-dist/components/ExamSessionInfo.js'
import { LobbyScreen } from '../node_modules/.tmp/test-dist/screens/LobbyScreen.js'
import { ExamScreen } from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'

const require = createRequire(import.meta.url)
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readJson(relativePath) {
  return JSON.parse(readFileSync(path.join(rootDir, relativePath), 'utf8'))
}

function readSource(relativePath) {
  return readFileSync(path.join(rootDir, relativePath), 'utf8')
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeTicketPayload(overrides = {}) {
  const nowIso = '2026-12-17T08:05:00Z'
  return {
    id: 'ticket-r15',
    shiftId: 'shift-r15',
    shiftName: 'Ca 1',
    roomLab: 'P301',
    startTime: '2026-12-17T08:00:00Z',
    endTime: '2026-12-17T09:00:00Z',
    shiftStatus: 'in_progress',
    requiredKioskVersion: '0.3.0', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'SWD392 Final',
    courseCode: 'SWD392',
    courseName: 'Software Architecture',
    studentId: 'sv-1',
    seatNumber: 4,
    status: 'IN_PROGRESS',
    examSetId: 'set-1',
    examSetCode: 'SET-01',
    examCode: 'SWD-FE-01',
    examInputMode: 'VoiceOnly',
    transcriptBufferSeconds: 0,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    serverNowUtc: nowIso,
    isExamPublished: true,
    questions: [],
    ...overrides,
  }
}

function makeExamProps(question, overrides = {}) {
  const { ticketOverrides, ...rest } = overrides
  const ticket = makeTicketPayload({
    serverTimeUtc: '2026-12-17T08:05:00Z',
    questions: [question],
    ...(ticketOverrides ?? {}),
  })
  return {
    ticket,
    question,
    questionIndex: 0,
    completedMainCount: 0,
    completedMainIds: [],
    activeFollowUp: null,
    generatingFollowUp: false,
    initialTranscript: '',
    transcript: '',
    recording: false,
    recordingElapsedSeconds: 0,
    transcribing: false,
    busy: false,
    finalizingWriting: false,
    blurCount: 0,
    remainingSeconds: 1800,
    examRemainingSeconds: 1800,
    sectionRemainingSeconds: 900,
    slotRemainingSeconds: null,
    transcriptReviewPending: false,
    transcriptBufferRemaining: 0,
    activeQuestionItemId: question.items?.[0]?.id ?? null,
    onToggleRecording() {},
    onTranscript() {},
    onRestoreOriginalTranscript() {},
    async onComplete() {},
    async onSubmit() {},
    async onAdvanceSection() {},
    async onAdvanceSlot() {},
    onEmergencyExit() {},
    ...rest,
  }
}

function createFakeDom() {
  class FakeNode {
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
    get previousSibling() {
      if (!this.parentNode) return null
      const idx = this.parentNode.childNodes.indexOf(this)
      return idx > 0 ? (this.parentNode.childNodes[idx - 1] ?? null) : null
    }
    appendChild(child) { return this.insertBefore(child, null) }
    insertBefore(child, refChild) {
      if (child.nodeType === 11) {
        for (const item of [...child.childNodes]) this.insertBefore(item, refChild)
        return child
      }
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
      const set = this.listeners.get(type) ?? new Set()
      set.add(fn)
      this.listeners.set(type, set)
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn) }
    dispatchEvent(event) {
      event.target ??= this
      event.preventDefault ??= () => {}
      event.stopPropagation ??= () => {}
      let current = this
      while (current) {
        event.currentTarget = current
        const set = current.listeners.get(event.type)
        if (set) for (const fn of Array.from(set)) fn(event)
        current = current.parentNode
      }
      return true
    }
  }
  class FakeText extends FakeNode {
    constructor(text) { super(3, '#text'); this._text = String(text) }
    get nodeValue() { return this._text }
    set nodeValue(v) { this._text = String(v) }
    get textContent() { return this._text }
    set textContent(v) { this._text = String(v) }
  }
  class FakeComment extends FakeNode {
    constructor(text) { super(8, '#comment'); this._text = String(text) }
    get nodeValue() { return this._text }
    set nodeValue(v) { this._text = String(v) }
  }
  class FakeElement extends FakeNode {
    constructor(tagName) {
      super(1, tagName.toUpperCase())
      this.tagName = tagName.toUpperCase()
      this.attrs = new Map()
      this.style = {}
      this._value = ''
      this.disabled = false
      this.hidden = false
      this.type = ''
      this.id = ''
      this.className = ''
      this.isContentEditable = false
    }
    get value() { return this._value }
    set value(v) { this._value = String(v ?? ''); this.dirtyValue = true }
    // React initializes newly mounted textareas through defaultValue.
    set defaultValue(v) {
      this._defaultValue = String(v ?? '')
      if (this.tagName === 'TEXTAREA' && !this.dirtyValue) this._value = this._defaultValue
    }
    get defaultValue() { return this._defaultValue ?? '' }
    get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join('') }
    set textContent(v) {
      for (const c of [...this.childNodes]) this.removeChild(c)
      if (v !== '' && v !== null && v !== undefined) this.appendChild(this.ownerDocument.createTextNode(String(v)))
    }
    setAttribute(name, val) {
      const str = String(val)
      this.attrs.set(name, str)
      if (name === 'id') this.id = str
      if (name === 'class') this.className = str
      if (name === 'type') this.type = str
      if (name === 'disabled') this.disabled = true
      if (name === 'hidden') this.hidden = true
    }
    getAttribute(name) { return this.attrs.get(name) ?? null }
    removeAttribute(name) {
      this.attrs.delete(name)
      if (name === 'disabled') this.disabled = false
      if (name === 'hidden') this.hidden = false
    }
    hasAttribute(name) { return this.attrs.has(name) }
    focus() {}
    blur() {}
    closest() { return null }
    contains(target) {
      let cur = target
      while (cur) {
        if (cur === this) return true
        cur = cur.parentNode
      }
      return false
    }
    getClientRects() { return [{ width: 10, height: 10 }] }
    querySelectorAll(selector) {
      if (selector === '[role="dialog"]') {
        return findAll(this, (n) => n.tagName && n.getAttribute?.('role') === 'dialog')
      }
      if (selector.includes('button')) {
        return findAll(this, (n) => n.tagName === 'BUTTON' && !n.disabled)
      }
      return []
    }
    querySelector(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1)
        return findAll(this, (n) => typeof n.className === 'string' && n.className.split(/\s+/).includes(cls))[0] ?? null
      }
      return this.querySelectorAll(selector)[0] ?? null
    }
  }
  const doc = new FakeNode(9, '#document')
  doc.visibilityState = 'visible'
  doc.activeElement = null
  doc.createElement = (tag) => { const el = new FakeElement(tag); el.ownerDocument = doc; return el }
  doc.createElementNS = (_ns, tag) => doc.createElement(tag)
  doc.createTextNode = (text) => { const node = new FakeText(text); node.ownerDocument = doc; return node }
  doc.createComment = (text) => { const node = new FakeComment(text); node.ownerDocument = doc; return node }
  doc.createDocumentFragment = () => { const frag = new FakeNode(11, '#document-fragment'); frag.ownerDocument = doc; return frag }
  doc.documentElement = doc.createElement('html')
  doc.head = doc.createElement('head')
  doc.body = doc.createElement('body')
  doc.appendChild(doc.documentElement)
  doc.documentElement.appendChild(doc.head)
  doc.documentElement.appendChild(doc.body)

  const findAll = (rootNode, predicate, out = []) => {
    if (predicate(rootNode)) out.push(rootNode)
    for (const child of rootNode.childNodes ?? []) findAll(child, predicate, out)
    return out
  }
  return {
    doc,
    FakeElement,
    findAll,
    findById: (rootNode, id) => findAll(rootNode, (n) => n.id === id)[0],
    findButton: (rootNode, label) => findAll(rootNode, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[0],
    setInputValue(el, value) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      el.value = value
      if (reactPropsKey && el[reactPropsKey]?.onChange) el[reactPropsKey].onChange({ target: el, currentTarget: el })
    },
    clickEl(el) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      if (reactPropsKey && el[reactPropsKey]?.onClick) {
        return el[reactPropsKey].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
      }
      el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
      return undefined
    },
    submitForm(formEl) {
      const reactPropsKey = Object.keys(formEl).find((k) => k.startsWith('__reactProps$'))
      if (reactPropsKey && formEl[reactPropsKey]?.onSubmit) {
        return formEl[reactPropsKey].onSubmit({ preventDefault: () => {}, target: formEl, currentTarget: formEl })
      }
      formEl.dispatchEvent({ type: 'submit', bubbles: true, cancelable: true })
      return undefined
    },
  }
}

async function withMountedApp(fetchImpl, runTest, options = {}) {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const App = require('../node_modules/.tmp/test-dist/App.js').default

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    indexedDB: globalThis.indexedDB,
    fetch: globalThis.fetch,
    AudioContext: globalThis.AudioContext,
    MediaRecorder: globalThis.MediaRecorder,
    Audio: globalThis.Audio,
    URL: globalThis.URL,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }

  const dom = createFakeDom()
  let rafId = 0
  let fakePerfNow = 1000
  const origPerfNow = performance.now.bind(performance)
  performance.now = () => fakePerfNow
  const rafTimers = new Map()
  const windowListeners = new Map()

  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: (type, fn) => {
      const set = windowListeners.get(type) ?? new Set()
      set.add(fn)
      windowListeners.set(type, set)
    },
    removeEventListener: (type, fn) => {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchWindowEvent: (type, event) => {
      for (const fn of Array.from(windowListeners.get(type) ?? [])) fn(event)
    },
    kioskApi: {
      recoveryArchive: async () => true,
      getRuntimeInfo: async () => ({
        appName: 'Oral Exam Desktop Kiosk',
        appVersion: '0.3.0',
        isPackaged: false,
        isKioskMode: false,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: options.deviceId ?? 'oes-win-r15test11112222333344',
        kioskVersion: 'desktop-kiosk-0.3.0',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: options.deviceId ?? 'oes-win-r15test11112222333344',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: options.deviceId ?? 'oes-win-r15test11112222333344',
          displayCount: 1,
          vmDetected: false,
          vmIndicators: [],
          remoteControlDetected: false,
          remoteControlProcesses: [],
          disallowedProcesses: [],
          keyboardLockdownRequested: true,
          keyboardLockdownActive: true,
          probedAtUtc: new Date().toISOString(),
        },
      }),
      authorizeExitAfterSubmit: async () => true,
      requestExit: async () => true,
      enterAuthenticatedMode: async () => true,
      enterSignInMode: async () => true,
      uploadAudioToR2: async () => ({ ok: true, status: 200 }),
      downloadMediaFromR2: async () => ({
        ok: true,
        status: 200,
        contentType: 'audio/mpeg',
        data: new Uint8Array([0x49, 0x44, 0x33, 0x04]).buffer,
      }),
      onSecurityEvent: () => () => {},
    },
  }
  dom.doc.defaultView = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.indexedDB = options.indexedDB ?? createFakeIndexedDb()
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
          getAudioTracks: () => [{ readyState: 'live', stop: () => {}, onended: null }],
        }),
      },
    },
  })
  globalThis.requestAnimationFrame = (cb) => {
    rafId += 1
    const id = rafId
    const timer = setTimeout(() => {
      rafTimers.delete(id)
      fakePerfNow += 100
      cb(fakePerfNow)
    }, 1)
    rafTimers.set(id, timer)
    return id
  }
  globalThis.cancelAnimationFrame = (id) => {
    const timer = rafTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      rafTimers.delete(id)
    }
  }
  globalThis.AudioContext = class FakeAudioContext {
    currentTime = 0
    destination = {}
    resume() { return Promise.resolve() }
    createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(180) } }
    createMediaStreamSource() { return { connect() {} } }
    close() { return Promise.resolve() }
  }
  globalThis.MediaRecorder = class FakeMediaRecorder {
    static isTypeSupported(mimeType) { return mimeType === 'audio/webm' }
    constructor() { this.state = 'inactive'; this.ondataavailable = null; this.onstop = null }
    start() {
      this.state = 'recording'
      setTimeout(() => {
        this.ondataavailable?.({ data: new Blob(['fake-webm-audio-bytes'], { type: 'audio/webm' }) })
      }, 2)
    }
    requestData() {}
    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['fake-webm-audio-bytes'], { type: 'audio/webm' }) })
      this.onstop?.()
    }
  }
  if (options.mockAudio) {
    globalThis.Audio = options.mockAudio
  }
  if (options.mockUrl) {
    globalThis.URL = options.mockUrl
  }
  globalThis.fetch = fetchImpl

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)

  const waitUntilInAct = async (predicate, label, maxAttempts = 120) => {
    for (let attempt = 0; attempt < maxAttempts && !predicate(); attempt += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 5))
      })
    }
    assert.ok(predicate(), `Timed out waiting for: ${label}\nText=${container.textContent.slice(0, 600)}`)
  }

  const signInAndEnterPreCheck = async () => {
    await act(async () => {
      root.render(React.createElement(App))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => Boolean(dom.findById(container, 'username')), 'sign-in form')
    await act(async () => {
      dom.setInputValue(dom.findById(container, 'username'), 'sv001')
      dom.setInputValue(dom.findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      const form = dom.findAll(container, (n) => n.tagName === 'FORM')[0]
      await dom.submitForm(form)
      await new Promise((r) => setTimeout(r, 10))
    })
  }

  const completePreCheckAndStartExam = async () => {
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Kiểm tra')), 'pre-check mic test button')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Kiểm tra'))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Kiểm tra lại')), 'microphone ready')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Bắt đầu làm bài')), 'lobby start button')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Bắt đầu làm bài'))
      await new Promise((r) => setTimeout(r, 10))
    })
  }

  try {
    await runTest({
      act,
      dom,
      root,
      container,
      fakeWindow,
      waitUntilInAct,
      signInAndEnterPreCheck,
      completePreCheckAndStartExam,
      advancePerfNow: (deltaMs) => { fakePerfNow += deltaMs },
    })
  } finally {
    for (const timer of rafTimers.values()) clearTimeout(timer)
    rafTimers.clear()
    await act(async () => {
      root.unmount()
    })
    performance.now = origPerfNow
    globalThis.document = originals.document
    globalThis.window = originals.window
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
    globalThis.indexedDB = originals.indexedDB
    globalThis.fetch = originals.fetch
    globalThis.AudioContext = originals.AudioContext
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.Audio = originals.Audio
    globalThis.URL = originals.URL
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// R1: Lobby & Part 4C content: "" and promptText: "" normalization
// ─────────────────────────────────────────────────────────────────────────────

test('R1: normalizeTicket & normalizeQuestionItems accept empty string content/promptText for Lobby and AUDIO_PROMPT_ORAL while rejecting null/undefined/non-string', async () => {
  const originalFetch = globalThis.fetch
  let scenarioPayload = null

  globalThis.fetch = async () => jsonResponse(scenarioPayload)

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })

    // 1. Lobby masked payload (!hasStartedExam) with content: "" and items: []
    scenarioPayload = makeTicketPayload({
      status: 'SCHEDULED',
      examStartedAt: null,
      questions: [
        {
          questionId: 'q-lobby-masked',
          orderIndex: 1,
          title: 'Nội dung đang chờ bắt đầu',
          content: '',
          bloomLevel: 'Apply',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'ORAL_STANDARD',
          authoringConfigJson: null,
          items: [],
        },
        {
          questionId: 'q-lobby-cloze-empty-item',
          orderIndex: 2,
          title: 'Nội dung đang chờ bắt đầu',
          content: '',
          bloomLevel: 'Understand',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          items: [
            { id: 'item-empty', orderIndex: 1, promptText: '', internalWeight: 1 },
          ],
        },
      ],
    })
    const lobbyTicket = await client.getCurrentTicket()
    assert.equal(lobbyTicket.questions[0].title, 'Nội dung đang chờ bắt đầu')
    assert.equal(lobbyTicket.questions[0].content, '')
    assert.equal(lobbyTicket.questions[1].items?.[0]?.promptText, '')

    const lobbyHtml = renderToStaticMarkup(
      React.createElement(LobbyScreen, {
        ticket: lobbyTicket,
        offlineDraftAvailable: false,
        hasCompleteDraft: false,
        onStart: async () => {},
        onResumeSubmit: async () => {},
      }),
    )
    assert.match(lobbyHtml, /Phòng chờ thí sinh/)

    // 2. AUDIO_PROMPT_ORAL and AUDIO_QA mask content/promptText to "" without throwing
    scenarioPayload = makeTicketPayload({
      questions: [
        {
          questionId: 'q-4c',
          orderIndex: 1,
          title: 'Hidden Title',
          content: '',
          bloomLevel: 'Apply',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'AUDIO_PROMPT_ORAL',
          items: [{ id: 'i-4c', orderIndex: 1, promptText: '', internalWeight: 1, promptTtsAudioKey: 'r2/a.mp3' }],
        },
        {
          questionId: 'q-audio-qa',
          orderIndex: 2,
          title: 'Hidden QA',
          content: '',
          bloomLevel: 'Apply',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          questionTypeCode: 'AUDIO_QA',
          items: [{ id: 'i-qa', orderIndex: 1, promptText: '', internalWeight: 1, promptTtsAudioKey: 'r2/b.mp3' }],
        },
      ],
    })
    const audioTicket = await client.getCurrentTicket()
    assert.equal(audioTicket.questions[0].content, '')
    assert.equal(audioTicket.questions[0].title, 'Nghe và trả lời')
    assert.equal(audioTicket.questions[0].items?.[0]?.promptText, '')
    assert.equal(audioTicket.questions[1].content, '')
    assert.equal(audioTicket.questions[1].items?.[0]?.promptText, '')

    // ExamScreen renders safely even when content is ""
    const emptyContentScreen = renderToStaticMarkup(
      React.createElement(ExamScreen, makeExamProps(lobbyTicket.questions[1], { ticketOverrides: { questions: lobbyTicket.questions } })),
    )
    assert.match(emptyContentScreen, /vocabulary-list/)

    // 3. Reject null, undefined, and non-string content on non-audioOnly question
    for (const badContent of [null, undefined, 123, { text: 'bad' }]) {
      scenarioPayload = makeTicketPayload({
        questions: [{
          questionId: 'q-bad',
          orderIndex: 1,
          title: 'Valid title',
          content: badContent,
          bloomLevel: 'Apply',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
        }],
      })
      await assert.rejects(() => client.getCurrentTicket(), /Câu hỏi thiếu nội dung\./)
    }

    // 4. Reject null, undefined, and non-string promptText on non-audioOnly item
    for (const badPrompt of [null, undefined, 42]) {
      scenarioPayload = makeTicketPayload({
        questions: [{
          questionId: 'q-bad-item',
          orderIndex: 1,
          title: 'Valid title',
          content: '',
          bloomLevel: 'Apply',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
          items: [{ id: 'i-bad', orderIndex: 1, promptText: badPrompt, internalWeight: 1 }],
        }],
      })
      await assert.rejects(() => client.getCurrentTicket(), /Câu hỏi con thiếu nội dung\./)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// R2: Complete removal of prep countdown, mic lock, Space lock & audio lock
// ─────────────────────────────────────────────────────────────────────────────

test('R2: prepSeconds > 0 with startedAt renders no prep banner, enables mic/audio/Space immediately, and prepareExamMedia never throws prep lock', async () => {
  assert.equal('prepRemaining' in questionPolicyModule, false, 'prepRemaining must be removed from question-policy.ts')
  assert.doesNotMatch(readSource('src/App.tsx'), /Đang trong thời gian chuẩn bị, chưa thể phát âm thanh/)

  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const dom = createFakeDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const listeners = new Map()
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class {},
    addEventListener: (type, fn) => {
      const set = listeners.get(type) ?? new Set()
      set.add(fn)
      listeners.set(type, set)
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)
  let toggledCount = 0

  try {
    const prepQuestion = {
      questionId: 'q-r2',
      structureSlotId: 'slot-r2',
      orderIndex: 1,
      title: 'Immediate Unlock',
      content: 'Speak immediately without prep wait.',
      bloomLevel: 'Apply',
      difficulty: 'medium',
      imageUrl: null,
      imageDescription: null,
      archetypeCode: 'STIMULUS_MULTI_ORAL',
      prepSeconds: 45,
      audioObjectKey: 'exam-media/r2.mp3',
      items: [{ id: 'item-r2', orderIndex: 1, promptText: 'Prompt 1', internalWeight: 1, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null }],
    }
    const slotState = {
      slotStateId: 'ss-r2',
      sectionStateId: 'sec-s1',
      slotId: 'slot-r2',
      sectionId: 'sec-1',
      slotOrderInSection: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 180,
      carryOverSeconds: 0,
      startedAt: '2026-12-17T08:04:50Z',
      deadlineUtc: '2026-12-17T08:08:00Z',
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 190,
      audioPlayCount: 0,
      maxAudioPlays: 2,
      remainingAudioPlays: 2,
      lastAudioPlayedAt: null,
    }

    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(prepQuestion, {
        serverNowMs: Date.parse('2026-12-17T08:05:00Z'),
        ticketOverrides: { activeSlotId: 'slot-r2', slotStates: [slotState] },
        onPlayMedia: async () => 'blob:r2',
        onToggleRecording: () => { toggledCount += 1 },
      })))
    })

    assert.equal(dom.findAll(container, (n) => n.className?.includes('exam-prep-banner')).length, 0)
    assert.doesNotMatch(container.textContent, /00:35|00:45|Thời gian chuẩn bị/)

    const micBtn = dom.findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Bắt đầu ghi âm')[0]
    assert.ok(micBtn)
    assert.equal(micBtn.disabled, false)

    const audioBtn = dom.findAll(container, (n) => n.tagName === 'BUTTON' && n.className.includes('exam-audio-toggle'))[0]
    assert.ok(audioBtn)
    assert.equal(audioBtn.disabled, false)

    // Spacebar shortcut works immediately without waiting for prep
    let prevented = false
    for (const fn of listeners.get('keydown') ?? []) {
      fn({
        code: 'Space',
        repeat: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        target: container,
        preventDefault: () => { prevented = true },
      })
    }
    assert.equal(prevented, true)
    assert.equal(toggledCount, 1)

    await act(async () => { root.unmount() })
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
  }

  await exerciseListening(false)
})

test('Mounted App: prefetch shared audio, play offline, report once on reconnect', () => exerciseListening(true))

async function exerciseListening(offline) {
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()
  const preCacheBytes = new Uint8Array([0x49, 0x44, 0x33, 0x04])
  const playedSources = []
  let consumeCount = 0
  const requests = []
  let played = 0

  class MockAudio {
    constructor(src) {
      this.src = src
      this.currentTime = 0
      this.duration = 5
      this.paused = true
      playedSources.push(src)
    }
    play() {
      played++
      this.paused = false
      return Promise.resolve()
    }
    pause() { this.paused = true }
    removeAttribute() {}
    load() {}
  }

  await withMountedApp(
    async (url, init) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/offline-audio')) {
        const body = JSON.parse(init.body)
        requests.push(body)
        const audioPlayCount = body.plays[0]?.audioPlayCount ?? 0
        return jsonResponse({ ticketId: 't-r2', leaseId: body.leaseId, slots: [
          { slotId: 'slot-r2', audioPlayCount, maxAudioPlays: 2, remainingAudioPlays: 2 - audioPlayCount },
        ] })
      }
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-r2', refreshToken: 'ref-r2', expiresIn: 900, mustChangePassword: false,
          user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV R2', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse(makeTicketPayload({
          id: 't-r2',
          startTime: nowIso,
          endTime: endIso,
          serverNowUtc: nowIso,
          examStartedAt: nowIso,
          examDeadlineUtc: endIso,
          activeSectionId: 'sec-1',
          activeSlotId: 'slot-r2',
          sections: [{ sectionId: 'sec-1', orderIndex: 1, title: 'Phần 1', durationMinutes: 20, hasStrictSlotTimers: true, slotIds: ['slot-r2'], questionIds: ['q-r2-app'] }],
          sectionStates: [{ sectionStateId: 'ss-1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 1200, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 1200 }],
          slotStates: [{ slotStateId: 'slot-s1', sectionStateId: 'ss-1', slotId: 'slot-r2', sectionId: 'sec-1', slotOrderInSection: 1, status: 'IN_PROGRESS', allocatedSeconds: 300, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 300, audioPlayCount: 0, maxAudioPlays: 2, remainingAudioPlays: 2 }],
          mediaPreCache: [{ questionId: 'q-r2-app', questionItemId: null, mediaKind: 'STIMULUS_AUDIO', objectKey: 'exam-media/r2-app.mp3', downloadUrl: 'https://r2.test/r2-app.mp3', expiresAt: endIso }],
          questions: [{
            questionId: 'q-r2-app', structureSlotId: 'slot-r2', sectionId: 'sec-1', orderIndex: 1,
            title: 'Listening Task', content: 'Listen and summarize.', bloomLevel: 'Apply', difficulty: 'medium',
            imageUrl: null, imageDescription: null, archetypeCode: 'STIMULUS_MULTI_ORAL',
            prepSeconds: 45, maxAudioPlays: 2, audioObjectKey: 'exam-media/r2-app.mp3', items: [],
          }],
        }))
      }
      if (urlStr === 'https://r2.test/r2-app.mp3') {
        return new Response(preCacheBytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
      }
      if (urlStr.endsWith('/check-in')) {
        return jsonResponse({ id: 't-r2', shiftId: 'shift-r15', studentId: 'sv-1', seatNumber: 4, ipAddress: '127.0.0.1', status: 'IN_PROGRESS', checkedInAt: nowIso, activeSessionToken: 'sess-r2' })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-r2')) {
        return jsonResponse({ ticketId: 't-r2', activeSectionId: 'sec-1', activeSlotId: 'slot-r2', shiftId: 'shift-r15', status: 'IN_PROGRESS', isExamPublished: true, isKioskLocked: false, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4, serverNowUtc: nowIso, deviceId: 'oes-win-r15test11112222333344', deviceUnlockCount: 0, followUps: [] })
      }
      if (urlStr.endsWith('/heartbeat')) {
        return jsonResponse({ ticketId: 't-r2', activeSectionId: 'sec-1', activeSlotId: 'slot-r2', shiftId: 'shift-r15', ticketStatus: 'IN_PROGRESS', shiftStatus: 'in_progress', serverUtcNow: nowIso, remainingShiftSeconds: 3600, isLocked: false, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null })
      }
      if (urlStr.endsWith('/consume-audio-play')) {
        consumeCount += 1
        return jsonResponse({ ticketId: 't-r2', slotId: 'slot-r2', audioPlayCount: 1, maxAudioPlays: 2, remainingAudioPlays: 1, lastAudioPlayedAt: nowIso })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    },
    async ({ act, dom, container, waitUntilInAct, signInAndEnterPreCheck, completePreCheckAndStartExam }) => {
      if (offline) navigator.locks = { request: (_, action) => action() }
      await signInAndEnterPreCheck()
      await completePreCheckAndStartExam()

      await waitUntilInAct(() => Boolean(dom.findAll(container, (n) => n.getAttribute?.('aria-label') === 'Phát âm thanh (còn 2 lượt)')[0]), 'audio play button')
      if (offline) {
        await waitUntilInAct(() => requests.length > 0, 'reserved listening slot')
        await act(async () => { navigator.onLine = false; window.dispatchWindowEvent('offline', {}) })
      }
      const playBtn = dom.findAll(container, (n) => n.getAttribute?.('aria-label') === 'Phát âm thanh (còn 2 lượt)')[0]
      assert.equal(playBtn.disabled, false)
      await act(async () => {
        dom.clickEl(playBtn)
        await new Promise((r) => setTimeout(r, 20))
      })
      if (offline) {
        await waitUntilInAct(() => played === 1, 'play already cached audio offline')
        assert.match(container.textContent, /Còn 1\/2 lượt nghe/)
        assert.equal(consumeCount, 0)
        assert.equal(requests.length, 1)
        await act(async () => { navigator.onLine = true; window.dispatchWindowEvent('online', {}) })
        await waitUntilInAct(() => requests.length === 2, 'usage uploaded after reconnect')
        assert.equal(requests[0].leaseId, requests[1].leaseId)
        assert.deepEqual(requests[1].plays, [{ slotId: 'slot-r2', audioPlayCount: 1 }])
      } else {
        await waitUntilInAct(() => consumeCount === 1, 'audio play consumed without prep error')
      }
      assert.equal(playedSources.length, 1)
      assert.doesNotMatch(container.textContent, /Đang trong thời gian chuẩn bị/)
    },
    {
      mockAudio: MockAudio,
      mockUrl: {
        createObjectURL: () => 'blob:r2-ready',
        revokeObjectURL: () => {},
      },
    },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// R3: Part 1 Cloze Instruction Text & Policy Overrides Removed
// ─────────────────────────────────────────────────────────────────────────────

test('R3: Cloze renders exact instruction and resolveQuestionPolicy honors BE VoiceWithTranscriptEdit and hasFollowUp', () => {
  const exactR3ClozeInstruction =
    'Chỉ cần đọc số thứ tự kèm từ đã điền (ví dụ: one [từ], two [từ]...), không cần đọc lại cả đoạn văn — chú ý phát âm rõ âm cuối số nhiều/thì (-s/-es/-ed)'

  for (const variant of [
    { archetypeCode: 'ORAL_CLOZE_READ_ALOUD', questionTypeCode: 'ORAL_CLOZE_READ_ALOUD' },
    { questionTypeCode: 'READ_ALOUD_CLOZE' },
  ]) {
    const html = renderToStaticMarkup(
      React.createElement(
        ExamScreen,
        makeExamProps({
          questionId: 'q-cloze-r3',
          orderIndex: 1,
          title: 'Cloze',
          content: 'Fill in (1) cus _ _ _ _ and (2) ser _ _ _ _.',
          bloomLevel: 'Understand',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
          ...variant,
        }),
      ),
    )
    assert.ok(html.includes(exactR3ClozeInstruction), `Expected exact R3 Cloze instruction for ${JSON.stringify(variant)}`)
    assert.doesNotMatch(html, /Đọc thầm đoạn văn|Đọc to toàn bộ đoạn văn/)
  }

  // Question-level BE policy honored + clamped
  const questionPolicy = resolveQuestionPolicy(
    {
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      inputMode: 'VoiceWithTranscriptEdit',
      transcriptBufferSeconds: 450, // clamped to 300
      hasFollowUp: true,
      maxFollowUpQuestions: 8, // clamped to 5
    },
    { examInputMode: 'VoiceOnly', transcriptBufferSeconds: 0, hasFollowUp: false, maxFollowUpQuestions: 0 },
  )
  assert.deepEqual(questionPolicy, {
    inputMode: 'VoiceWithTranscriptEdit',
    allowsTranscriptEdit: true,
    transcriptBufferSeconds: 300,
    hasFollowUp: true,
    maxFollowUpQuestions: 5,
  })

  // Ticket-level BE policy inherited when question fields are omitted
  const ticketInherited = resolveQuestionPolicy(
    { questionTypeCode: 'READ_ALOZE_CUSTOM', archetypeCode: 'ORAL_CLOZE_READ_ALOUD' },
    { examInputMode: 'VoiceWithTranscriptEdit', transcriptBufferSeconds: 5, hasFollowUp: true, maxFollowUpQuestions: 0 },
  )
  assert.deepEqual(ticketInherited, {
    inputMode: 'VoiceWithTranscriptEdit',
    allowsTranscriptEdit: true,
    transcriptBufferSeconds: 10,
    hasFollowUp: true,
    maxFollowUpQuestions: 1,
  })

  // VoiceOnly / hasFollowUp: false also honored
  const voiceOnlyPolicy = resolveQuestionPolicy(
    { archetypeCode: 'ORAL_CLOZE_READ_ALOUD', inputMode: 'VoiceOnly', hasFollowUp: false },
    { examInputMode: 'VoiceWithTranscriptEdit', transcriptBufferSeconds: 60, hasFollowUp: true, maxFollowUpQuestions: 2 },
  )
  assert.deepEqual(voiceOnlyPolicy, {
    inputMode: 'VoiceOnly',
    allowsTranscriptEdit: false,
    transcriptBufferSeconds: 0,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// R4: Free Question Navigation Within Part-Only Section, Recording Lock & Slot Guard
// ─────────────────────────────────────────────────────────────────────────────

test('R4 (unit/component): isStrictSlotTimersSection, ExamOutline current task, ExamScreen tabs, currentSlot tracking & recording lock', () => {
  // 1. isStrictSlotTimersSection contract
  const partOnlyTicket = makeTicketPayload({
    activeSectionId: 'sec-part',
    activeSlotId: 'slot-1', // even when backend echoes activeSlotId
    sections: [{ sectionId: 'sec-part', orderIndex: 1, title: 'Part Only', durationMinutes: 15, hasStrictSlotTimers: false, slotIds: ['slot-1', 'slot-2'], questionIds: ['q1', 'q2'] }],
    sectionStates: [{ sectionStateId: 'ss-1', sectionId: 'sec-part', sectionOrderIndex: 1, status: 'IN_PROGRESS' }],
    slotStates: [
      { slotId: 'slot-1', sectionId: 'sec-part', slotOrderInSection: 1, status: 'IN_PROGRESS', allocatedSeconds: null },
      { slotId: 'slot-2', sectionId: 'sec-part', slotOrderInSection: 2, status: 'NOT_STARTED', allocatedSeconds: null },
    ],
    questions: [
      { questionId: 'q1', sectionId: 'sec-part', structureSlotId: 'slot-1', orderIndex: 1, title: 'Q1', content: 'C1', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null },
      { questionId: 'q2', sectionId: 'sec-part', structureSlotId: 'slot-2', orderIndex: 2, title: 'Q2', content: 'C2', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null },
    ],
  })
  assert.equal(isStrictSlotTimersSection(partOnlyTicket), false)

  const strictTicket = {
    ...partOnlyTicket,
    sections: [{ ...partOnlyTicket.sections[0], hasStrictSlotTimers: true }],
  }
  assert.equal(isStrictSlotTimersSection(strictTicket), true)

  // Synthetic fallback when hasStrictSlotTimers omitted (preserves exam-workspace.test.mjs:139-146)
  const syntheticOmitted = {
    ...partOnlyTicket,
    sections: [{ sectionId: 'sec-part', orderIndex: 1, title: 'Part', durationMinutes: 15, slotIds: ['slot-1'], questionIds: ['q1'] }],
  }
  assert.equal(isStrictSlotTimersSection(syntheticOmitted), true)
  assert.equal(isStrictSlotTimersSection({ ...syntheticOmitted, activeSlotId: null }), false)

  // firstQuestionIndexForActiveScope ignores activeSlotId on Part-only section
  assert.equal(firstQuestionIndexForActiveScope(partOnlyTicket, ['q1']), 1)
  assert.equal(firstQuestionIndexForActiveScope(strictTicket, ['q1']), 0)

  // 2. ExamOutline renders clickable buttons for Part-only, preserves <b>Bài X</b><span>Y câu</span>, and updates is-current to jumped-to question
  const outlineAtQ2 = renderToStaticMarkup(
    React.createElement(ExamOutline, {
      ticket: partOnlyTicket,
      question: partOnlyTicket.questions[1],
      questionIndex: 1,
      activeQuestionItemId: null,
      sectionRemainingSeconds: 600,
      onSelectQuestion() {},
      navigationDisabled: false,
    }),
  )
  assert.match(outlineAtQ2, /section-task-summary "><b>Bài 1<\/b><span>1 câu/)
  assert.match(outlineAtQ2, /section-task-summary is-current"><b>Bài 2<\/b><span>1 câu/)

  // The outline shows position within a multi-question task
  const multiQSlotTicket = {
    ...partOnlyTicket,
    sections: [{ sectionId: 'sec-part', orderIndex: 1, title: 'Part', durationMinutes: 15, hasStrictSlotTimers: false, slotIds: ['slot-1'], questionIds: ['q1', 'q2'] }],
    questions: [
      { ...partOnlyTicket.questions[0], structureSlotId: 'slot-1' },
      { ...partOnlyTicket.questions[1], structureSlotId: 'slot-1' },
    ],
  }
  const multiQOutline = renderToStaticMarkup(
    React.createElement(ExamOutline, {
      ticket: multiQSlotTicket,
      question: multiQSlotTicket.questions[1],
      questionIndex: 1,
      activeQuestionItemId: null,
      sectionRemainingSeconds: 600,
      onSelectQuestion() {},
      navigationDisabled: false,
    }),
  )
  assert.match(multiQOutline, /<span>2 câu<\/span>/)
  assert.match(multiQOutline, /Câu 2\/2/)

  // 3. ExamScreen renders task tabs, updates workLocation Bài 2 even when activeSlotId === 'slot-1', uses Part-only advance label, and locks recording for other questions
  const examAtQ2 = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(partOnlyTicket.questions[1], {
      ticketOverrides: partOnlyTicket,
      questionIndex: 1,
      completedMainIds: ['q1'],
      completedMainCount: 1,
      onSelectQuestion() {},
      recording: true,
      activeRecordingQuestionId: 'q1',
    })),
  )
  assert.match(examAtQ2, /<nav class="section-tabs"/)
  assert.match(examAtQ2, /<span>Bài 2<\/span>/)
  assert.match(examAtQ2, /Nộp bài →/)
  assert.match(examAtQ2, /class="task-tab"[^>]*disabled=""/)
  // Recording active on q1 pauses/disables mic on q2
  assert.match(examAtQ2, /<button[^>]*class="practice-mic-orb[^"]*"[^>]*disabled=""/)
})

test('R4 (mounted App): free Part-only navigation without completeSlot, undefined pendingText guard, recording lock, and cross-question/ticket writing draft flush & stale purge', async () => {
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()
  const indexedDb = createFakeIndexedDb()
  const completeSlotCalls = []
  const completeSectionCalls = []
  const writingDraftCalls = []
  const answerCalls = []
  const submitCalls = []
  let activeSectionId = 'sec-1'
  let sectionStates = [
    { sectionStateId: 'ss-1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 600, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 600 },
    { sectionStateId: 'ss-2', sectionId: 'sec-2', sectionOrderIndex: 2, status: 'NOT_STARTED', allocatedSeconds: 600, carryOverSeconds: 0, startedAt: null, deadlineUtc: null, remainingSeconds: 600 },
  ]

  // Pre-seed a stale local draft for q-finalized (already finalized on server) to verify purge without 409
  await new Promise((resolve, reject) => {
    const prevIdb = globalThis.indexedDB
    globalThis.indexedDB = indexedDb
    saveWritingDraft({
      ticketId: 't-r4-app',
      questionId: 'q-finalized',
      questionItemId: null,
      writtenAnswerText: 'Stale local copy of already submitted writing',
      draftVersion: 1,
      timeSpentSeconds: 10,
      contentHash: 'stale-hash',
      updatedAt: nowIso,
    }).then(() => {
      globalThis.indexedDB = prevIdb
      resolve()
    }, (err) => {
      globalThis.indexedDB = prevIdb
      reject(err)
    })
  })

  await withMountedApp(
    async (url, init = {}) => {
      const urlStr = String(url)
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-r4', refreshToken: 'ref-r4', expiresIn: 900, mustChangePassword: false,
          user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV R4', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse(makeTicketPayload({
          id: 't-r4-app',
          startTime: nowIso,
          endTime: endIso,
          serverNowUtc: nowIso,
          examStartedAt: nowIso,
          examDeadlineUtc: endIso,
          activeSectionId,
          activeSlotId: 'slot-1',
          sections: [
            { sectionId: 'sec-1', orderIndex: 1, title: 'Phần 1', durationMinutes: 10, hasStrictSlotTimers: false, slotIds: ['slot-1', 'slot-2', 'slot-3', 'slot-4'], questionIds: ['q-write-untouched', 'q-write-1', 'q-oral-2', 'q-finalized'] },
            { sectionId: 'sec-2', orderIndex: 2, title: 'Phần 2', durationMinutes: 10, hasStrictSlotTimers: false, slotIds: ['slot-5'], questionIds: ['q-sec2-oral'] },
          ],
          sectionStates,
          slotStates: [
            { slotStateId: 'st-1', sectionStateId: 'ss-1', slotId: 'slot-1', sectionId: 'sec-1', slotOrderInSection: 1, status: 'IN_PROGRESS', allocatedSeconds: null, carryOverSeconds: 0, remainingSeconds: 0, audioPlayCount: 0 },
            { slotStateId: 'st-2', sectionStateId: 'ss-1', slotId: 'slot-2', sectionId: 'sec-1', slotOrderInSection: 2, status: 'NOT_STARTED', allocatedSeconds: null, carryOverSeconds: 0, remainingSeconds: 0, audioPlayCount: 0 },
            { slotStateId: 'st-3', sectionStateId: 'ss-1', slotId: 'slot-3', sectionId: 'sec-1', slotOrderInSection: 3, status: 'NOT_STARTED', allocatedSeconds: null, carryOverSeconds: 0, remainingSeconds: 0, audioPlayCount: 0 },
            { slotStateId: 'st-4', sectionStateId: 'ss-1', slotId: 'slot-4', sectionId: 'sec-1', slotOrderInSection: 4, status: 'NOT_STARTED', allocatedSeconds: null, carryOverSeconds: 0, remainingSeconds: 0, audioPlayCount: 0 },
            { slotStateId: 'st-5', sectionStateId: 'ss-2', slotId: 'slot-5', sectionId: 'sec-2', slotOrderInSection: 1, status: 'NOT_STARTED', allocatedSeconds: null, carryOverSeconds: 0, remainingSeconds: 0, audioPlayCount: 0 },
          ],
          questions: [
            { questionId: 'q-write-untouched', structureSlotId: 'slot-1', sectionId: 'sec-1', orderIndex: 1, title: 'Untouched Essay', content: 'Optional essay 1.', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC', items: [] },
            { questionId: 'q-write-1', structureSlotId: 'slot-2', sectionId: 'sec-1', orderIndex: 2, title: 'Main Essay', content: 'Write about CQRS.', bloomLevel: 'Apply', difficulty: 'medium', imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC', items: [] },
            { questionId: 'q-oral-2', structureSlotId: 'slot-3', sectionId: 'sec-1', orderIndex: 3, title: 'Oral Question', content: 'Explain Clean Architecture.', bloomLevel: 'Apply', difficulty: 'medium', imageUrl: null, imageDescription: null, archetypeCode: 'ORAL_STANDARD', inputMode: 'VoiceOnly', items: [] },
            {
              questionId: 'q-finalized', structureSlotId: 'slot-4', sectionId: 'sec-1', orderIndex: 4, title: 'Already Submitted Essay', content: 'Done earlier.', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC', items: [],
              savedWritingDraft: { submissionId: 'sub-fin', questionId: 'q-finalized', questionItemId: null, writtenAnswerText: 'Finalized server essay', draftVersion: 2, savedAt: nowIso, isSubmitted: true, isFinalized: true },
            },
            { questionId: 'q-sec2-oral', structureSlotId: 'slot-5', sectionId: 'sec-2', orderIndex: 5, title: 'Section 2 Oral', content: 'Explain CAP theorem.', bloomLevel: 'Evaluate', difficulty: 'hard', imageUrl: null, imageDescription: null, archetypeCode: 'ORAL_STANDARD', inputMode: 'VoiceOnly', items: [] },
          ],
        }))
      }
      if (urlStr.endsWith('/check-in')) {
        return jsonResponse({ id: 't-r4-app', shiftId: 'shift-r15', studentId: 'sv-1', seatNumber: 4, ipAddress: '127.0.0.1', status: 'IN_PROGRESS', checkedInAt: nowIso, activeSessionToken: 'sess-r4' })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-r4-app')) {
        return jsonResponse({ ticketId: 't-r4-app', shiftId: 'shift-r15', status: 'IN_PROGRESS', isExamPublished: true, isKioskLocked: false, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4, serverNowUtc: nowIso, deviceId: 'oes-win-r15test11112222333344', deviceUnlockCount: 0, activeSectionId, activeSlotId: 'slot-1', sectionStates, followUps: [] })
      }
      if (urlStr.endsWith('/heartbeat')) {
        return jsonResponse({ ticketId: 't-r4-app', shiftId: 'shift-r15', ticketStatus: 'IN_PROGRESS', shiftStatus: 'in_progress', serverUtcNow: nowIso, remainingShiftSeconds: 3600, isLocked: false, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null })
      }
      if (urlStr.includes('/slots/') && urlStr.endsWith('/complete')) {
        completeSlotCalls.push(urlStr)
        return jsonResponse({}, 500)
      }
      if (urlStr.includes('/writing-draft')) {
        const qId = urlStr.split('/questions/')[1].split('/')[0]
        writingDraftCalls.push({ qId, text: body?.writtenAnswerText })
        return jsonResponse({ submissionId: `sub-${qId}`, ticketId: 't-r4-app', questionId: qId, questionItemId: null, draftVersion: body.draftVersion, wordCount: 5, savedAt: nowIso, idempotentReplay: false })
      }
      if (urlStr.includes('/audio-upload-authorizations')) {
        const qId = urlStr.split('/questions/')[1].split('/')[0]
        return jsonResponse({ objectKey: `kiosk/${qId}.webm`, fileName: `${qId}.webm`, uploadUrl: 'https://r2.test/up', expiresAt: endIso, requiredHeaders: { 'Content-Type': 'audio/webm' }, recordingLeaseToken: `lease-${qId}` })
      }
      if (urlStr.endsWith('/speech/stt')) {
        return jsonResponse({ text: 'Clean architecture isolates domain.' })
      }
      if (urlStr.includes('/answers')) {
        const qId = urlStr.split('/questions/')[1].split('/')[0]
        answerCalls.push({ qId, writtenAnswerText: body?.writtenAnswerText ?? null })
        if (qId === 'q-finalized') {
          return jsonResponse({ status: 409, errorCode: 'SUBMISSION_ALREADY_EXISTS', detail: 'Already exists' }, 409)
        }
        return jsonResponse({ submissionId: `sub-${qId}`, ticketId: 't-r4-app', questionId: qId, questionItemId: null, followUpIndex: 0, audioObjectKey: body?.audioObjectKey ?? null, audioHashSha256: body?.audioHashSha256 ?? null, status: 'RECORDED', writtenAnswerText: body?.writtenAnswerText, canRequestFollowUp: false })
      }
      if (urlStr.endsWith('/sections/sec-1/complete')) {
        completeSectionCalls.push('sec-1')
        activeSectionId = 'sec-2'
        sectionStates = [
          { ...sectionStates[0], status: 'COMPLETED', completedAt: nowIso, completionReason: 'MANUAL_NEXT' },
          { ...sectionStates[1], status: 'IN_PROGRESS', startedAt: nowIso, deadlineUtc: endIso },
        ]
        return jsonResponse({
          ticketId: 't-r4-app', completedSection: sectionStates[0], nextSection: sectionStates[1],
          unusedSecondsCarriedOver: 0, activeSectionId: 'sec-2', activeSlotId: null, allSectionsFinished: false,
          serverUtcNow: nowIso, sectionStates, slotStates: [],
        })
      }
      if (urlStr.endsWith('/sections/sec-2/complete')) {
        completeSectionCalls.push('sec-2')
        sectionStates = [
          { ...sectionStates[0], status: 'COMPLETED' },
          { ...sectionStates[1], status: 'COMPLETED', completedAt: nowIso, completionReason: 'MANUAL_NEXT' },
        ]
        return jsonResponse({
          ticketId: 't-r4-app', completedSection: sectionStates[1], nextSection: null,
          unusedSecondsCarriedOver: 0, activeSectionId: null, activeSlotId: null, allSectionsFinished: true,
          serverUtcNow: nowIso, sectionStates, slotStates: [],
        })
      }
      if (urlStr.endsWith('/tickets/t-r4-app/submission')) {
        submitCalls.push(urlStr)
        return jsonResponse({ ticketId: 't-r4-app', status: 'SUBMITTED', submittedAt: nowIso, submissionCount: 3, isKioskLocked: true })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    },
    async ({ act, dom, container, waitUntilInAct, signInAndEnterPreCheck, completePreCheckAndStartExam, advancePerfNow }) => {
      await signInAndEnterPreCheck()
      await completePreCheckAndStartExam()

      // Lands on q-write-untouched (question 1). Switch immediately to Câu 2 (q-write-1) -> verifies undefined pendingText guard!
      await waitUntilInAct(() => /Optional essay 1\./.test(container.textContent), 'q-write-untouched rendered')
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Bài 2'))
      })
      await waitUntilInAct(() => /Write about CQRS\./.test(container.textContent), 'switched to q-write-1 without TypeError')
      assert.equal(completeSlotCalls.length, 0)

      // Type in q-write-1 and immediately switch to Câu 3 (q-oral-2) before 3s debounce -> local draft flushed on switch
      const textarea = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
      assert.ok(textarea)
      await act(async () => {
        dom.setInputValue(textarea, 'CQRS separates read and write models.')
      })
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Bài 3'))
        await new Promise((r) => setTimeout(r, 15))
      })
      await waitUntilInAct(() => /Explain Clean Architecture\./.test(container.textContent), 'switched to q-oral-2')
      assert.equal(completeSlotCalls.length, 0)
      const flushedLocalDraft = await loadWritingDraft('t-r4-app', 'q-write-1', null)
      assert.equal(flushedLocalDraft?.writtenAnswerText, 'CQRS separates read and write models.')

      // Start recording on q-oral-2 -> navigation buttons MUST be disabled
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Ghi âm'))
      })
      await waitUntilInAct(() => {
        const navBtns = dom.findAll(container, (n) => n.tagName === 'BUTTON' && n.className.includes('task-tab'))
        return navBtns.length > 0 && navBtns.every((b) => b.disabled)
      }, 'part nav disabled while recording')

      // Attempt to click disabled nav button -> stays on q-oral-2
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Bài 1'))
      })
      assert.match(container.textContent, /Explain Clean Architecture\./)

      // Stop recording and complete q-oral-2
      advancePerfNow(2_500)
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Dừng'))
      })
      await waitUntilInAct(() => answerCalls.some((a) => a.qId === 'q-oral-2'), 'q-oral-2 answer submitted')

      // Advance section 1 -> wait for writing recovery on q-write-untouched to finish so section-advance-btn is enabled,
      // then advance -> must flush switched-away q-write-1, purge stale q-finalized WITHOUT calling /answers for q-finalized, and never call completeSlot
      await waitUntilInAct(() => {
        const btn = dom.findButton(container, 'Hoàn thành phần →')
        return Boolean(btn && !btn.disabled)
      }, 'advance section button enabled')
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Hoàn thành phần →'))
      })
      await waitUntilInAct(() => Boolean(dom.findButton(container, 'Xác nhận hoàn thành phần')), 'section confirm modal')
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Xác nhận hoàn thành phần'))
      })
      await waitUntilInAct(() => /Explain CAP theorem\./.test(container.textContent), 'advanced to section 2')

      assert.equal(completeSlotCalls.length, 0, 'Part-only section must NEVER call POST .../slots/{slotId}/complete')
      assert.deepEqual(completeSectionCalls, ['sec-1'])
      assert.equal(writingDraftCalls.some(c => c.qId === 'q-write-untouched'), false)
      assert.ok(writingDraftCalls.some((c) => c.qId === 'q-write-1' && c.text === 'CQRS separates read and write models.'))
      assert.ok(answerCalls.some((a) => a.qId === 'q-write-1' && a.writtenAnswerText === 'CQRS separates read and write models.'))
      assert.equal(answerCalls.some((a) => a.qId === 'q-finalized'), false, 'Already-finalized target must be purged without calling /answers')
      assert.equal((await loadTicketWritingDrafts('t-r4-app')).length, 0, 'Stale finalized local draft must be purged')
    },
    { indexedDB: indexedDb },
  )
})

test('R4 (mounted App): submitExam scope="ticket" flushes pending unsubmitted writing draft from an earlier completed section and purges stale finalized draft', async () => {
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()
  const indexedDb = createFakeIndexedDb()
  const writingDraftCalls = []
  const answerCalls = []
  const submitCalls = []

  // Seed: 1 unsubmitted local draft from Section 1 + 1 stale local draft for already-finalized writing in Section 1
  const prevIdb = globalThis.indexedDB
  globalThis.indexedDB = indexedDb
  try {
    await saveWritingDraft({
      ticketId: 't-r4-ticket-flush',
      questionId: 'q-sec1-unsubmitted',
      questionItemId: null,
      writtenAnswerText: 'Unsubmitted essay preserved from section 1.',
      draftVersion: 2,
      timeSpentSeconds: 25,
      contentHash: 'unsub-hash',
      updatedAt: nowIso,
    })
    await saveWritingDraft({
      ticketId: 't-r4-ticket-flush',
      questionId: 'q-sec1-already-finalized',
      questionItemId: null,
      writtenAnswerText: 'Stale local draft of finalized question.',
      draftVersion: 1,
      timeSpentSeconds: 20,
      contentHash: 'stale-fin-hash',
      updatedAt: nowIso,
    })
  } finally {
    globalThis.indexedDB = prevIdb
  }

  await withMountedApp(
    async (url, init = {}) => {
      const urlStr = String(url)
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-r4-tf', refreshToken: 'ref-r4-tf', expiresIn: 900, mustChangePassword: false,
          user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV R4 TicketFlush', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse(makeTicketPayload({
          id: 't-r4-ticket-flush',
          startTime: nowIso,
          endTime: endIso,
          serverNowUtc: nowIso,
          examStartedAt: nowIso,
          examDeadlineUtc: endIso,
          activeSectionId: 'sec-2',
          sections: [
            { sectionId: 'sec-1', orderIndex: 1, title: 'Phần 1', durationMinutes: 10, hasStrictSlotTimers: false, slotIds: ['slot-1', 'slot-2'], questionIds: ['q-sec1-unsubmitted', 'q-sec1-already-finalized'] },
            { sectionId: 'sec-2', orderIndex: 2, title: 'Phần 2', durationMinutes: 10, hasStrictSlotTimers: false, slotIds: ['slot-3'], questionIds: ['q-sec2-only'] },
          ],
          sectionStates: [
            { sectionStateId: 'ss-1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'COMPLETED', allocatedSeconds: 600, carryOverSeconds: 0, startedAt: nowIso, completedAt: nowIso, completionReason: 'MANUAL_NEXT', remainingSeconds: 0 },
            { sectionStateId: 'ss-2', sectionId: 'sec-2', sectionOrderIndex: 2, status: 'IN_PROGRESS', allocatedSeconds: 600, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 600 },
          ],
          questions: [
            { questionId: 'q-sec1-unsubmitted', structureSlotId: 'slot-1', sectionId: 'sec-1', orderIndex: 1, title: 'Sec 1 Writing', content: 'Prompt 1.', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC', items: [] },
            {
              questionId: 'q-sec1-already-finalized', structureSlotId: 'slot-2', sectionId: 'sec-1', orderIndex: 2, title: 'Sec 1 Finalized', content: 'Prompt 2.', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC', items: [],
              savedWritingDraft: { submissionId: 'sub-fin-2', questionId: 'q-sec1-already-finalized', questionItemId: null, writtenAnswerText: 'Server finalized text', draftVersion: 3, savedAt: nowIso, isSubmitted: true, isFinalized: true },
            },
            { questionId: 'q-sec2-only', structureSlotId: 'slot-3', sectionId: 'sec-2', orderIndex: 3, title: 'Sec 2 Oral', content: 'Prompt 3.', bloomLevel: 'Apply', difficulty: 'easy', imageUrl: null, imageDescription: null, archetypeCode: 'ORAL_STANDARD', inputMode: 'VoiceOnly', items: [] },
          ],
        }))
      }
      if (urlStr.endsWith('/check-in')) {
        return jsonResponse({ id: 't-r4-ticket-flush', shiftId: 'shift-r15', studentId: 'sv-1', seatNumber: 4, ipAddress: '127.0.0.1', status: 'IN_PROGRESS', checkedInAt: nowIso, activeSessionToken: 'sess-r4-tf' })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-r4-ticket-flush')) {
        return jsonResponse({ ticketId: 't-r4-ticket-flush', shiftId: 'shift-r15', status: 'IN_PROGRESS', isExamPublished: true, isKioskLocked: false, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4, serverNowUtc: nowIso, deviceId: 'oes-win-r15test11112222333344', deviceUnlockCount: 0, activeSectionId: 'sec-2', followUps: [] })
      }
      if (urlStr.endsWith('/heartbeat')) {
        return jsonResponse({ ticketId: 't-r4-ticket-flush', shiftId: 'shift-r15', ticketStatus: 'IN_PROGRESS', shiftStatus: 'in_progress', serverUtcNow: nowIso, remainingShiftSeconds: 3600, isLocked: false, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null })
      }
      if (urlStr.includes('/writing-draft')) {
        const qId = urlStr.split('/questions/')[1].split('/')[0]
        writingDraftCalls.push({ qId, text: body?.writtenAnswerText })
        return jsonResponse({ submissionId: `sub-${qId}`, ticketId: 't-r4-ticket-flush', questionId: qId, questionItemId: null, draftVersion: body.draftVersion, wordCount: 5, savedAt: nowIso, idempotentReplay: false })
      }
      if (urlStr.includes('/answers')) {
        const qId = urlStr.split('/questions/')[1].split('/')[0]
        answerCalls.push({ qId, writtenAnswerText: body?.writtenAnswerText ?? null })
        return jsonResponse({ submissionId: `sub-${qId}`, ticketId: 't-r4-ticket-flush', questionId: qId, questionItemId: null, followUpIndex: 0, audioObjectKey: null, audioHashSha256: null, status: 'RECORDED', writtenAnswerText: body?.writtenAnswerText, canRequestFollowUp: false })
      }
      if (urlStr.endsWith('/sections/sec-2/complete')) {
        return jsonResponse({
          ticketId: 't-r4-ticket-flush',
          completedSection: { sectionStateId: 'ss-2', sectionId: 'sec-2', sectionOrderIndex: 2, status: 'COMPLETED', allocatedSeconds: 600, carryOverSeconds: 0, startedAt: nowIso, completedAt: nowIso, completionReason: 'MANUAL_NEXT', unusedSecondsCarriedOut: 0, remainingSeconds: 0 },
          nextSection: null,
          unusedSecondsCarriedOver: 0, activeSectionId: null, activeSlotId: null, allSectionsFinished: true,
          serverUtcNow: nowIso,
          sectionStates: [
            { sectionStateId: 'ss-1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'COMPLETED', allocatedSeconds: 600, carryOverSeconds: 0, remainingSeconds: 0 },
            { sectionStateId: 'ss-2', sectionId: 'sec-2', sectionOrderIndex: 2, status: 'COMPLETED', allocatedSeconds: 600, carryOverSeconds: 0, remainingSeconds: 0 },
          ],
          slotStates: [],
        })
      }
      if (urlStr.endsWith('/tickets/t-r4-ticket-flush/recovery')) return jsonResponse({ ticketId: 't-r4-ticket-flush', incidents: [], pendingCount: 0 })
    if (urlStr.endsWith('/tickets/t-r4-ticket-flush/submission') && init.method === 'GET') {
      const { createHash } = await import('node:crypto'); const hash = text => createHash('sha256').update(text).digest('hex')
      const answers = answerCalls.map(a => ({questionId:a.qId,submissionId:'sub-'+a.qId,sha256:hash(a.writtenAnswerText),answerKind:'WRITING'}))
      answers.push({ questionId:'q-sec1-already-finalized', submissionId:'sub-fin-2',
        sha256:hash('Server finalized text'), answerKind:'WRITING' })
      return jsonResponse({ ticketId: 't-r4-ticket-flush', status: 'SUBMITTED', submittedAt: new Date().toISOString(),
        examConfigVersion: 'a'.repeat(32) + '.1', totalSubmissions: answers.length, pendingSubmissions: 0, gradedSubmissions: 0, failedSubmissions: 0,
        requiredAnswers: answers.map(a => ({ ...a, state: 'RECEIVED', followUpIndex: 0 })) })
    }
    if (urlStr.endsWith('/tickets/t-r4-ticket-flush/submission')) {
        submitCalls.push(urlStr)
        return jsonResponse({ ticketId: 't-r4-ticket-flush', status: 'SUBMITTED', submittedAt: nowIso, submissionCount: 1, isKioskLocked: true })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    },
    async ({ act, dom, container, waitUntilInAct, signInAndEnterPreCheck, completePreCheckAndStartExam }) => {
      await signInAndEnterPreCheck()
      await completePreCheckAndStartExam()

      await waitUntilInAct(() => /Prompt 3\./.test(container.textContent), 'in section 2')
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Nộp bài →'))
      })
      await waitUntilInAct(() => Boolean(dom.findButton(container, 'Xác nhận nộp bài')), 'final submit confirm modal')
      await act(async () => {
        dom.clickEl(dom.findButton(container, 'Xác nhận nộp bài'))
      })
      await waitUntilInAct(() => submitCalls.length === 1, 'exam submitted')

      assert.ok(
        writingDraftCalls.some((c) => c.qId === 'q-sec1-unsubmitted' && c.text === 'Unsubmitted essay preserved from section 1.'),
        'submitExam scope="ticket" must sync pending unsubmitted writing draft from section 1',
      )
      assert.ok(
        answerCalls.some((a) => a.qId === 'q-sec1-unsubmitted' && a.writtenAnswerText === 'Unsubmitted essay preserved from section 1.'),
        'submitExam scope="ticket" must finalize pending unsubmitted writing draft from section 1',
      )
      assert.equal(answerCalls.some((a) => a.qId === 'q-sec1-already-finalized'), false)
      assert.equal((await loadTicketWritingDrafts('t-r4-ticket-flush')).length, 0)
    },
    { indexedDB: indexedDb },
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// R5: DTOs, TEXT_WRITING restore, hide Bài clock, isSuspended precedence & 0.3.0
// ─────────────────────────────────────────────────────────────────────────────

test('R5 (unit/component): DTO normalization, isWritingDraftFinalized, ExamScreen writing restore, ExamSessionInfo Bài clock & version 0.3.0', async () => {
  // 1. ApiClient normalization of isSubmitted/isFinalized, items[].savedWritingDraft, and isSuspended
  const originalFetch = globalThis.fetch
  let nextResponse = null
  globalThis.fetch = async () => jsonResponse(nextResponse)

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })

    nextResponse = makeTicketPayload({
      isSuspended: true,
      questions: [
        {
          questionId: 'q-w-single',
          orderIndex: 1,
          title: 'Single Writing',
          content: 'Essay 1',
          bloomLevel: 'Create',
          difficulty: 'hard',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'TEXT_WRITING',
          gradingMode: 'TEXT_RUBRIC',
          savedWritingDraft: {
            submissionId: 'sub-root',
            questionId: 'q-w-single',
            questionItemId: null,
            writtenAnswerText: 'Root submitted essay',
            draftVersion: 3,
            savedAt: '2026-12-17T08:04:00Z',
            isSubmitted: true,
          },
          items: [],
        },
        {
          questionId: 'q-w-multi',
          orderIndex: 2,
          title: 'Multi Writing',
          content: 'Essay parts',
          bloomLevel: 'Create',
          difficulty: 'hard',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'TEXT_WRITING',
          gradingMode: 'TEXT_RUBRIC',
          items: [
            {
              id: 'w-item-1',
              orderIndex: 1,
              promptText: 'Part A',
              internalWeight: 0.5,
              savedWritingDraft: {
                submissionId: 'sub-i1',
                questionId: 'q-w-multi',
                questionItemId: 'w-item-1',
                writtenAnswerText: 'Item 1 submitted',
                draftVersion: 1,
                savedAt: '2026-12-17T08:04:10Z',
                isFinalized: true,
              },
            },
            {
              id: 'w-item-2',
              orderIndex: 2,
              promptText: 'Part B',
              internalWeight: 0.5,
              savedWritingDraft: {
                submissionId: 'sub-i2',
                questionId: 'q-w-multi',
                questionItemId: 'w-item-2',
                writtenAnswerText: 'Item 2 draft',
                draftVersion: 2,
                savedAt: '2026-12-17T08:04:20Z',
                isSubmitted: false,
                isFinalized: false,
              },
            },
          ],
        },
      ],
    })

    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.isSuspended, true)
    assert.deepEqual(ticket.questions[0].savedWritingDraft?.isSubmitted, true)
    assert.deepEqual(ticket.questions[0].savedWritingDraft?.isFinalized, true)
    assert.equal(ticket.questions[1].items?.[0]?.savedWritingDraft?.isSubmitted, true)
    assert.equal(ticket.questions[1].items?.[0]?.savedWritingDraft?.isFinalized, true)
    assert.equal(ticket.questions[1].items?.[1]?.savedWritingDraft?.isSubmitted, false)
    assert.equal(ticket.questions[1].items?.[1]?.savedWritingDraft?.isFinalized, false)

    // resolveCompletedMainQuestionIds marks q-w-single done (even with followUps=[]), and keeps q-w-multi incomplete until all items finalized
    assert.equal(isWritingDraftFinalized(ticket.questions[0].savedWritingDraft), true)
    assert.equal(isWritingDraftFinalized(ticket.questions[1].items?.[1]?.savedWritingDraft), false)
    assert.deepEqual(resolveCompletedMainQuestionIds(ticket.questions, [], []), ['q-w-single'])

    const allItemsDone = [
      ticket.questions[0],
      {
        ...ticket.questions[1],
        items: ticket.questions[1].items.map((item) => ({
          ...item,
          savedWritingDraft: { ...item.savedWritingDraft, isSubmitted: true, isFinalized: true },
        })),
      },
    ]
    assert.deepEqual(resolveCompletedMainQuestionIds(allItemsDone, [], []), ['q-w-single', 'q-w-multi'])

    // normalizeTicketState & normalizeHeartbeatResponse parse isSuspended
    nextResponse = {
      ticketId: 't-1', shiftId: 's-1', status: 'SUBMITTED', isExamPublished: true, isKioskLocked: false,
      isSuspended: true, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4,
      serverNowUtc: '2026-12-17T08:05:00Z', deviceId: null, deviceLockedAt: null, deviceUnlockCount: 0, followUps: [],
    }
    const state = await client.getTicketState('t-1')
    assert.equal(state.isSuspended, true)

    nextResponse = {
      ticketId: 't-1', shiftId: 's-1', ticketStatus: 'SUBMITTED', shiftStatus: 'in_progress',
      serverUtcNow: '2026-12-17T08:05:00Z', remainingShiftSeconds: 600,
      isLocked: false, isSuspended: true, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null,
    }
    const heartbeat = await client.sendHeartbeat('t-1', {})
    assert.equal(heartbeat.isSuspended, true)
    assert.equal(heartbeat.isLocked, true)
    assert.equal(heartbeat.shouldTerminateExam, true)

    // 2. ExamScreen renders submitted single & multi-item TEXT_WRITING disabled with saved text visible
    const singleSubmittedHtml = renderToStaticMarkup(
      React.createElement(ExamScreen, makeExamProps(ticket.questions[0], {
        completedMainIds: ['q-w-single'],
        completedMainCount: 1,
      })),
    )
    assert.match(singleSubmittedHtml, /Root submitted essay/)
    assert.match(singleSubmittedHtml, /<textarea[^>]*disabled=""[^>]*aria-label="Nội dung bài viết"|<textarea[^>]*aria-label="Nội dung bài viết"[^>]*disabled=""/)
    assert.match(singleSubmittedHtml, /Đã nộp bài viết/)

    const multiItem1SubmittedHtml = renderToStaticMarkup(
      React.createElement(ExamScreen, makeExamProps(ticket.questions[1], {
        activeQuestionItemId: 'w-item-1',
        submittedQuestionItemIds: ['w-item-1'],
        submittedItemAnswers: { 'w-item-1': 'Item 1 submitted' },
      })),
    )
    assert.match(multiItem1SubmittedHtml, /Item 1 submitted/)
    assert.match(multiItem1SubmittedHtml, /Đã nộp bài viết/)
    assert.match(multiItem1SubmittedHtml, /<textarea[^>]*disabled=""/)

    const multiItem2EditableHtml = renderToStaticMarkup(
      React.createElement(ExamScreen, makeExamProps(ticket.questions[1], {
        activeQuestionItemId: 'w-item-2',
        submittedQuestionItemIds: ['w-item-1'],
        submittedItemAnswers: { 'w-item-1': 'Item 1 submitted' },
      })),
    )
    assert.match(multiItem2EditableHtml, /Item 2 draft/)
    assert.match(multiItem2EditableHtml, /Hoàn thành bài viết →/)
    assert.doesNotMatch(multiItem2EditableHtml, /Đã nộp bài viết/)
  } finally {
    globalThis.fetch = originalFetch
  }

  // 3. ExamSessionInfo hides Bài clock box when slotRemainingSeconds === null
  const untimedInfoHtml = renderToStaticMarkup(
    React.createElement(ExamSessionInfo, {
      ticket: makeTicketPayload(),
      studentName: 'SV Test',
      studentCode: 'SE001',
      examRemainingSeconds: 900,
      sectionRemainingSeconds: 400,
      slotRemainingSeconds: null,
      hasSections: true,
      isOnline: true,
      pendingTurnDraftsCount: 0,
      onEmergencyExit() {},
      children: null,
    }),
  )
  assert.match(untimedInfoHtml, /aria-label="Thời gian toàn bài"/)
  assert.match(untimedInfoHtml, /aria-label="Thời gian Phần"/)
  assert.doesNotMatch(untimedInfoHtml, /aria-label="Thời gian Bài"/)

  const timedInfoHtml = renderToStaticMarkup(
    React.createElement(ExamSessionInfo, {
      ticket: makeTicketPayload(),
      studentName: 'SV Test',
      studentCode: 'SE001',
      examRemainingSeconds: 900,
      sectionRemainingSeconds: 400,
      slotRemainingSeconds: 45,
      hasSections: true,
      isOnline: true,
      pendingTurnDraftsCount: 0,
      onEmergencyExit() {},
      children: null,
    }),
  )
  assert.match(timedInfoHtml, /aria-label="Thời gian Bài"/)
  assert.match(timedInfoHtml, /00:45/)

  // 4. package.json & package-lock.json version === "0.3.0"
  const pkg = readJson('package.json')
  const lock = readJson('package-lock.json')
  assert.equal(pkg.version, '0.3.0')
  assert.equal(lock.version, '0.3.0')
  assert.equal(lock.packages?.['']?.version, '0.3.0')
})

test('R5 (mounted App): startExam() hydrates progress/saved TEXT_WRITING identically to syncTicketStateFromServer and renders submitted writing disabled', async () => {
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()
  let hasStarted = false

  await withMountedApp(
    async (url) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-r5', refreshToken: 'ref-r5', expiresIn: 900, mustChangePassword: false,
          user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV R5', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse(makeTicketPayload({
          id: 't-r5-start',
          startTime: nowIso,
          endTime: endIso,
          serverNowUtc: nowIso,
          examStartedAt: hasStarted ? nowIso : null,
          examDeadlineUtc: hasStarted ? endIso : null,
          activeSectionId: 'sec-1',
          sections: [{ sectionId: 'sec-1', orderIndex: 1, title: 'Phần 1', durationMinutes: 20, hasStrictSlotTimers: false, slotIds: ['slot-1', 'slot-2'], questionIds: ['q-done-writing', 'q-next-writing'] }],
          sectionStates: [{ sectionStateId: 'ss-1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 1200, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 1200 }],
          questions: [
            {
              questionId: 'q-done-writing', structureSlotId: 'slot-1', sectionId: 'sec-1', orderIndex: 1,
              title: 'Submitted Essay', content: 'First prompt.', bloomLevel: 'Create', difficulty: 'hard',
              imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC',
              savedWritingDraft: { submissionId: 'sub-1', questionId: 'q-done-writing', questionItemId: null, writtenAnswerText: 'Previously submitted essay text.', draftVersion: 2, savedAt: nowIso, isSubmitted: true, isFinalized: true },
              items: [],
            },
            {
              questionId: 'q-next-writing', structureSlotId: 'slot-2', sectionId: 'sec-1', orderIndex: 2,
              title: 'Second Essay', content: 'Second prompt.', bloomLevel: 'Create', difficulty: 'medium',
              imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC',
              items: [],
            },
          ],
        }))
      }
      if (urlStr.endsWith('/check-in')) {
        return jsonResponse({ id: 't-r5-start', shiftId: 'shift-r15', studentId: 'sv-1', seatNumber: 4, ipAddress: '127.0.0.1', status: 'IN_PROGRESS', checkedInAt: nowIso, activeSessionToken: 'sess-r5' })
      }
      if (urlStr.endsWith('/official-exams/tickets/t-r5-start')) {
        return jsonResponse({ ticketId: 't-r5-start', shiftId: 'shift-r15', status: 'IN_PROGRESS', isExamPublished: true, isKioskLocked: false, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4, serverNowUtc: nowIso, deviceId: 'oes-win-r15test11112222333344', deviceUnlockCount: 0, activeSectionId: 'sec-1', followUps: [] })
      }
      if (urlStr.endsWith('/start')) {
        hasStarted = true
        return jsonResponse({
          ticketId: 't-r5-start', examStartedAt: nowIso, examDeadlineUtc: endIso,
          activeSectionId: 'sec-1', activeSlotId: null, activeSlotDeadlineUtc: null, autoSubmittedOnTimeout: false,
        })
      }
      if (urlStr.endsWith('/heartbeat')) {
        return jsonResponse({ ticketId: 't-r5-start', shiftId: 'shift-r15', ticketStatus: 'IN_PROGRESS', shiftStatus: 'in_progress', serverUtcNow: nowIso, remainingShiftSeconds: 3600, isLocked: false, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null })
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    },
    async ({ act, dom, container, waitUntilInAct, signInAndEnterPreCheck, completePreCheckAndStartExam }) => {
      await signInAndEnterPreCheck()
      await completePreCheckAndStartExam()

      // startExam() must hydrate completedMainIds and advance to first unsubmitted question (q-next-writing)
      await waitUntilInAct(() => /Second prompt\./.test(container.textContent), 'startExam jumps to first unsubmitted question')

      // Jumping back to Câu 1 (q-done-writing) shows submitted writing disabled with saved text visible
      const partNavBtn1 = dom.findAll(
        container,
        (n) => n.tagName === 'BUTTON' && n.className.includes('task-tab') && n.textContent.includes('Bài 1'),
      )[0]
      assert.ok(partNavBtn1, 'Part nav button Câu 1 must be rendered')
      await act(async () => {
        dom.clickEl(partNavBtn1)
      })
      await waitUntilInAct(() => /First prompt\./.test(container.textContent), 'switched back to q-done-writing')

      const textarea = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
      assert.ok(textarea)
      assert.equal(textarea.disabled, true)
      assert.equal(textarea.value, 'Previously submitted essay text.')
      assert.ok(dom.findButton(container, 'Đã nộp bài viết')?.disabled)
    },
  )
})

test('R5 (mounted App): isSuspended === true takes precedence over submittedStatuses and routes to BlockedScreen', async () => {
  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()

  await withMountedApp(
    async (url) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/auth/kiosk/password-login')) {
        return jsonResponse({
          accessToken: 'acc-susp', refreshToken: 'ref-susp', expiresIn: 900, mustChangePassword: false,
          user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV Suspended', role: 'student' },
        })
      }
      if (urlStr.endsWith('/official-exams/tickets/current')) {
        return jsonResponse(makeTicketPayload({
          id: 't-r5-susp',
          startTime: nowIso,
          endTime: endIso,
          serverNowUtc: nowIso,
          status: 'SUBMITTED',
          isSuspended: true,
          isKioskLocked: false,
          questions: [],
        }))
      }
      throw new Error(`Unexpected fetch URL: ${urlStr}`)
    },
    async ({ container, waitUntilInAct, signInAndEnterPreCheck }) => {
      await signInAndEnterPreCheck()
      await waitUntilInAct(() => /Phiên thi đã được khóa từ hệ thống/.test(container.textContent), 'suspended routes to BlockedScreen')
      assert.match(container.textContent, /đình chỉ/)
      assert.doesNotMatch(container.textContent, /Bài làm đã được lưu an toàn/)
    },
  )
})
