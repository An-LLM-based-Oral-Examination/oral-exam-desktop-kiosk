import test from 'node:test'
import assert from 'node:assert/strict'
import { WritingHistoryManager, WritingTimeTracker, writingSaveState } from '../node_modules/.tmp/test-dist/utils/writing-history.js'

const snapshot = text => ({ text, start: text.length, end: text.length })

test('writing switches preserve trailing whitespace and both directions of history', () => {
  const history = new WritingHistoryManager()
  history.record('a', snapshot('One '), snapshot('One two \n'), 'insertText')
  history.record('b', snapshot(''), snapshot('Other'), 'insertText')
  const restored = history.editorText('a', 'One two')
  assert.equal(restored, 'One two \n')
  history.resume('a', restored)
  assert.deepEqual(history.move('a', restored, 'undo'), snapshot('One '))
  const prior = history.editorText('a', 'One')
  assert.deepEqual(history.move('a', prior, 'redo'), snapshot('One two \n'))
  assert.equal(history.editorText('a', 'New server content'), 'New server content')
  assert.equal(history.editorText('b', 'One two'), 'One two')
})

test('a delayed local save cannot regress the status of an acknowledged essay', () => {
  assert.equal(writingSaveState('Latest ', 'Latest'), 'synced')
  assert.equal(writingSaveState('Latest', null), 'local')
  assert.equal(writingSaveState('Newer', 'Latest'), 'local')
  assert.equal(writingSaveState('', 'Latest'), 'local')
  assert.equal(writingSaveState('Newer', 'Latest', true), 'syncing')
})

test('writing accumulates open time per item, excluding other items and waiting time', () => {
  const clock = new WritingTimeTracker()
  clock.select('a', 1000)
  clock.select('b', 11000)
  clock.select(undefined, 16500)
  clock.select('a', 96500)
  assert.equal(clock.seconds('a', 100500), 14)
  assert.equal(clock.seconds('b', 100500), 6)
  clock.select(undefined, 101500)
  assert.equal(clock.seconds('a', 200000), 15)
})

test('reloading a local writing draft seeds elapsed time only once', () => {
  const clock = new WritingTimeTracker()
  clock.restore('a', 23)
  clock.select('a', 1000)
  clock.restore('a', 31)
  assert.equal(clock.seconds('a', 4000), 26)
  assert.equal(clock.seconds('a', 20_000_000), 14400)
})
