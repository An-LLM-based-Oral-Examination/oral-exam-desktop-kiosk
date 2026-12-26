import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  describeAudioGuardFailure,
  evaluateAudioCapture,
  isPromptEcho,
} from '../node_modules/.tmp/test-dist/utils/audio-guard.js'
import { SignInScreen } from '../node_modules/.tmp/test-dist/screens/SignInScreen.js'

test('single words allow brief speech while rejecting silence and empty or invalid captures', () => {
  assert.equal(evaluateAudioCapture(600, 80, true), null)
  assert.equal(evaluateAudioCapture(600, 80), 'TOO_SHORT')
  assert.equal(evaluateAudioCapture(300, 20, true), null)
  assert.equal(evaluateAudioCapture(299, 80, true), 'TOO_SHORT')
  assert.equal(evaluateAudioCapture(NaN, 80, true), 'TOO_SHORT')
  assert.equal(evaluateAudioCapture(600, 0, true), 'SILENT')
  assert.match(describeAudioGuardFailure('TOO_SHORT', true, true), /0.3 seconds/)
})

test('DK-09 audio guard rejects short, silent, and exact prompt-echo captures conservatively', () => {
  assert.equal(evaluateAudioCapture(1_499, 80), 'TOO_SHORT')
  assert.equal(evaluateAudioCapture(1_500, 19), 'SILENT')
  assert.equal(evaluateAudioCapture(1_500, 20), null)
  assert.equal(isPromptEcho('Trình bày mô hình Clean Architecture', 'Trình bày mô hình Clean Architecture'), true)
  assert.equal(isPromptEcho('Clean Architecture có bốn lớp và đảo chiều phụ thuộc.', 'Trình bày mô hình Clean Architecture'), false)
  assert.match(describeAudioGuardFailure('TOO_SHORT'), /1,5 giây/)
})

test('DK-09 sign-in hides diagnostics and expands authenticated windows according to focus policy', () => {
  const html = renderToStaticMarkup(React.createElement(SignInScreen, {
    username: '', password: '', newPassword: '', mustChangePassword: false, busy: false,
    runtimeReady: true, appVersion: '0.1.1', isKioskMode: true,
    deviceId: 'device-1234567890-abcdef', apiHealth: 'online',
    onUsername() {}, onPassword() {}, onNewPassword() {},
    async onLogin() {}, async onChangePassword() {}, onCancelChangePassword() {},
    async onTestSpeaker() {},
  }))
  assert.doesNotMatch(html, /API sẵn sàng/)
  assert.doesNotMatch(html, /Thiết bị device-…abcdef/)
  assert.doesNotMatch(html, /API mất kết nối/)
  assert.match(html, /Phiên bản 0.1.1/)
  assert.match(html, /Kiểm tra âm thanh \(5s\)/)

  const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
  const preloadSource = readFileSync(new URL('../electron/preload.ts', import.meta.url), 'utf8')
  const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(mainSource, /width: 620/)
  assert.match(mainSource, /ipcMain\.handle\('enter-authenticated-mode'/)
  assert.match(mainSource, /mainWindow\.setFullScreen\(focusMonitoringEnabled\)/)
  assert.match(mainSource, /if \(!focusMonitoringEnabled\) mainWindow\.maximize\(\)/)
  assert.match(mainSource, /ipcMain\.handle\('enter-sign-in-mode'/)
  assert.match(mainSource, /authenticatedWindowMode = false/)
  assert.match(mainSource, /mainWindow\.setFullScreen\(false\)/)
  assert.match(mainSource, /mainWindow\.setSize\(620, 760\)/)
  assert.match(preloadSource, /enterAuthenticatedMode:[\s\S]*enter-authenticated-mode/)
  assert.match(preloadSource, /enterSignInMode:.*enter-sign-in-mode/)
  assert.match(appSource, /await window\.kioskApi\?\.enterAuthenticatedMode\?\.\(\{/)
  assert.match(appSource, /screen === 'sign-in'[\s\S]*enterSignInMode/)
  assert.ok(
    appSource.indexOf('await continueAfterAuthentication()') <
      appSource.indexOf('await window.kioskApi?.enterAuthenticatedMode?.({'),
    'window must enter fullscreen only after the ticket is loaded successfully',
  )
  assert.match(appSource, /catch \(loginError\)[\s\S]*enterSignInMode/)

  const examSource = readFileSync(new URL('../src/screens/ExamScreen.tsx', import.meta.url), 'utf8')
  assert.match(examSource, /Xác nhận nộp bài\?/)
  assert.match(examSource, /pendingTurnDraftsCount > 0/)
  const sessionInfoSource = readFileSync(new URL('../src/components/ExamSessionInfo.tsx', import.meta.url), 'utf8')
  assert.match(sessionInfoSource, /isOnline \? t\('Đã kết nối', 'Connected'\) : t\('Mất kết nối', 'Offline'\)/)
  assert.match(sessionInfoSource, /pendingTurnDraftsCount} \{t\('chờ đồng bộ', 'pending sync'\)/)
  assert.doesNotMatch(sessionInfoSource, /Mất kết nối — bài làm vẫn được lưu/)
})

test('DK-10 packaged kiosk enables OS content protection, strict CSP, and expanded Windows signals', () => {
  const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
  assert.match(mainSource, /if \(kioskMode\) mainWindow\.setContentProtection\(true\)/)
  assert.match(mainSource, /if \(!app\.isPackaged\) return/)
  assert.match(mainSource, /connect-src 'self' https:\/\/oralexam\.io\.vn https:\/\/\*\.r2\.cloudflarestorage\.com/)
  assert.doesNotMatch(mainSource.match(/const PACKAGED_CSP = \[[\s\S]*?\]\.join/)?.[0] ?? '', /http:\/\//)

  const agentSource = readFileSync(
    new URL('../native/Oes.WindowsAgent/Services/EnvironmentProbeService.cs', import.meta.url),
    'utf8',
  )
  for (const signal of ['chrome', 'msedge', 'firefox', 'teams', 'screenclippinghost', 'vb-cable', 'voicemeeter', 'obs virtual']) {
    assert.match(agentSource.toLowerCase(), new RegExp(signal.replace('-', '\\-')))
  }
  assert.match(agentSource, /MMDevices\\Audio\\Capture/)
})
