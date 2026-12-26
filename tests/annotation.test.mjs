import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { edit, intersects } = require('../node_modules/.tmp/test-dist/features/reading-annotation/ranges.js')
const first = { start: 2, end: 5, color: 'pink', note: 'abc' }
const second = { start: 5, end: 10, color: 'blue', note: '' }

test('annotations: adjoining selections stay separate and are ordered for range restoration', () => {
  assert.equal(intersects(first, second), false)
  assert.deepEqual(edit([second], first, first), [first, second])
})

test('annotations: a partial overlap never destroys a note, recoloring and deletion affect only the exact span', () => {
  const records = [first, second]
  const overlap = { ...second, start: 4 }
  assert.equal(edit(records, overlap, overlap), records)
  const updated = { ...first, color: 'mint' }
  assert.deepEqual(edit(records, first, updated), [updated, second])
  assert.deepEqual(edit(records, first, null), [second])
  assert.equal(records[0].color, 'pink')
})
