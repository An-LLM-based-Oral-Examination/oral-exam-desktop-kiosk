import test from 'node:test'
import assert from 'node:assert/strict'
import {
  currentAttemptScope,
  scopedDatabaseName,
  setExamAttemptStorageScope,
} from '../node_modules/.tmp/test-dist/services/storage-scope.js'

test('makeup namespace isolates local stores and archive paths without changing API ticket ids', () => {
  setExamAttemptStorageScope(null)
  assert.equal(scopedDatabaseName('oral-exam-recovery'), 'oral-exam-recovery')
  assert.equal(currentAttemptScope(), '')

  setExamAttemptStorageScope('ABCDEF0123456789ABCDEF0123456789')
  assert.equal(
    scopedDatabaseName('oral-exam-recovery'),
    'oral-exam-recovery-abcdef0123456789abcdef0123456789',
  )
  setExamAttemptStorageScope(null)
})

test('invalid recovery namespaces cannot silently open the original attempt', () => {
  setExamAttemptStorageScope('b'.repeat(32))
  for (const value of ['ticket-1', '', 123, '../old', 'a'.repeat(33)]) {
    assert.throws(() => setExamAttemptStorageScope(value))
    assert.equal(currentAttemptScope(), 'b'.repeat(32))
  }
  setExamAttemptStorageScope(null)
})
