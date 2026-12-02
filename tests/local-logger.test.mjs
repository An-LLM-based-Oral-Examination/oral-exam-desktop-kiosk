import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createLocalLogger, sanitizeLogValue } = require('../node_modules/.tmp/test-dist-electron/local-logger.js')

test('DK-11 local logger redacts secrets and exam content recursively', () => {
  const sanitized = sanitizeLogValue({
    authorization: 'Bearer abc.def.ghi',
    password: 'Password123!',
    transcriptWhisper: 'spoken answer',
    questionText: 'secret exam prompt',
    deviceFingerprint: 'raw-machine-id',
    safeStatus: 503,
    message:
      'Request failed Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature https://bucket.r2.cloudflarestorage.com/a?X-Amz-Signature=secret 00112233-4455-6677-8899-aabbccddeeff',
  })

  assert.deepEqual(sanitized, {
    authorization: '[REDACTED]',
    password: '[REDACTED]',
    transcriptWhisper: '[REDACTED]',
    questionText: '[REDACTED]',
    deviceFingerprint: '[REDACTED]',
    safeStatus: 503,
    message: 'Request failed Bearer [REDACTED] https://bucket.r2.cloudflarestorage.com/a?[REDACTED] [REDACTED]',
  })
})

test('DK-11 local logger writes JSON lines and keeps a bounded rotated file set', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'oes-kiosk-log-'))
  try {
    const logger = createLocalLogger(directory, {
      maxFileBytes: 1_024,
      maxFiles: 3,
      now: () => new Date('2026-12-02T00:00:00.000Z'),
    })

    for (let index = 0; index < 40; index += 1) {
      logger.info('rotation-test', { index, detail: 'x'.repeat(120) })
    }

    const files = readdirSync(directory).sort()
    assert.deepEqual(files, ['kiosk.log', 'kiosk.log.1', 'kiosk.log.2'])

    const activeLines = readFileSync(path.join(directory, 'kiosk.log'), 'utf8').trim().split('\n')
    assert.ok(activeLines.length > 0)
    const latest = JSON.parse(activeLines.at(-1))
    assert.equal(latest.timestampUtc, '2026-12-02T00:00:00.000Z')
    assert.equal(latest.event, 'rotation-test')
    assert.equal(latest.metadata.index, 39)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
