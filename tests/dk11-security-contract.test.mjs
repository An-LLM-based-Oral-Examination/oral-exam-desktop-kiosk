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
