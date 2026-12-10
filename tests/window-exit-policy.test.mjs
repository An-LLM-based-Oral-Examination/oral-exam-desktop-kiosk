import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
const configSource = readFileSync(new URL('../electron/config.ts', import.meta.url), 'utf8')
const agentBridgeSource = readFileSync(new URL('../electron/windows-agent.ts', import.meta.url), 'utf8')
const keyboardLockdownSource = readFileSync(
  new URL('../native/Oes.WindowsAgent/Services/KeyboardLockdownService.cs', import.meta.url),
  'utf8',
)

test('window close is allowed before authentication and remains locked during an active exam', () => {
  assert.match(
    mainSource,
    /if \(!authenticatedWindowMode \|\| !isProductionLockdownEnabled\(\) \|\| exitAuthorized\) return/,
  )
  assert.match(
    mainSource,
    /authenticatedWindowMode && isWindowLockdownEnabled\(\) && !exitAuthorized/,
  )
})

test('development permits task switching while packaged authenticated mode owns the native keyboard hook', () => {
  assert.match(configSource, /isAltTabTestMode[\s\S]*return !app\.isPackaged/)
  assert.match(mainSource, /isProductionLockdownEnabled\(\)[\s\S]*setWindowsAgentKeyboardLockdown\(electronDirectory, true\)/)
  assert.match(mainSource, /app\.isPackaged[\s\S]*setWindowsAgentKeyboardLockdown\(electronDirectory, false\)/)
  assert.match(agentBridgeSource, /if \(keyboardLockdownRequested\) args\.push\('--keyboard-lockdown'\)/)
  assert.match(keyboardLockdownSource, /SetWindowsHookEx\(WhKeyboardLl/)
  assert.match(keyboardLockdownSource, /key is VkLWin or VkRWin \|\| winDown/)
  assert.match(keyboardLockdownSource, /altDown && key is VkTab or VkEscape or VkF4/)
})
