import test from 'node:test'
import assert from 'node:assert/strict'
import { WritingHistoryManager } from '../node_modules/.tmp/test-dist/utils/writing-history.js'

const snap = (text, start = text.length, end = start) => ({ text, start, end })

test('writing preserves independent undo and redo across items and rejects stale drafts', () => {
  const h = new WritingHistoryManager()
  h.record('a', snap('abc', 1, 3), snap('ax'), 'insertText')
  assert.deepEqual(h.move('a', 'ax', 'undo'), snap('abc', 1, 3))
  h.record('b', snap(''), snap('b'), 'insertText')
  h.resume('a', 'abc')
  assert.deepEqual(h.move('a', 'abc', 'redo'), snap('ax'))
  assert.equal(h.move('b', 'b', 'undo').text, '')
  h.resume('a', 'recovered')
  assert.equal(h.move('a', 'ax', 'undo'), undefined)
  assert.equal(new WritingHistoryManager().move('b', '', 'redo'), undefined)
})

test('typing groups, pause breaks the group and edits after undo clear redo', () => {
  const h = new WritingHistoryManager()
  h.record('q', snap(''), snap('a'), 'insertText', 1)
  h.record('q', snap('a'), snap('ab'), 'insertText', 50)
  h.record('q', snap('ab'), snap('abc'), 'insertText', 1000)
  assert.equal(h.move('q', 'abc', 'undo').text, 'ab')
  assert.equal(h.move('q', 'ab', 'undo').text, '')
  h.record('q', snap(''), snap('x'), 'insertText')
  assert.equal(h.status('q', 'x').redo, false)
})

test('writing retains the latest 10 steps per item', () => {
  const h = new WritingHistoryManager()
  for (let i = 0; i < 20; i++) h.record('q', snap(String(i)), snap(String(i+1)), 'insertFromPaste')
  for (let i = 20; i > 10; i--) assert.equal(h.move('q', String(i), 'undo').text, String(i-1))
  assert.equal(h.move('q', '10', 'undo'), undefined)
})
