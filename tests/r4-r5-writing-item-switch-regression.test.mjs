import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'

const require = createRequire(import.meta.url)

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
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
    set value(v) { this._value = String(v ?? '') }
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
      if (selector === '[role="dialog"]') return findAll(this, (n) => n.tagName && n.getAttribute?.('role') === 'dialog')
      if (selector.includes('button')) return findAll(this, (n) => n.tagName === 'BUTTON' && !n.disabled)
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

test('R4/R5 regression: switching sub-items within multi-item TEXT_WRITING before 3s debounce must preserve typed draft', async () => {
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
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener() {},
    removeEventListener() {},
    kioskApi: {
      getRuntimeInfo: async () => ({
        appName: 'Oral Exam Desktop Kiosk',
        appVersion: '0.3.0',
        isPackaged: false,
        isKioskMode: false,
        altTabTestMode: false,
        platform: 'win32',
        apiBaseUrl: 'http://127.0.0.1:5000/api/v1',
        deviceId: 'oes-win-regtest111222333444',
        kioskVersion: 'desktop-kiosk-0.3.0',
        displayCount: 1,
        isFullscreen: true,
        windowsAgentAvailable: true,
      }),
      getSecuritySnapshot: async () => ({
        deviceId: 'oes-win-regtest111222333444',
        displayCount: 1,
        isFullscreen: true,
        windowsAgent: {
          deviceFingerprint: 'oes-win-regtest111222333444',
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
      onSecurityEvent: () => () => {},
    },
  }
  dom.doc.defaultView = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.indexedDB = createFakeIndexedDb()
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
  globalThis.AudioContext = class {
    currentTime = 0
    destination = {}
    resume() { return Promise.resolve() }
    createAnalyser() { return { fftSize: 2048, getByteTimeDomainData: (arr) => arr.fill(180) } }
    createMediaStreamSource() { return { connect() {} } }
    close() { return Promise.resolve() }
  }
  globalThis.MediaRecorder = class {
    static isTypeSupported(mimeType) { return mimeType === 'audio/webm' }
    start() {}
    stop() {}
  }

  const nowIso = new Date().toISOString()
  const endIso = new Date(Date.now() + 3_600_000).toISOString()
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.endsWith('/auth/kiosk/password-login')) {
      return jsonResponse({
        accessToken: 'acc', refreshToken: 'ref', expiresIn: 900, mustChangePassword: false,
        user: { id: 'sv-1', email: 'sv@fpt.edu.vn', fullName: 'SV Test', role: 'student' },
      })
    }
    if (u.endsWith('/official-exams/tickets/current')) {
      return jsonResponse({
        id: 't-item-switch', shiftId: 'shift-1', shiftName: 'Ca 1', roomLab: 'P301',
        startTime: nowIso, endTime: endIso, shiftStatus: 'in_progress', requiredKioskVersion: '0.3.0', examConfigVersion: 'a'.repeat(32) + '.1', sessionTitle: 'SWD',
        courseCode: 'SWD392', studentId: 'sv-1', seatNumber: 1, status: 'IN_PROGRESS',
        examInputMode: 'VoiceOnly', transcriptBufferSeconds: 0, hasFollowUp: false, maxFollowUpQuestions: 0,
        serverNowUtc: nowIso, isExamPublished: true, examStartedAt: nowIso, examDeadlineUtc: endIso,
        activeSectionId: 'sec-1',
        sections: [{ sectionId: 'sec-1', orderIndex: 1, title: 'P1', durationMinutes: 15, hasStrictSlotTimers: false, slotIds: ['s1'], questionIds: ['q-multi'] }],
        sectionStates: [{ sectionStateId: 'ss1', sectionId: 'sec-1', sectionOrderIndex: 1, status: 'IN_PROGRESS', allocatedSeconds: 900, carryOverSeconds: 0, startedAt: nowIso, deadlineUtc: endIso, remainingSeconds: 900 }],
        questions: [{
          questionId: 'q-multi', structureSlotId: 's1', sectionId: 'sec-1', orderIndex: 1,
          title: 'Multi Writing', content: 'Context', bloomLevel: 'Apply', difficulty: 'medium',
          imageUrl: null, imageDescription: null, archetypeCode: 'TEXT_WRITING', gradingMode: 'TEXT_RUBRIC',
          items: [
            { id: 'item-1', orderIndex: 1, promptText: 'Prompt Item 1', internalWeight: 0.5 },
            { id: 'item-2', orderIndex: 2, promptText: 'Prompt Item 2', internalWeight: 0.5 },
          ],
        }],
      })
    }
    if (u.endsWith('/check-in')) {
      return jsonResponse({ id: 't-item-switch', shiftId: 'shift-1', studentId: 'sv-1', seatNumber: 1, ipAddress: '127.0.0.1', status: 'IN_PROGRESS', checkedInAt: nowIso, activeSessionToken: 'st' })
    }
    if (u.endsWith('/official-exams/tickets/t-item-switch')) {
      return jsonResponse({ ticketId: 't-item-switch', shiftId: 'shift-1', status: 'IN_PROGRESS', isExamPublished: true, isKioskLocked: false, violationCount: 0, maxViolations: 3, lockThreshold: 4, remainingStrikes: 4, serverNowUtc: nowIso, deviceId: 'oes-win-regtest111222333444', deviceUnlockCount: 0, activeSectionId: 'sec-1', followUps: [] })
    }
    if (u.endsWith('/heartbeat')) {
      return jsonResponse({ ticketId: 't-item-switch', shiftId: 'shift-1', ticketStatus: 'IN_PROGRESS', shiftStatus: 'in_progress', serverUtcNow: nowIso, remainingShiftSeconds: 3600, isLocked: false, deviceUnlockRequired: false, shouldTerminateExam: false, notice: null })
    }
    throw new Error(`Unexpected fetch URL: ${u}`)
  }

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)
  const waitUntilInAct = async (predicate, label, maxAttempts = 120) => {
    for (let attempt = 0; attempt < maxAttempts && !predicate(); attempt += 1) {
      await act(async () => { await new Promise((r) => setTimeout(r, 5)) })
    }
    assert.ok(predicate(), `Timed out waiting for: ${label}`)
  }

  try {
    await act(async () => { root.render(React.createElement(App)); await new Promise((r) => setTimeout(r, 10)) })
    await waitUntilInAct(() => Boolean(dom.findById(container, 'username')), 'sign-in')
    await act(async () => {
      dom.setInputValue(dom.findById(container, 'username'), 'sv001')
      dom.setInputValue(dom.findById(container, 'password'), 'Password123!')
    })
    await act(async () => {
      await dom.submitForm(dom.findAll(container, (n) => n.tagName === 'FORM')[0])
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Kiểm tra')), 'pre-check')
    await act(async () => { dom.clickEl(dom.findButton(container, 'Kiểm tra')) })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Kiểm tra lại')), 'mic ready')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Hoàn tất kiểm tra và vào phòng chờ'))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => Boolean(dom.findButton(container, 'Bắt đầu làm bài')), 'lobby')
    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Bắt đầu làm bài'))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => /Prompt Item 1/.test(container.textContent), 'exam item 1')
    await waitUntilInAct(() => {
      const ta = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
      return Boolean(ta && !ta.disabled)
    }, 'item 1 textarea ready')

    const ta1 = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
    await act(async () => { dom.setInputValue(ta1, 'Draft on item 1 before switching item') })

    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Trả lời câu này'))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => Boolean(dom.findAll(container, (n) => n.className?.includes('is-active') && n.textContent.includes('Prompt Item 2'))[0]), 'switched to item 2')

    await act(async () => {
      dom.clickEl(dom.findButton(container, 'Trả lời câu này'))
      await new Promise((r) => setTimeout(r, 10))
    })
    await waitUntilInAct(() => {
      const isItem1Active = Boolean(dom.findAll(container, (n) => n.className?.includes('is-active') && n.textContent.includes('Prompt Item 1'))[0])
      const ta = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
      return isItem1Active && Boolean(ta && !ta.disabled)
    }, 'switched back to item 1 and recovery completed')

    const ta1After = dom.findAll(container, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label') === 'Nội dung bài viết')[0]
    assert.equal(ta1After.value, 'Draft on item 1 before switching item')
  } finally {
    for (const timer of rafTimers.values()) clearTimeout(timer)
    await act(async () => { root.unmount() })
    performance.now = origPerfNow
    globalThis.document = originals.document
    globalThis.window = originals.window
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc)
    globalThis.indexedDB = originals.indexedDB
    globalThis.fetch = originals.fetch
    globalThis.AudioContext = originals.AudioContext
    globalThis.MediaRecorder = originals.MediaRecorder
    globalThis.requestAnimationFrame = originals.requestAnimationFrame
    globalThis.cancelAnimationFrame = originals.cancelAnimationFrame
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})
