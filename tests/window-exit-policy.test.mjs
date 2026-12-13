import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
const configSource = readFileSync(new URL('../electron/config.ts', import.meta.url), 'utf8')
const agentBridgeSource = readFileSync(new URL('../electron/windows-agent.ts', import.meta.url), 'utf8')
const securitySource = readFileSync(new URL('../electron/security.ts', import.meta.url), 'utf8')
const antiCheatSource = readFileSync(new URL('../src/hooks/useAntiCheatMonitor.ts', import.meta.url), 'utf8')
const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const apiSource = readFileSync(new URL('../src/services/api.ts', import.meta.url), 'utf8')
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
    /authenticatedWindowMode && isProductionLockdownEnabled\(\) && !exitAuthorized/,
  )
})

test('shift policy controls native keyboard hook while development still permits task switching', () => {
  assert.match(configSource, /isAltTabTestMode[\s\S]*return !app\.isPackaged/)
  assert.match(mainSource, /keyboardLockdownEnabled = policy\?\.enableKeyboardLockdown !== false/)
  assert.match(mainSource, /setWindowsAgentKeyboardLockdown\(electronDirectory, keyboardLockdownEnabled\)/)
  assert.match(mainSource, /\(\) => keyboardLockdownEnabled/)
  assert.match(securitySource, /shouldBlockKeyboardShortcuts\(\) && \(isTaskSwitchShortcut \|\| isNavigationShortcut\)/)
  assert.match(antiCheatSource, /enableKeyboardLockdown && blockedTaskOrNav/)
  assert.match(apiSource, /enableKeyboardLockdown: record\.enableKeyboardLockdown !== false/)
  assert.match(appSource, /enableKeyboardLockdown: enableKeyboardLockdownRef\.current/)
  assert.match(mainSource, /app\.isPackaged[\s\S]*setWindowsAgentKeyboardLockdown\(electronDirectory, false\)/)
  assert.match(agentBridgeSource, /if \(keyboardLockdownRequested\) args\.push\('--keyboard-lockdown'\)/)
  assert.match(keyboardLockdownSource, /SetWindowsHookEx\(WhKeyboardLl/)
  assert.match(keyboardLockdownSource, /wParam == WmKeyUp/)
  assert.match(keyboardLockdownSource, /wParam == WmSysKeyUp/)
  assert.match(keyboardLockdownSource, /data\.Flags & LlkhfAltDown/)
  assert.match(keyboardLockdownSource, /catch \(Exception ex\)[\s\S]*_startupError = ex;[\s\S]*_started\.Set\(\)/)
  assert.match(keyboardLockdownSource, /DllImport\("kernel32\.dll"\)[\s\S]*GetCurrentThreadId/)
  assert.match(keyboardLockdownSource, /key is VkLWin or VkRWin \|\| winDown/)
  assert.match(keyboardLockdownSource, /altDown && key is VkTab or VkEscape or VkF4/)
})

test('keyboard hook failure keeps the environment agent alive and reports fail-closed state', () => {
  const programSource = readFileSync(new URL('../native/Oes.WindowsAgent/Program.cs', import.meta.url), 'utf8')
  assert.match(programSource, /catch \(Exception ex\)[\s\S]*keyboardLockdownError = ex\.GetBaseException\(\)\.Message/)
  assert.match(programSource, /KeyboardLockdownRequested = keyboardLockdownRequested/)
  assert.match(programSource, /KeyboardLockdownActive = keyboardLockdown\?\.IsActive == true/)
})

test('fresh scans require hook confirmation from the current watch process', { skip: process.platform !== 'win32' }, async () => {
  const require = createRequire(import.meta.url)
  const Module = require('node:module')
  const originalLoad = Module._load
  const bridgePath = require.resolve('../node_modules/.tmp/test-dist-electron/windows-agent.js')
  const children = []
  Module._load = function (request) {
    if (request === 'electron/main') return { app: { isPackaged: false } }
    if (request === 'node:fs') return { existsSync: () => true }
    if (request === 'node:child_process') return { spawn: () => {
      const child = new EventEmitter()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.kill = () => { child.emit('exit', 0); return true }
      children.push(child)
      return child
    } }
    return originalLoad.apply(this, arguments)
  }
  let bridge
  const snapshot = { deviceFingerprint: 'test-device-fingerprint', displayCount: 1,
    keyboardLockdownRequested: false, keyboardLockdownActive: false }
  const scan = async () => {
    const result = bridge.probeWindowsAgentFresh('.')
    children.at(-1).stdout.write(`${JSON.stringify(snapshot)}\n`)
    return result
  }
  try {
    delete require.cache[bridgePath]
    bridge = require(bridgePath)
    bridge.setWindowsAgentKeyboardLockdown('.', true)
    const pending = await scan()
    assert.equal(pending.keyboardLockdownRequested, true)
    assert.equal(pending.keyboardLockdownActive, false, 'one-shot probe cannot confirm the hook')
    const watch = children[0]
    watch.stdout.write(`${JSON.stringify({ ...snapshot, keyboardLockdownRequested: true, keyboardLockdownActive: true })}\n`)
    assert.equal((await scan()).keyboardLockdownActive, true)
    watch.emit('exit', 1)
    assert.equal((await scan()).keyboardLockdownActive, false, 'restart must discard the previous hook confirmation')
    bridge.setWindowsAgentKeyboardLockdown('.', false)
    assert.equal((await scan()).keyboardLockdownRequested, false, 'demo policy remains disabled')
  } finally {
    bridge?.stopWindowsAgentWatch()
    Module._load = originalLoad
    delete require.cache[bridgePath]
  }
})
