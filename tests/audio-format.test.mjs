import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { REQUIRED_RECORDING_MIME_TYPE, supportsRequiredRecordingFormat } = await import(
  pathToFileURL(path.join(root, 'node_modules', '.tmp', 'test-dist', 'utils', 'audio-format.js')).href
)

test('required recording format is WebM', () => {
  assert.equal(REQUIRED_RECORDING_MIME_TYPE, 'audio/webm')
})

test('recording support is fail-closed when capability detection is unavailable', () => {
  assert.equal(supportsRequiredRecordingFormat(undefined), false)
  assert.equal(supportsRequiredRecordingFormat(class UnsupportedRecorder {}), false)
})

test('recording support delegates to MediaRecorder capability detection', () => {
  class SupportedRecorder {
    static isTypeSupported(mimeType) {
      return mimeType === 'audio/webm'
    }
  }

  class RejectedRecorder {
    static isTypeSupported() {
      return false
    }
  }

  assert.equal(supportsRequiredRecordingFormat(SupportedRecorder), true)
  assert.equal(supportsRequiredRecordingFormat(RejectedRecorder), false)
})
