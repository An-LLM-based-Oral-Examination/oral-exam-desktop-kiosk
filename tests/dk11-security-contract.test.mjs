import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('DK-11 emergency exit remains fail-closed until Backend consumes a one-time challenge', () => {
  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const consumeIndex = appSource.indexOf('apiClient.consumeEmergencyExitChallenge')
  const localAuthorizeIndex = appSource.indexOf('window.kioskApi?.authorizeExitAfterSubmit()', consumeIndex)
  const requestExitIndex = appSource.indexOf('window.kioskApi?.requestExit()', localAuthorizeIndex)

  assert.ok(consumeIndex >= 0, 'Desktop must validate the one-time challenge with Backend')
  assert.ok(localAuthorizeIndex > consumeIndex, 'Local kiosk unlock must happen only after Backend authorization')
  assert.ok(requestExitIndex > localAuthorizeIndex, 'Exit request must happen only after local authorization')
  assert.match(appSource, /if \(!response\.exitAuthorized\) throw new Error/)
})

test('UX-06 Electron Main verifies uploaded bytes against the signed R2 checksum', () => {
  const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')

  assert.match(mainSource, /createHash\('sha256'\)/)
  assert.match(mainSource, /x-amz-checksum-sha256/)
  assert.match(mainSource, /checksumHeader !== actualSha256Base64/)
  assert.match(mainSource, /r2-upload-checksum-mismatch/)
  assert.ok(
    mainSource.indexOf("createHash('sha256')") < mainSource.indexOf('net.fetch(parsedUrl.toString()'),
    'Checksum must be verified before Electron sends bytes to R2',
  )
})
