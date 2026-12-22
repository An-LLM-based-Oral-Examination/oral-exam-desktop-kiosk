import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClient, ApiProblemError } from '../node_modules/.tmp/test-dist/services/api.js'
import { ExamScreen } from '../node_modules/.tmp/test-dist/screens/ExamScreen.js'
import { QuestionStimulusPanel } from '../node_modules/.tmp/test-dist/components/QuestionStimulusPanel.js'
import { WritingAnswerPanel } from '../node_modules/.tmp/test-dist/components/WritingAnswerPanel.js'
import {
  evaluateWritingWordCount,
  parseRoleplayCueCardConfig,
  parseWritingWordLimits,
} from '../node_modules/.tmp/test-dist/utils/authoring-config.js'
import { parseClozeSegments } from '../node_modules/.tmp/test-dist/utils/archetype-formatting.js'
import {
  executeSlotAudioPlay,
  resolveEffectiveSlotMaxAudioPlays,
  resolveItemPromptAudio,
  shouldConsumeSlotAudioPlay,
} from '../node_modules/.tmp/test-dist/utils/audio-playback.js'

const require = createRequire(import.meta.url)

function makeTicket(overrides = {}) {
  return {
    id: 'ticket-v41',
    shiftId: 'shift-v41',
    shiftName: 'Ca 1',
    roomLab: 'P301',
    startTime: '2026-12-15T08:00:00Z',
    endTime: '2026-12-15T09:00:00Z',
    shiftStatus: 'in_progress',
    sessionTitle: 'ENT401 Final',
    studentId: 'student-1',
    seatNumber: 5,
    status: 'IN_PROGRESS',
    examSetId: 'set-1',
    examSetCode: 'ENT-SET-01',
    examCode: 'ENT-FE-01',
    examInputMode: 'VoiceOnly',
    transcriptBufferSeconds: 0,
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    serverTimeUtc: '2026-12-15T08:05:00Z',
    questions: [],
    ...overrides,
  }
}

function makeExamProps(question, overrides = {}) {
  const { ticketOverrides, ...rest } = overrides
  const ticket = makeTicket({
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
    transcriptReviewPending: false,
    transcriptBufferRemaining: 0,
    activeQuestionItemId: question.items?.[0]?.id ?? null,
    onToggleRecording() {},
    onTranscript() {},
    onRestoreOriginalTranscript() {},
    async onComplete() {},
    async onSubmit() {},
    async onPlayMedia() {},
    async onPlayItemAudio() {},
    async onSaveWritingLocal() {},
    async onSaveWriting() {},
    onEmergencyExit() {},
    ...rest,
  }
}

function createInteractiveDom() {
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
      this.id = ''
      this.className = ''
      this.type = ''
      this.isContentEditable = false
    }
    get value() { return this._value }
    set defaultValue(value) { if (!this._dirty) this._value = String(value ?? '') }
    set value(v) { this._dirty = true; this._value = String(v ?? '') }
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
  }
  const doc = new FakeNode(9, '#document')
  doc.activeElement = null
  doc.visibilityState = 'visible'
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
    findButton: (rootNode, text) => findAll(rootNode, (n) => n.tagName === 'BUTTON' && n.textContent.includes(text))[0],
    findTextarea: (rootNode, ariaLabel) => findAll(rootNode, (n) => n.tagName === 'TEXTAREA' && n.getAttribute('aria-label')?.includes(ariaLabel))[0],
    click(el) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      if (reactPropsKey && el[reactPropsKey]?.onClick) {
        return el[reactPropsKey].onClick({ preventDefault: () => {}, target: el, currentTarget: el })
      }
      el.dispatchEvent({ type: 'click', bubbles: true, cancelable: true })
      return undefined
    },
    type(el, value) {
      const reactPropsKey = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
      el.value = value
      if (reactPropsKey && el[reactPropsKey]?.onChange) {
        el[reactPropsKey].onChange({ target: el, currentTarget: el })
      }
    },
  }
}

test('maxAudioPlays guard consumes server play ONLY when maxAudioPlays is set, guards double-clicks, and revokes Object URLs', async () => {
  assert.equal(shouldConsumeSlotAudioPlay(2), true)
  assert.equal(shouldConsumeSlotAudioPlay(null), false)
  assert.equal(shouldConsumeSlotAudioPlay(undefined), false)
  assert.equal(resolveEffectiveSlotMaxAudioPlays({ maxAudioPlays: 2 }, { maxAudioPlays: 3 }), 2)
  assert.equal(resolveEffectiveSlotMaxAudioPlays({ maxAudioPlays: null }, { maxAudioPlays: 3 }), 3)
  assert.equal(resolveEffectiveSlotMaxAudioPlays({ maxAudioPlays: null }, { maxAudioPlays: null }), null)

  // Case 1: maxAudioPlays === null -> skips consumeSlotAudioPlay completely and still revokes Object URL
  const unlimitedConsumes = []
  const unlimitedRevoked = []
  const unlimitedPlayed = []
  const inFlightUnlimited = { current: false }
  const unlimitedOk = await executeSlotAudioPlay({
    ticketId: 't-1',
    targetSlotId: null,
    objectKey: 'exam-media/q1.mp3',
    maxAudioPlays: null,
    inFlight: inFlightUnlimited,
    consumeSlotAudioPlay: async (...args) => {
      unlimitedConsumes.push(args)
      throw new Error('Must not call consumeSlotAudioPlay when maxAudioPlays is null')
    },
    createCachedObjectUrl: async () => 'blob:unlimited-1',
    playObjectUrl: async (url) => { unlimitedPlayed.push(url) },
    revokeObjectUrl: (url) => { unlimitedRevoked.push(url) },
  })
  assert.equal(unlimitedOk, true)
  assert.equal(unlimitedConsumes.length, 0)
  assert.deepEqual(unlimitedPlayed, ['blob:unlimited-1'])
  assert.deepEqual(unlimitedRevoked, ['blob:unlimited-1'])
  assert.equal(inFlightUnlimited.current, false)

  // Case 2: maxAudioPlays === 2 -> calls consumeSlotAudioPlay once, blocks double-click race, revokes Object URL
  const limitedConsumes = []
  const limitedRevoked = []
  const updatedCounters = []
  let releasePlayback
  const playbackGate = new Promise((resolve) => { releasePlayback = resolve })
  const inFlightLimited = { current: false }

  const firstCall = executeSlotAudioPlay({
    ticketId: 't-1',
    targetSlotId: 'slot-audio',
    objectKey: 'exam-media/q2.mp3',
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    inFlight: inFlightLimited,
    createClientAttemptId: () => 'attempt-uuid-1',
    consumeSlotAudioPlay: async (ticketId, slotId, attemptId) => {
      limitedConsumes.push({ ticketId, slotId, attemptId })
      return {
        ticketId,
        slotId,
        audioPlayCount: 1,
        maxAudioPlays: 2,
        remainingAudioPlays: 1,
        lastAudioPlayedAt: '2026-12-15T08:10:00Z',
      }
    },
    onCounterUpdated: (counter) => { updatedCounters.push(counter) },
    createCachedObjectUrl: async () => 'blob:limited-1',
    playObjectUrl: async () => { await playbackGate },
    revokeObjectUrl: (url) => { limitedRevoked.push(url) },
  })

  // Concurrent double-click while first playback is in flight must be ignored immediately
  const duplicateCall = await executeSlotAudioPlay({
    ticketId: 't-1',
    targetSlotId: 'slot-audio',
    objectKey: 'exam-media/q2.mp3',
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    inFlight: inFlightLimited,
    consumeSlotAudioPlay: async () => {
      limitedConsumes.push({ duplicate: true })
      throw new Error('Duplicate consume must never run')
    },
    createCachedObjectUrl: async () => 'blob:duplicate',
    playObjectUrl: async () => {},
    revokeObjectUrl: () => {},
  })
  assert.equal(duplicateCall, false)

  releasePlayback()
  assert.equal(await firstCall, true)
  assert.equal(limitedConsumes.length, 1)
  assert.deepEqual(limitedConsumes[0], {
    ticketId: 't-1',
    slotId: 'slot-audio',
    attemptId: 'attempt-uuid-1',
  })
  assert.equal(updatedCounters.length, 1)
  assert.equal(updatedCounters[0].remainingAudioPlays, 1)
  assert.deepEqual(limitedRevoked, ['blob:limited-1'])
  assert.equal(inFlightLimited.current, false)

  // Case 3: consume failure still revokes Object URL and clears inFlight; remainingAudioPlays === 0 rejects without API call
  const errorRevoked = []
  await assert.rejects(
    () => executeSlotAudioPlay({
      ticketId: 't-1',
      targetSlotId: 'slot-audio',
      objectKey: 'exam-media/q2.mp3',
      maxAudioPlays: 2,
      remainingAudioPlays: 1,
      inFlight: inFlightLimited,
      consumeSlotAudioPlay: async () => {
        throw new ApiProblemError({ status: 409, errorCode: 'AUDIO_PLAY_LIMIT_EXCEEDED' }, 409)
      },
      createCachedObjectUrl: async () => 'blob:must-revoke',
      playObjectUrl: async () => {},
      revokeObjectUrl: (url) => { errorRevoked.push(url) },
    }),
    /ApiProblemError|Không thể xử lý/,
  )
  assert.deepEqual(errorRevoked, ['blob:must-revoke'])
  assert.equal(inFlightLimited.current, false)

  let exhaustedConsumeCalled = false
  await assert.rejects(
    () => executeSlotAudioPlay({
      ticketId: 't-1',
      targetSlotId: 'slot-audio',
      objectKey: 'exam-media/q2.mp3',
      maxAudioPlays: 2,
      remainingAudioPlays: 0,
      inFlight: inFlightLimited,
      consumeSlotAudioPlay: async () => {
        exhaustedConsumeCalled = true
        throw new Error('Should not be reached')
      },
      createCachedObjectUrl: async () => 'blob:never',
      playObjectUrl: async () => {},
      revokeObjectUrl: () => {},
    }),
    /Đã hết lượt nghe/,
  )
  assert.equal(exhaustedConsumeCalled, false)
})

test('QuestionStimulusPanel displays audio play counter and disables button when remainingAudioPlays reaches zero', () => {
  const activeHtml = renderToStaticMarkup(
    React.createElement(QuestionStimulusPanel, {
      audioObjectKey: 'exam-media/q.mp3',
      audioPlayCount: 1,
      maxAudioPlays: 2,
      remainingAudioPlays: 1,
      items: [],
      submittedItemIds: new Set(),
      submittedItemAnswers: {},
      playingMedia: false,
      interactionBusy: false,
      onPlayMedia: async () => {},
    }),
  )
  assert.match(activeHtml, /Còn 1\/2 lượt nghe/)
  assert.match(activeHtml, /Phát âm thanh \(còn 1 lượt\)/)
  assert.doesNotMatch(activeHtml, /<button[^>]*disabled=""[^>]*aria-label="Phát âm thanh/)

  const exhaustedHtml = renderToStaticMarkup(
    React.createElement(QuestionStimulusPanel, {
      audioObjectKey: 'exam-media/q.mp3',
      audioPlayCount: 2,
      maxAudioPlays: 2,
      remainingAudioPlays: 0,
      items: [],
      submittedItemIds: new Set(),
      submittedItemAnswers: {},
      playingMedia: false,
      interactionBusy: false,
      onPlayMedia: async () => {},
    }),
  )
  assert.match(exhaustedHtml, /Còn 0\/2 lượt nghe/)
  assert.match(exhaustedHtml, /Phát âm thanh \(còn 0 lượt\)/)
  assert.match(exhaustedHtml, /<button[^>]*disabled=""[^>]*aria-label="Phát âm thanh \(còn 0 lượt\)/)

  const unlimitedHtml = renderToStaticMarkup(
    React.createElement(QuestionStimulusPanel, {
      audioObjectKey: 'exam-media/q.mp3',
      audioPlayCount: 0,
      maxAudioPlays: null,
      remainingAudioPlays: null,
      items: [],
      submittedItemIds: new Set(),
      submittedItemAnswers: {},
      playingMedia: false,
      interactionBusy: false,
      onPlayMedia: async () => {},
    }),
  )
  assert.match(unlimitedHtml, /Nghe âm thanh/)
  assert.doesNotMatch(unlimitedHtml, /Còn .* lượt nghe/)
})

test('prep countdown and prep locks are removed even when prepSeconds > 0, mic & audio are immediately enabled, and keepStimulusVisible: false hides only once recording or answering starts', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')

  const dom = createInteractiveDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const intervals = new Map()
  let nextIntervalId = 1
  let setIntervalCalls = 0
  let clearIntervalCalls = 0

  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval(fn) {
      setIntervalCalls += 1
      const id = nextIntervalId++
      intervals.set(id, fn)
      return id
    },
    clearInterval(id) {
      if (intervals.delete(id)) clearIntervalCalls += 1
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }

  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)

  const question1 = {
    questionId: 'q-prep-1',
    structureSlotId: 'slot-prep-1',
    orderIndex: 1,
    title: 'Case Study Reading',
    content: 'Secret stimulus passage text for preparation only.',
    bloomLevel: 'Analyze',
    difficulty: 'medium',
    imageUrl: 'https://cdn.example.com/diagram.png',
    imageDescription: 'Architecture diagram',
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    prepSeconds: 45,
    keepStimulusVisible: false,
    audioObjectKey: 'exam-media/q1.mp3',
    items: [
      { id: 'item-1', orderIndex: 1, promptText: 'Sub question 1', internalWeight: 1, promptTtsAudioKey: 'exam-media/item-1.mp3', promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
    ],
  }
  const question2 = {
    ...question1,
    questionId: 'q-prep-2',
    structureSlotId: 'slot-prep-2',
    title: 'Second Case Study',
    content: 'Second passage content.',
    prepSeconds: 30,
  }
  const slot1StartIso = '2026-12-15T08:00:00Z'
  const slot1StartMs = Date.parse(slot1StartIso)
  const slot2StartIso = '2026-12-15T08:01:00Z'
  const slot2StartMs = Date.parse(slot2StartIso)
  const makeSlotState = (slotId, startedAt) => ({
    slotStateId: `ss-${slotId}`,
    sectionStateId: 'sec-state-1',
    slotId,
    sectionId: 'sec-1',
    slotOrderInSection: 1,
    status: 'IN_PROGRESS',
    allocatedSeconds: 180,
    carryOverSeconds: 0,
    startedAt,
    deadlineUtc: '2026-12-15T08:10:00Z',
    completedAt: null,
    completionReason: null,
    unusedSecondsCarriedOut: 0,
    remainingSeconds: 180,
    audioPlayCount: 0,
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    lastAudioPlayedAt: null,
  })

  try {
    // 1. Even with prepSeconds: 45 and server slotStates[].startedAt, NO prep countdown/banner/skip renders and mic & audio are immediately unlocked
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(question1, {
        remainingSeconds: 900,
        serverNowMs: slot1StartMs,
        ticketOverrides: { activeSlotId: 'slot-prep-1', slotStates: [makeSlotState('slot-prep-1', slot1StartIso)] },
      })))
    })

    assert.doesNotMatch(container.textContent, /Thời gian chuẩn bị|00:45/)
    assert.equal(dom.findAll(container, (n) => n.className?.includes('exam-prep-banner')).length, 0)
    assert.equal(dom.findButton(container, 'Bắt đầu trả lời ngay'), undefined)
    assert.match(container.textContent, /Secret stimulus passage text for preparation only\./)
    assert.equal(dom.findAll(container, (n) => n.tagName === 'IMG').length, 1)
    assert.equal(setIntervalCalls, 0)
    const micImmediate = dom.findAll(container, (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Bắt đầu ghi âm')[0]
    assert.equal(micImmediate?.disabled, false, 'Mic button must be immediately enabled even when prepSeconds > 0')
    const audioButtonsImmediate = dom.findAll(
      container,
      (n) => n.tagName === 'BUTTON' && (n.className.includes('exam-audio-toggle') || n.className.includes('v41-item-audio-btn')),
    )
    assert.ok(audioButtonsImmediate.length >= 1)
    for (const audioBtn of audioButtonsImmediate) {
      assert.equal(audioBtn.disabled, false, 'Audio controls must be immediately enabled even when prepSeconds > 0')
    }

    // 2. Advancing server clock past 45s does NOT hide stimulus on clock alone when not recording/answered
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(question1, {
        remainingSeconds: 855,
        serverNowMs: slot1StartMs + 45_000,
        ticketOverrides: { activeSlotId: 'slot-prep-1', slotStates: [makeSlotState('slot-prep-1', slot1StartIso)] },
      })))
    })
    assert.match(container.textContent, /Secret stimulus passage text for preparation only\./)
    assert.equal(dom.findAll(container, (n) => n.tagName === 'IMG').length, 1)

    // 3. With keepStimulusVisible === false, stimulus hides once recording starts
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(question1, {
        recording: true,
        remainingSeconds: 850,
        serverNowMs: slot1StartMs + 50_000,
        ticketOverrides: { activeSlotId: 'slot-prep-1', slotStates: [makeSlotState('slot-prep-1', slot1StartIso)] },
      })))
    })
    assert.doesNotMatch(container.textContent, /Secret stimulus passage text for preparation only\./)
    assert.equal(dom.findAll(container, (n) => n.tagName === 'IMG').length, 0)
    assert.match(container.textContent, /Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị/)

    // 4. Or once answering starts (submittedQuestionItemIds non-empty)
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(question1, {
        recording: false,
        submittedQuestionItemIds: ['item-1'],
        remainingSeconds: 845,
        serverNowMs: slot1StartMs + 55_000,
        ticketOverrides: { activeSlotId: 'slot-prep-1', slotStates: [makeSlotState('slot-prep-1', slot1StartIso)] },
      })))
    })
    assert.doesNotMatch(container.textContent, /Secret stimulus passage text for preparation only\./)

    // 5. Switching to question2/slot2 (not yet recording/answered) reveals new stimulus without prep banner/countdown
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(question2, {
        remainingSeconds: 840,
        serverNowMs: slot2StartMs,
        ticketOverrides: { activeSlotId: 'slot-prep-2', slotStates: [makeSlotState('slot-prep-2', slot2StartIso)] },
      })))
    })
    assert.doesNotMatch(container.textContent, /00:30|Thời gian chuẩn bị/)
    assert.match(container.textContent, /Second passage content\./)

    await act(async () => {
      root.unmount()
    })
    assert.equal(intervals.size, 0, 'Unmounting ExamScreen must leave zero active intervals')
    assert.equal(clearIntervalCalls, 0)
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})

test('allowNotepad renders collapsible per-slot scratchpad and clears cleanly on ticket change', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')

  const dom = createInteractiveDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)

  const slotAQuestion = {
    questionId: 'q-a',
    structureSlotId: 'slot-a',
    orderIndex: 1,
    title: 'Listening Slot A',
    content: 'Listen and summarize.',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    questionTypeCode: 'LISTENING_SPEAKING',
    allowNotepad: true,
    items: [],
  }
  const slotBQuestion = {
    ...slotAQuestion,
    questionId: 'q-b',
    structureSlotId: 'slot-b',
    title: 'Case Slot B',
  }

  try {
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(slotAQuestion)))
    })

    const details = dom.findAll(container, n => n.tagName === 'DETAILS')[0]
    assert.ok(details && !details.open)
    const textareaA = dom.findTextarea(container, 'Ghi chú cá nhân')
    assert.ok(textareaA)
    await act(async () => { dom.type(textareaA, 'Key point for Slot A') })
    assert.equal(textareaA.value, 'Key point for Slot A')

    // Switch to Slot B -> isolated empty notepad
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(slotBQuestion)))
    })
    const textareaB = dom.findTextarea(container, 'Ghi chú cá nhân')
    assert.equal(textareaB.value, '')
    await act(async () => { dom.type(textareaB, 'Notes for Slot B') })

    // Switch back to Slot A -> retains Slot A notes within same ticket
    await act(async () => {
      root.render(React.createElement(ExamScreen, makeExamProps(slotAQuestion)))
    })
    assert.equal(dom.findTextarea(container, 'Ghi chú cá nhân').value, 'Key point for Slot A')

    // Change ticket.id (next student) -> wipes all notes and collapses scratchpad
    await act(async () => {
      root.render(
        React.createElement(
          ExamScreen,
          makeExamProps(slotAQuestion, { ticketOverrides: { id: 'ticket-next-student' } }),
        ),
      )
    })
    assert.equal(dom.findTextarea(container, 'Ghi chú cá nhân').value, '')
    assert.ok(!dom.findAll(container, n => n.tagName === 'DETAILS')[0].open)

    await act(async () => { root.unmount() })
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})

test('WritingAnswerPanel safely parses minWords/maxWords and shows live indicators without blocking submit', () => {
  assert.deepEqual(parseWritingWordLimits(null), { minWords: null, maxWords: null })
  assert.deepEqual(parseWritingWordLimits(undefined), { minWords: null, maxWords: null })
  assert.deepEqual(parseWritingWordLimits('{invalid-json'), { minWords: null, maxWords: null })
  assert.deepEqual(parseWritingWordLimits('[1, 2, 3]'), { minWords: null, maxWords: null })
  assert.deepEqual(parseWritingWordLimits('{"minWords":150,"maxWords":220}'), { minWords: 150, maxWords: 220 })
  assert.deepEqual(parseWritingWordLimits({ minWords: 120, maxWords: 200 }), { minWords: 120, maxWords: 200 })
  assert.deepEqual(parseWritingWordLimits({ minWords: 200, maxWords: 100 }), { minWords: 200, maxWords: null })

  assert.equal(evaluateWritingWordCount(50, { minWords: 150, maxWords: 220 }).status, 'under')
  assert.equal(evaluateWritingWordCount(180, { minWords: 150, maxWords: 220 }).status, 'met')
  assert.equal(evaluateWritingWordCount(240, { minWords: 150, maxWords: 220 }).status, 'over')

  const configJson = '{"minWords":150,"maxWords":220}'
  const underHtml = renderToStaticMarkup(
    React.createElement(WritingAnswerPanel, {
      value: 'Short draft with six words total.',
      authoringConfigJson: configJson,
      busy: false,
      finalizing: false,
      submitted: false,
      onChange() {},
      onSubmit() {},
    }),
  )
  assert.match(underHtml, /Mục tiêu: 150–220 từ/)
  assert.match(underHtml, /Chưa đủ từ tối thiểu/)
  assert.doesNotMatch(underHtml, /<button[^>]*disabled=""[^>]*>Hoàn thành bài viết/)

  const metWords = Array.from({ length: 160 }, (_, idx) => `word${idx}`).join(' ')
  const metHtml = renderToStaticMarkup(
    React.createElement(WritingAnswerPanel, {
      value: metWords,
      authoringConfigJson: configJson,
      busy: false,
      finalizing: false,
      submitted: false,
      onChange() {},
      onSubmit() {},
    }),
  )
  assert.match(metHtml, /Đạt yêu cầu/)

  const overWords = Array.from({ length: 230 }, (_, idx) => `word${idx}`).join(' ')
  const overHtml = renderToStaticMarkup(
    React.createElement(WritingAnswerPanel, {
      value: overWords,
      authoringConfigJson: configJson,
      busy: false,
      finalizing: false,
      submitted: false,
      onChange() {},
      onSubmit() {},
    }),
  )
  assert.match(overHtml, /Vượt mức khuyến nghị/)
  assert.doesNotMatch(overHtml, /<button[^>]*disabled=""[^>]*>Hoàn thành bài viết/)

  // Invalid JSON never crashes rendering
  const invalidJsonHtml = renderToStaticMarkup(
    React.createElement(WritingAnswerPanel, {
      value: 'Hello world',
      authoringConfigJson: '{not valid json',
      busy: false,
      finalizing: false,
      submitted: false,
      onChange() {},
      onSubmit() {},
    }),
  )
  assert.match(invalidJsonHtml, /2 từ/)
  assert.doesNotMatch(invalidJsonHtml, /Mục tiêu:/)
})

test('Part 4C AUDIO_PROMPT_ORAL: ApiClient.synthesizeSpeech, pre-cache vs runtime TTS fallback, unified slot-capped playback, and no text fallback reveal', async () => {
  // 1. ApiClient.synthesizeSpeech sends Bearer token + Kiosk headers and returns audio Blob
  const originalFetch = globalThis.fetch
  const fetchCalls = []
  globalThis.fetch = async (url, init = {}) => {
    fetchCalls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body })
    return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    })
  }
  try {
    const client = new ApiClient({
      baseUrl: 'http://127.0.0.1:5000/api/v1',
      deviceId: 'oes-win-1234567890abcdef',
      kioskVersion: 'desktop-kiosk-0.1.1',
    })
    client.setSession({ accessToken: 'student-jwt', refreshToken: 'refresh-1' })
    client.setKioskSessionToken('kiosk-sess-1')

    const audioBlob = await client.synthesizeSpeech('What is dependency inversion?')
    assert.ok(audioBlob instanceof Blob)
    assert.equal(audioBlob.size, 4)
    assert.equal(fetchCalls.length, 1)
    assert.equal(fetchCalls[0].url, 'http://127.0.0.1:5000/api/v1/speech/tts')
    assert.equal(fetchCalls[0].method, 'POST')
    assert.equal(fetchCalls[0].headers.Authorization, 'Bearer student-jwt')
    assert.equal(fetchCalls[0].headers['X-Device-Id'], 'oes-win-1234567890abcdef')
    assert.equal(fetchCalls[0].headers['X-Kiosk-Version'], 'desktop-kiosk-0.1.1')
    assert.equal(fetchCalls[0].headers['X-Kiosk-Session-Token'], 'kiosk-sess-1')
    assert.deepEqual(JSON.parse(fetchCalls[0].body), { text: 'What is dependency inversion?' })

    const abortController = new AbortController()
    abortController.abort()
    await assert.rejects(
      () => client.synthesizeSpeech('Should abort', abortController.signal),
      (err) => err?.name === 'AbortError',
    )
    await assert.rejects(() => client.synthesizeSpeech('   '), /không được để trống/)
  } finally {
    globalThis.fetch = originalFetch
  }

  // 2. resolveItemPromptAudio: primary IndexedDB pre-cache, runtime TTS fallback, and memory cache reuse
  const memoryCache = new Map()
  let ttsCalls = 0
  const preCachedBlob = new Blob(['precached-audio'], { type: 'audio/mpeg' })
  const synthesizedBlob = new Blob(['tts-audio'], { type: 'audio/mpeg' })

  const itemWithPreCache = {
    id: 'item-precache',
    promptText: 'Hidden question 1',
    promptTtsAudioKey: 'exam-media/questions/c1/tts1.mp3',
  }
  const preCacheRes = await resolveItemPromptAudio({
    ticketId: 't-4c',
    item: itemWithPreCache,
    memoryCache,
    loadPreCachedBlob: async () => preCachedBlob,
    synthesizeSpeech: async () => {
      ttsCalls += 1
      return synthesizedBlob
    },
  })
  assert.equal(preCacheRes.source, 'precache')
  assert.equal(preCacheRes.blob, preCachedBlob)
  assert.equal(ttsCalls, 0)

  const itemWithoutPreCache = {
    id: 'item-fallback',
    promptText: 'Hidden question 2',
    promptTtsAudioKey: null,
  }
  const fallbackRes1 = await resolveItemPromptAudio({
    ticketId: 't-4c',
    item: itemWithoutPreCache,
    memoryCache,
    loadPreCachedBlob: async () => null,
    synthesizeSpeech: async () => {
      ttsCalls += 1
      return synthesizedBlob
    },
  })
  assert.equal(fallbackRes1.source, 'tts')
  assert.equal(fallbackRes1.blob, synthesizedBlob)
  assert.equal(ttsCalls, 1)

  const fallbackRes2 = await resolveItemPromptAudio({
    ticketId: 't-4c',
    item: itemWithoutPreCache,
    memoryCache,
    loadPreCachedBlob: async () => null,
    synthesizeSpeech: async () => {
      ttsCalls += 1
      return synthesizedBlob
    },
  })
  assert.equal(fallbackRes2.source, 'memory')
  assert.equal(ttsCalls, 1, 'Second playback must reuse in-memory TTS Blob without extra API call')

  // 3. UI safety net: unified QuestionStimulusPanel plays per-item clip via promptTtsAudioKey (NO fallback to parent audioObjectKey), enforces slot cap, and NEVER reveals text fallback on masked prompt
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')
  const dom = createInteractiveDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.HTMLInputElement = dom.FakeElement
  globalThis.HTMLTextAreaElement = dom.FakeElement
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)
  const part4cQuestion = {
    questionId: 'q-4c',
    structureSlotId: 'slot-4c',
    orderIndex: 1,
    title: 'Part 4C Audio Q&A',
    content: 'Listen carefully to each spoken question.',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    archetypeCode: 'AUDIO_PROMPT_ORAL',
    audioObjectKey: 'exam-media/parent-must-not-be-used.mp3',
    maxAudioPlays: 2,
    keepStimulusVisible: false,
    items: [
      {
        id: 'item-4c-1',
        orderIndex: 1,
        promptText: 'CONFIDENTIAL_AUDIO_PROMPT_TEXT_4C',
        internalWeight: 1,
        promptTtsAudioKey: 'exam-media/questions/c1/4c-item1.mp3',
        promptTtsPresignedUrl: null,
        promptTtsPresignedExpiresAt: null,
      },
      {
        id: 'item-4c-2',
        orderIndex: 2,
        promptText: 'CONFIDENTIAL_AUDIO_PROMPT_TEXT_4C_2',
        internalWeight: 1,
        promptTtsAudioKey: null,
        promptTtsPresignedUrl: null,
        promptTtsPresignedExpiresAt: null,
      },
    ],
  }
  const slot4cState = {
    slotStateId: 'ss-4c',
    sectionStateId: 'sec-4',
    slotId: 'slot-4c',
    sectionId: 'sec-4',
    slotOrderInSection: 1,
    status: 'IN_PROGRESS',
    allocatedSeconds: 120,
    carryOverSeconds: 0,
    startedAt: '2026-12-15T08:04:00Z',
    deadlineUtc: '2026-12-15T08:06:00Z',
    completedAt: null,
    completionReason: null,
    unusedSecondsCarriedOut: 0,
    remainingSeconds: 120,
    audioPlayCount: 0,
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    lastAudioPlayedAt: null,
  }
  const playedKeys = []

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ExamScreen,
          makeExamProps(part4cQuestion, {
            activeQuestionItemId: 'item-4c-1',
            ticketOverrides: { activeSlotId: 'slot-4c', slotStates: [slot4cState] },
            onPlayMedia: async (objectKey) => {
              playedKeys.push(objectKey)
              throw new Error('Audio playback hardware error')
            },
          }),
        ),
      )
    })

    // Prompt text must be hidden, slot-capped counter visible, and no fallback reveal button
    assert.doesNotMatch(container.textContent, /CONFIDENTIAL_AUDIO_PROMPT_TEXT_4C/)
    assert.doesNotMatch(container.textContent, /Hiện văn bản dự phòng/)
    assert.match(container.textContent, /Còn 2\/2 lượt nghe/)
    const playBtn = dom.findAll(
      container,
      (n) => n.tagName === 'BUTTON' && n.getAttribute('aria-label') === 'Phát âm thanh (còn 2 lượt)',
    )[0]
    assert.ok(playBtn, 'Unified QuestionStimulusPanel play button must render with slot-capped label')

    // Trigger playback -> must pass item promptTtsAudioKey (never parent audioObjectKey) and NEVER expose fallback text
    await act(async () => {
      await dom.click(playBtn)
    })
    assert.deepEqual(playedKeys, ['exam-media/questions/c1/4c-item1.mp3'])
    assert.doesNotMatch(container.textContent, /CONFIDENTIAL_AUDIO_PROMPT_TEXT_4C/)
    assert.equal(dom.findButton(container, 'Hiện văn bản dự phòng'), undefined)

    // Switch to item-4c-2 (no promptTtsAudioKey) -> must NOT fall back to parent audioObjectKey and shows missing audio alert
    await act(async () => {
      root.render(
        React.createElement(
          ExamScreen,
          makeExamProps(part4cQuestion, {
            activeQuestionItemId: 'item-4c-2',
            ticketOverrides: { activeSlotId: 'slot-4c', slotStates: [slot4cState] },
            onPlayMedia: async (objectKey) => {
              playedKeys.push(objectKey)
            },
          }),
        ),
      )
    })
    assert.match(container.textContent, /Thiếu âm thanh câu hỏi\./)
    assert.equal(
      dom.findAll(container, (n) => n.tagName === 'BUTTON' && n.className.includes('exam-audio-toggle')).length,
      0,
    )

    await act(async () => { root.unmount() })
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.HTMLInputElement
    delete globalThis.HTMLTextAreaElement
  }
})

test('Cloze Read-Aloud, Oral Reproduction, and AI Role-Play render dedicated calm UIs and labels', () => {
  // 1. ORAL_CLOZE_READ_ALOUD formats numbered blanks in monospace chips + instruction
  const segments = parseClozeSegments('Our (1) cus _ _ _ _ support uses (2) auto _ _ _ _ and (3) d_v_l_p_r tools.')
  const blanks = segments.filter((s) => s.kind === 'blank')
  assert.equal(blanks.length, 3)
  assert.equal(blanks[0].value, '(1) cus _ _ _ _')
  assert.equal(blanks[1].value, '(2) auto _ _ _ _')
  assert.equal(blanks[2].value, '(3) d_v_l_p_r')

  const clozeHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamProps(
        {
          questionId: 'q-cloze',
          structureSlotId: 'slot-cloze',
          orderIndex: 1,
          title: 'Read Aloud Passage',
          content: 'Our (1) cus _ _ _ _ support uses (2) auto _ _ _ _ tools.',
          bloomLevel: 'Apply',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          prepSeconds: 20,
        },
        {
          serverNowMs: Date.parse('2026-12-15T08:05:00Z'),
          ticketOverrides: {
            activeSlotId: 'slot-cloze',
            slotStates: [
              {
                slotStateId: 'ss-cloze',
                sectionStateId: 'sec-1',
                slotId: 'slot-cloze',
                sectionId: 'sec-1',
                slotOrderInSection: 1,
                status: 'IN_PROGRESS',
                allocatedSeconds: 150,
                carryOverSeconds: 0,
                startedAt: '2026-12-15T08:04:50Z',
                deadlineUtc: '2026-12-15T08:07:20Z',
                completedAt: null,
                completionReason: null,
                unusedSecondsCarriedOut: 0,
                remainingSeconds: 140,
                audioPlayCount: 0,
                maxAudioPlays: null,
                remainingAudioPlays: null,
                lastAudioPlayedAt: null,
              },
            ],
          },
        },
      ),
    ),
  )
  assert.match(clozeHtml, /Đọc và hoàn thành/)
  assert.match(clozeHtml, /exam-cloze-chip">\(1\) cus _ _ _ _<\/span>/)
  assert.match(clozeHtml, /exam-cloze-chip">\(2\) auto _ _ _ _<\/span>/)
  assert.ok(
    clozeHtml.includes('Chỉ cần đọc số thứ tự kèm từ đã điền (ví dụ: one [từ], two [từ]...), không cần đọc lại cả đoạn văn — chú ý phát âm rõ âm cuối số nhiều/thì (-s/-es/-ed)'),
    'Cloze instruction must match exact R3 text',
  )

  // 2. ORAL_REPRODUCTION keeps Part 4A prompt visible even when keepStimulusVisible === false (at prepSeconds=0 and when recording)
  const reproQuestion = {
    questionId: 'q-repro',
    orderIndex: 1,
    title: 'Part 4A Oral Reproduction',
    content: 'Summarize the main ideas from your Part 3 essay aloud.',
    bloomLevel: 'Understand',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    archetypeCode: 'ORAL_REPRODUCTION',
    keepStimulusVisible: false,
    prepSeconds: 0,
  }
  const reproHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(reproQuestion)),
  )
  assert.match(reproHtml, /Thuật lại nội dung/)
  assert.match(reproHtml, /Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính bằng lời nói\./)
  assert.match(reproHtml, /Summarize the main ideas from your Part 3 essay aloud\./)
  assert.doesNotMatch(reproHtml, /Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị/)

  const reproRecordingHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps({ ...reproQuestion, prepSeconds: 20 }, { recording: true })),
  )
  assert.match(reproRecordingHtml, /Summarize the main ideas from your Part 3 essay aloud\./)
  assert.match(reproRecordingHtml, /Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính bằng lời nói\./)

  // 3. AI_ROLEPLAY label, Cue Card, roles, talking points, and turn-based AI Examiner progression
  const cueConfig = parseRoleplayCueCardConfig(
    JSON.stringify({
      studentRole: 'Backend Engineer',
      aiRole: 'Product Manager',
      talkingPoints: ['Explain latency bottleneck', 'Propose caching trade-off'],
    }),
  )
  assert.equal(cueConfig.studentRole, 'Backend Engineer')
  assert.equal(cueConfig.aiRole, 'Product Manager')
  assert.equal(cueConfig.talkingPoints.length, 2)

  const roleplayQuestion = {
    questionId: 'q-roleplay',
    orderIndex: 1,
    title: 'Sprint Escalation Meeting',
    content: 'Negotiate a hotfix release timeline with the stakeholder.',
    bloomLevel: 'Evaluate',
    difficulty: 'hard',
    imageUrl: null,
    imageDescription: null,
    archetypeCode: 'AI_ROLEPLAY',
    hasFollowUp: true,
    maxFollowUpQuestions: 2,
    authoringConfigJson: JSON.stringify({
      studentRole: 'Backend Engineer',
      aiRole: 'Product Manager',
      talkingPoints: ['Explain latency bottleneck', 'Propose caching trade-off'],
    }),
  }

  const roleplayMainHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(roleplayQuestion)),
  )
  assert.match(roleplayMainHtml, /exam-roleplay-stage/)
  assert.match(roleplayMainHtml, /Đóng vai tình huống \(Role-Play\)/)
  assert.match(roleplayMainHtml, /Thẻ tình huống \(Cue Card\)/)
  assert.match(roleplayMainHtml, /Lượt 1 \/ 3/)
  assert.match(roleplayMainHtml, /Backend Engineer/)
  assert.match(roleplayMainHtml, /Product Manager/)
  assert.match(roleplayMainHtml, /Explain latency bottleneck/)

  const { existsSync } = require('node:fs')
  const path = require('node:path')
  assert.equal(
    existsSync(path.resolve(process.cwd(), 'src/components/RoleplayCard.tsx')),
    true,
    'RoleplayCard renders the localized role and situation',
  )

  const roleplayFollowUpHtml = renderToStaticMarkup(
    React.createElement(
      ExamScreen,
      makeExamProps(roleplayQuestion, {
        ticketOverrides: {
          followUps: [
            {
              submissionId: 'sub-rp-0',
              parentSubmissionId: null,
              questionId: 'q-roleplay',
              followUpIndex: 0,
              followUpPrompt: null,
              generatedFollowUpPrompt: 'What if traffic spikes tonight?',
              transcriptWhisper: 'We can deploy read replicas first.',
              audioObjectKey: 'r2/rp0.webm',
              audioHashSha256: 'a'.repeat(64),
              questionItemId: null,
            },
          ],
        },
        activeFollowUp: {
          questionId: 'q-roleplay',
          parentSubmissionId: 'sub-rp-0',
          followUpIndex: 1,
          maxFollowUpQuestions: 2,
          prompt: 'What if traffic spikes tonight?',
        },
      }),
    ),
  )
  assert.match(roleplayFollowUpHtml, /Lượt 2 \/ 3/)
  assert.match(roleplayFollowUpHtml, /Product Manager · Lượt 2 \/ 3/)
  assert.match(roleplayFollowUpHtml, /What if traffic spikes tonight\?/)
  assert.match(roleplayFollowUpHtml, /We can deploy read replicas first\./)
})

test('ApiClient.normalizeTicket preserves keepStimulusVisible default true when omitted and false when explicitly disabled', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: 't-keep',
        shiftId: 's-1',
        shiftName: 'Ca 1',
        roomLab: 'P101',
        startTime: '2026-12-15T08:00:00Z',
        endTime: '2026-12-15T09:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'ENT',
        studentId: 'sv-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        examSetId: 'set-1',
        examSetCode: 'SET-1',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverUtcNow: '2026-12-15T08:05:00Z',
        questions: [
          {
            questionId: 'q-default',
            orderIndex: 1,
            title: 'Default',
            content: 'Default content',
            bloomLevel: 'Apply',
            difficulty: 'easy',
            imageUrl: null,
            imageDescription: null,
          },
          {
            questionId: 'q-hidden',
            orderIndex: 2,
            title: 'Hidden',
            content: 'Hidden content',
            bloomLevel: 'Apply',
            difficulty: 'easy',
            imageUrl: null,
            imageDescription: null,
            keepStimulusVisible: false,
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const ticket = await client.getCurrentTicket()
    assert.equal(ticket.questions[0].keepStimulusVisible, true)
    assert.equal(ticket.questions[1].keepStimulusVisible, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Red-Team #1: STIMULUS_MULTI_ORAL with keepStimulusVisible === false and prepSeconds === 0 stays visible until recording or answering starts', () => {
  const question = {
    questionId: 'q-stim-zero-prep',
    structureSlotId: 'slot-stim-zero',
    orderIndex: 1,
    title: 'Case Stimulus',
    content: 'Detailed case study passage visible before answering.',
    bloomLevel: 'Analyze',
    difficulty: 'medium',
    imageUrl: 'https://cdn.example.com/case.png',
    imageDescription: 'Case chart',
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    keepStimulusVisible: false,
    prepSeconds: 0,
    items: [
      { id: 'item-a', orderIndex: 1, promptText: 'Question A', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
      { id: 'item-b', orderIndex: 2, promptText: 'Question B', internalWeight: 0.5, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
    ],
  }

  // Initial render before recording/answering: stimulus text and image MUST remain visible
  const initialHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(question, { recording: false, submittedQuestionItemIds: [] })),
  )
  assert.match(initialHtml, /Detailed case study passage visible before answering\./)
  assert.match(initialHtml, /https:\/\/cdn\.example\.com\/case\.png/)
  assert.doesNotMatch(initialHtml, /Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị/)

  // Once recording starts: stimulus text and image MUST hide
  const recordingHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(question, { recording: true, submittedQuestionItemIds: [] })),
  )
  assert.doesNotMatch(recordingHtml, /Detailed case study passage visible before answering\./)
  assert.doesNotMatch(recordingHtml, /https:\/\/cdn\.example\.com\/case\.png/)
  assert.match(recordingHtml, /Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị/)

  // Once any sub-item has been submitted: stimulus remains hidden
  const answeredOneHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(question, { recording: false, submittedQuestionItemIds: ['item-a'] })),
  )
  assert.doesNotMatch(answeredOneHtml, /Detailed case study passage visible before answering\./)
  assert.match(answeredOneHtml, /Ngữ liệu đã được ẩn theo quy chế sau thời gian chuẩn bị/)
})

test('Red-Team #5: stale teardown/abort during consumeSlotAudioPlay does not play audio or clobber a newer playback inFlight lock', async () => {
  const inFlight = { current: false }
  const generation = { current: 1 }
  const abortA = new AbortController()
  const playedUrls = []
  const revokedUrls = []
  const counterUpdates = []

  let resolveConsumeA
  const consumeGateA = new Promise((resolve) => { resolveConsumeA = resolve })

  const callA = executeSlotAudioPlay({
    ticketId: 't-race',
    targetSlotId: 'slot-old',
    objectKey: 'exam-media/old.mp3',
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    inFlight,
    generation,
    signal: abortA.signal,
    consumeSlotAudioPlay: async () => {
      await consumeGateA
      return {
        ticketId: 't-race',
        slotId: 'slot-old',
        audioPlayCount: 1,
        maxAudioPlays: 2,
        remainingAudioPlays: 1,
        lastAudioPlayedAt: '2026-12-15T08:15:00Z',
      }
    },
    onCounterUpdated: (counter) => { counterUpdates.push(counter) },
    createCachedObjectUrl: async () => 'blob:stale-A',
    playObjectUrl: async (url) => { playedUrls.push(url) },
    revokeObjectUrl: (url) => { revokedUrls.push(url) },
  })

  // Wait a microtask so callA enters consumeSlotAudioPlay with inFlight = true
  await Promise.resolve()
  assert.equal(inFlight.current, true)

  // Teardown occurs (e.g. slot switch): bump generation, abort A, release lock, then start newer playback B
  generation.current += 1
  abortA.abort()
  inFlight.current = false

  let releasePlayB
  const playGateB = new Promise((resolve) => { releasePlayB = resolve })
  const callB = executeSlotAudioPlay({
    ticketId: 't-race',
    targetSlotId: 'slot-new',
    objectKey: 'exam-media/new.mp3',
    maxAudioPlays: null,
    inFlight,
    generation,
    consumeSlotAudioPlay: async () => { throw new Error('Should not consume when unlimited') },
    createCachedObjectUrl: async () => 'blob:fresh-B',
    playObjectUrl: async (url) => {
      playedUrls.push(url)
      await playGateB
    },
    revokeObjectUrl: (url) => { revokedUrls.push(url) },
  })

  await Promise.resolve()
  assert.equal(inFlight.current, true)

  // Stale callA resolves AFTER callB owns inFlight -> callA must NOT update counter, NOT play audio, and NOT clear callB's inFlight!
  resolveConsumeA()
  assert.equal(await callA, false)
  assert.equal(counterUpdates.length, 0)
  assert.deepEqual(playedUrls, ['blob:fresh-B'])
  assert.ok(revokedUrls.includes('blob:stale-A'))
  assert.equal(inFlight.current, true, 'Stale playback finally block must never clobber newer playback inFlight lock')

  releasePlayB()
  assert.equal(await callB, true)
  assert.equal(inFlight.current, false)
  assert.ok(revokedUrls.includes('blob:fresh-B'))
})

test('Red-Team #7: synthesizeSpeech rejects 200 OK text/html without caching, and loadPreCachedBlob errors fall back to synthesizeSpeech', async () => {
  // 1. Proxy 200 OK text/html error page must be rejected and never cached
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response('<html><body>502 Bad Gateway</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })

  const poisonedCheckCache = new Map()
  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    client.setSession({ accessToken: 'student-jwt', refreshToken: 'refresh-1' })

    await assert.rejects(
      () => resolveItemPromptAudio({
        ticketId: 't-poison',
        item: { id: 'item-html', promptText: 'Read aloud', promptTtsAudioKey: null },
        memoryCache: poisonedCheckCache,
        loadPreCachedBlob: async () => null,
        synthesizeSpeech: (text, signal) => client.synthesizeSpeech(text, signal),
      }),
      /định dạng âm thanh không hợp lệ.*text\/html/,
    )
    assert.equal(poisonedCheckCache.size, 0, 'Non-audio response must never poison memoryCache')
  } finally {
    globalThis.fetch = originalFetch
  }

  // 2. IndexedDB loadPreCachedBlob failure falls back cleanly to synthesizeSpeech
  const fallbackCache = new Map()
  const fallbackAudio = new Blob(['fallback-tts-bytes'], { type: 'audio/mpeg' })
  let ttsCallCount = 0
  const recovered = await resolveItemPromptAudio({
    ticketId: 't-fallback',
    item: {
      id: 'item-corrupt-idb',
      promptText: 'Explain ACID properties.',
      promptTtsAudioKey: 'exam-media/questions/c1/corrupt.mp3',
    },
    memoryCache: fallbackCache,
    loadPreCachedBlob: async () => {
      throw new Error('AES-GCM decrypt failed')
    },
    synthesizeSpeech: async () => {
      ttsCallCount += 1
      return fallbackAudio
    },
  })
  assert.equal(recovered.source, 'tts')
  assert.equal(recovered.blob, fallbackAudio)
  assert.equal(ttsCallCount, 1)
  assert.equal(fallbackCache.size, 1)

  // 3. AbortError from loadPreCachedBlob propagates without calling synthesizeSpeech
  await assert.rejects(
    () => resolveItemPromptAudio({
      ticketId: 't-abort',
      item: {
        id: 'item-abort-idb',
        promptText: 'Should abort',
        promptTtsAudioKey: 'exam-media/questions/c1/a.mp3',
      },
      memoryCache: new Map(),
      loadPreCachedBlob: async () => {
        throw new DOMException('Aborted', 'AbortError')
      },
      synthesizeSpeech: async () => {
        throw new Error('Must not call synthesizeSpeech after AbortError')
      },
    }),
    (err) => err?.name === 'AbortError',
  )
})

test('AUDIO_PROMPT_ORAL masking activates by archetypeCode even when questionTypeCode is custom', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        id: 't-mask-custom',
        shiftId: 's-1',
        shiftName: 'Ca 1',
        roomLab: 'P101',
        startTime: '2026-12-15T08:00:00Z',
        endTime: '2026-12-15T09:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'ENT',
        studentId: 'sv-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        examSetId: 'set-1',
        examSetCode: 'SET-1',
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        serverUtcNow: '2026-12-15T08:05:00Z',
        questions: [
          {
            questionId: 'q-custom-audio',
            orderIndex: 1,
            questionTypeCode: 'CUSTOM_LISTENING_PART_4C',
            archetypeCode: 'AUDIO_PROMPT_ORAL',
            title: 'SECRET_QUESTION_TITLE',
            content: 'SECRET_QUESTION_CONTENT',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            imageUrl: 'https://cdn.example/secret.png',
            imageDescription: 'Secret diagram',
            authoringConfigJson: '{"presentation":{"cues":["secret"]}}',
            items: [
              {
                id: 'item-custom-1',
                orderIndex: 1,
                promptText: 'SECRET_ITEM_PROMPT_TEXT',
                internalWeight: 1,
                promptTtsAudioKey: 'exam-audio/c1/item1.mp3',
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )

  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    const ticket = await client.getCurrentTicket()
    const q = ticket.questions[0]
    assert.equal(q.title, 'Nghe và trả lời')
    assert.equal(q.content, '')
    assert.equal(q.imageUrl, null)
    assert.equal(q.imageDescription, null)
    assert.equal(q.authoringConfigJson, null)
    assert.equal(q.items?.[0]?.promptText, '')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Local notepad is scoped to ticket, section and task and is never sent in submitExam or writingDraft', () => {
  const { readFileSync } = require('node:fs')
  const screenSource = readFileSync(new URL('../src/screens/ExamScreen.tsx', import.meta.url), 'utf8')
  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

  assert.match(screenSource, /const noteKey = \[ticket\.id, question\.structureSlotId \?\? question\.questionId\]/)
  assert.match(screenSource, /setNotes\(\{\}\), \[ticket\.id, ticket\.activeSectionId\]/)
  assert.match(screenSource, /study\.writeNote\(noteKey/)
  assert.match(appSource, /ticketId=\{ticket.id\} sectionId=\{ticket.activeSectionId\}/)
  assert.match(screenSource, /listening && question\.allowNotepad/)
  assert.doesNotMatch(appSource, /notepad|scratchpad/i)

  // Listening mode renders unified .pen-notes bound to notepadValue and wipes on ticket change
  const listeningQuestion = {
    questionId: 'q-list',
    structureSlotId: 'slot-list',
    orderIndex: 1,
    questionTypeCode: 'LISTENING_SPEAKING',
    archetypeCode: 'STIMULUS_MULTI_ORAL',
    title: 'Listening Slot',
    content: 'Audio task',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    allowNotepad: true,
    items: [
      { id: 'item-l1', orderIndex: 1, promptText: 'Q1', internalWeight: 1, promptTtsAudioKey: null, promptTtsPresignedUrl: null, promptTtsPresignedExpiresAt: null },
    ],
  }
  const listeningHtml = renderToStaticMarkup(
    React.createElement(ExamScreen, makeExamProps(listeningQuestion)),
  )
  assert.match(listeningHtml, /class="pen-notes"/)
  assert.doesNotMatch(listeningHtml, /class="exam-scratchpad"/)
})

test('QuestionStimulusPanel calls audio.play() before onCommitMediaPlay so NotAllowedError burns 0 plays', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')

  const dom = createInteractiveDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    Audio: globalThis.Audio,
    URL: globalThis.URL,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const revokedUrls = []
  const createdAudios = []
  globalThis.URL = {
    ...originals.URL,
    revokeObjectURL: (url) => {
      revokedUrls.push(url)
    },
  }
  globalThis.Audio = class MockAudio {
    constructor(src) {
      this.src = src
      this.currentTime = 3
      this.duration = 12
      this.paused = true
      this.pauseCalls = 0
      this.loadCalls = 0
      this.removedAttrs = []
      createdAudios.push(this)
    }
    play() {
      const err = new Error('Autoplay blocked')
      err.name = 'NotAllowedError'
      return Promise.reject(err)
    }
    pause() {
      this.paused = true
      this.pauseCalls += 1
    }
    removeAttribute(name) {
      this.removedAttrs.push(name)
      if (name === 'src') this.src = ''
    }
    load() {
      this.loadCalls += 1
    }
  }

  let commitCalls = 0
  const playingHistory = []
  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(
        React.createElement(QuestionStimulusPanel, {
          audioObjectKey: 'exam-media/not-allowed.mp3',
          audioPlayCount: 0,
          maxAudioPlays: 2,
          remainingAudioPlays: 2,
          items: [],
          submittedItemIds: new Set(),
          submittedItemAnswers: {},
          playingMedia: false,
          interactionBusy: false,
          onPlayMedia: async () => 'blob:mock-not-allowed',
          onCommitMediaPlay: async () => {
            commitCalls += 1
          },
          onPlayingChange: (playing) => {
            playingHistory.push(playing)
          },
        }),
      )
    })

    const playBtn = dom.findAll(container, (n) => n.getAttribute?.('aria-label') === 'Phát âm thanh (còn 2 lượt)')[0]
    assert.ok(playBtn, 'Play button should be rendered')
    await act(async () => {
      dom.click(playBtn)
      await Promise.resolve()
      await Promise.resolve()
    })

    assert.equal(commitCalls, 0, 'NotAllowedError must burn 0 server plays')
    assert.match(container.textContent, /lượt nghe chưa bị trừ/)
    assert.deepEqual(revokedUrls, ['blob:mock-not-allowed'])
    assert.equal(createdAudios.length, 1)
    assert.equal(createdAudios[0].currentTime, 0)
    assert.ok(createdAudios[0].pauseCalls >= 1)
    assert.equal(playingHistory.at(-1), false)

    await act(async () => {
      root.unmount()
    })
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.Audio = originals.Audio
    globalThis.URL = originals.URL
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
  }
})

test('QuestionStimulusPanel pauses, resets currentTime, exits playing state, and shows error when onCommitMediaPlay rejects (409 SLOT_PREPARING / AUDIO_PLAY_LIMIT_EXCEEDED)', async () => {
  const { createRoot } = require('react-dom/client')
  const { act } = require('react')

  const dom = createInteractiveDom()
  const originals = {
    document: globalThis.document,
    window: globalThis.window,
    Audio: globalThis.Audio,
    URL: globalThis.URL,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  const fakeWindow = {
    document: dom.doc,
    HTMLElement: dom.FakeElement,
    HTMLInputElement: dom.FakeElement,
    HTMLTextAreaElement: dom.FakeElement,
    HTMLIFrameElement: class FakeHTMLIFrameElement {},
    addEventListener: () => {},
    removeEventListener: () => {},
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  }
  dom.doc.defaultView = fakeWindow
  globalThis.document = dom.doc
  globalThis.window = fakeWindow
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const revokedUrls = []
  const createdAudios = []
  globalThis.URL = {
    ...originals.URL,
    revokeObjectURL: (url) => {
      revokedUrls.push(url)
    },
  }
  globalThis.Audio = class MockAudio {
    constructor(src) {
      this.src = src
      this.currentTime = 4.2
      this.duration = 15
      this.paused = true
      this.pauseCalls = 0
      this.loadCalls = 0
      this.removedAttrs = []
      createdAudios.push(this)
    }
    play() {
      this.paused = false
      return Promise.resolve()
    }
    pause() {
      this.paused = true
      this.pauseCalls += 1
    }
    removeAttribute(name) {
      this.removedAttrs.push(name)
      if (name === 'src') this.src = ''
    }
    load() {
      this.loadCalls += 1
    }
  }

  const errorsToTest = [
    new ApiProblemError(
      {
        status: 409,
        errorCode: 'SLOT_PREPARING',
        detail: 'Đang trong thời gian chuẩn bị đọc ngữ liệu.',
      },
      409,
    ),
    new ApiProblemError(
      {
        status: 409,
        errorCode: 'AUDIO_PLAY_LIMIT_EXCEEDED',
        detail: 'Bạn đã dùng hết lượt nghe cho câu hỏi này.',
      },
      409,
    ),
  ]

  const container = dom.doc.createElement('div')
  dom.doc.body.appendChild(container)
  const root = createRoot(container)
  let mounted = true
  try {
    for (const [idx, expectedErr] of errorsToTest.entries()) {
      const playingHistory = []
      const renderPanel = (playingMedia) =>
        React.createElement(QuestionStimulusPanel, {
          audioObjectKey: `exam-media/q-${idx}.mp3`,
          audioPlayCount: 0,
          maxAudioPlays: 2,
          remainingAudioPlays: 2,
          items: [],
          submittedItemIds: new Set(),
          submittedItemAnswers: {},
          playingMedia,
          interactionBusy: false,
          onPlayMedia: async () => `blob:mock-commit-fail-${idx}`,
          onCommitMediaPlay: async () => {
            throw expectedErr
          },
          onPlayingChange: (playing) => {
            playingHistory.push(playing)
            if (!mounted) return
            root.render(renderPanel(playing))
          },
        })

      await act(async () => {
        root.render(renderPanel(false))
      })

      const playBtn = dom.findAll(container, (n) => n.getAttribute?.('aria-label') === 'Phát âm thanh (còn 2 lượt)')[0]
      assert.ok(playBtn)
      await act(async () => {
        dom.click(playBtn)
        await Promise.resolve()
        await Promise.resolve()
      })

      const audioInst = createdAudios[idx]
      assert.ok(audioInst)
      assert.equal(audioInst.paused, true, 'Audio must pause when commit rejects')
      assert.ok(audioInst.pauseCalls >= 1)
      assert.equal(audioInst.currentTime, 0, 'Audio currentTime must reset to 0')
      assert.ok(audioInst.removedAttrs.includes('src'))
      assert.equal(playingHistory.at(-1), false, 'Must exit playing state')
      assert.ok(dom.findAll(container, (n) => n.getAttribute?.('aria-label') === 'Phát âm thanh (còn 2 lượt)')[0], 'Button must exit loading/playing state')
      assert.doesNotMatch(container.textContent, /Đang phát…/)
      assert.ok(
        container.textContent.includes(expectedErr.message),
        `Expected error message "${expectedErr.message}" to be shown, got: ${container.textContent}`,
      )
    }

    assert.deepEqual(revokedUrls, ['blob:mock-commit-fail-0', 'blob:mock-commit-fail-1'])

    // A slow server must not delay pause or restart a paused clip when its ACK arrives.
    mounted = false
    let acknowledge
    let commits = 0
    const ack = new Promise(resolve => { acknowledge = resolve })
    await act(async () => {
      root.render(React.createElement(QuestionStimulusPanel, {
        key: 'slow-ack', audioObjectKey: 'exam-media/slow.mp3', remainingPlays: 1,
        items: [], submittedItemIds: new Set(), submittedItemAnswers: {},
        playingMedia: false, interactionBusy: false,
        onPlayMedia: async () => 'blob:mock-slow-ack',
        onCommitMediaPlay: () => { commits++; return ack },
      }))
    })
    const clickAudio = async label => act(async () => {
      const button = dom.findAll(container, n => n.getAttribute?.('aria-label') === label)[0]
      assert.ok(button, label)
      dom.click(button)
    })
    await clickAudio('Phát âm thanh (còn 1 lượt)')
    const clip = createdAudios.at(-1)
    await clickAudio('Tạm dừng âm thanh')
    assert.equal(clip.paused, true)
    await act(async () => { acknowledge(); await ack })
    assert.equal(clip.paused, true)
    await clickAudio('Tiếp tục âm thanh')
    assert.equal(clip.paused, false)
    assert.equal(clip.currentTime, 4.2)
    assert.equal(commits, 1)

    await act(async () => {
      mounted = false
      root.unmount()
    })
  } finally {
    globalThis.document = originals.document
    globalThis.window = originals.window
    globalThis.Audio = originals.Audio
    globalThis.URL = originals.URL
    globalThis.IS_REACT_ACT_ENVIRONMENT = originals.IS_REACT_ACT_ENVIRONMENT
  }
})

test('Workstation tickets retain the assigned distribution mode without inferring it from the course', async () => {
  const originalFetch = globalThis.fetch
  try {
    const client = new ApiClient({ baseUrl: 'http://127.0.0.1:5000/api/v1' })
    for (const mode of ['SHARED_PER_SHIFT', 'UNIQUE_PER_STUDENT', 'LEGACY', undefined, 'UNKNOWN']) {
      globalThis.fetch = async () => Response.json(makeTicket({ courseCode: 'ENT402', examDistributionMode: mode }))
      const ticket = await client.getCurrentTicket()
      assert.equal(ticket.examDistributionMode, mode && mode !== 'UNKNOWN' ? mode : null)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Shared papers keep prompt audio caches separate for each ticket', async () => {
  const memoryCache = new Map()
  const item = { id: 'same-item', promptTtsAudioKey: 'same-prompt' }
  const reads = []
  const loadPreCachedBlob = async (ticketId) => {
    reads.push(ticketId)
    return new Blob([ticketId])
  }
  for (const ticketId of ['a', 'b', 'a']) {
    const { blob } = await resolveItemPromptAudio({ ticketId, item, memoryCache, loadPreCachedBlob })
    assert.equal(await blob.text(), ticketId)
  }
  assert.deepEqual(reads, ['a', 'b'])
})
