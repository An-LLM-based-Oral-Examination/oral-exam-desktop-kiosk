// Run with electron after npm test. Isolated profile, no API, credentials or kiosk lockdown.
const { app, safeStorage, ipcMain, BrowserWindow } = require('electron')
const { RecoveryArchive } = require('../node_modules/.tmp/test-dist-electron/recovery-archive.js')
const { mkdtempSync, writeFileSync, readdirSync } = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const started = performance.now()
let stage = 'startup'
function checkpoint(name) {
  stage = name
  console.log(Math.round(performance.now() - started) + ' ms ' + name)
}
const watchdog = setTimeout(() => {
  console.error('Recovery smoke stalled at ' + stage)
  app.exit(1)
}, 25000)
watchdog.unref()

const profile = mkdtempSync(path.join(os.tmpdir(), 'oes-archive-smoke-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.disableHardwareAcceleration()
// A hidden test window never receives focus. Do not let Chromium defer its work.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-background-networking')

app.whenReady().then(async () => {
  checkpoint('ready')
  assert.ok(await safeStorage.isAsyncEncryptionAvailable())
  checkpoint('safeStorage')
  const root = path.join(profile, 'exam-recovery')
  const html = path.join(profile, 'test.html')
  writeFileSync(html, '<!doctype html><title>Archive storage test</title>')
  ipcMain.handle('recovery-archive', async (_event, request) => {
    checkpoint(request.action)
    await new RecoveryArchive(root, safeStorage).request(request)
    return true
  })
  const win = new BrowserWindow({show:false,webPreferences:{
    backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.resolve(__dirname,'../dist-electron/preload.cjs'),
  }})
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('Renderer exited during ' + stage, details.reason)
    app.exit(1)
  })
  await win.loadFile(html)
  checkpoint('loaded')
  const exercise = async () => {
    const proofs = []
    const ticket = 'test-archive'
    for (const kind of ['WRITING','AUDIO']) {
      const bytes = new TextEncoder().encode('test-' + kind).buffer
      const buffer = await crypto.subtle.digest('SHA-256',bytes)
      const hash = [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2,'0')).join('')
      const proof = {key:ticket+':q:'+kind,hash,submissionId:'id-'+kind}
      if (!await window.kioskApi.recoveryArchive({action:'save',ticket,proof,kind,bytes})) throw Error(kind)
      proofs.push(proof)
    }
    const message = {ticket,proofs,version:'test',receivedAt:100,now:100}
    await window.kioskApi.recoveryArchive({...message,action:'finalize'})
    return message
  }
  const message = await win.webContents.executeJavaScript('(' + exercise.toString() + ')()')
  assert.equal(readdirSync(path.join(root,message.ticket)).length,3)
  const expiry = {...message,action:'expire',now:100+10*86400000}
  const invoke = request => win.webContents.executeJavaScript('window.kioskApi.recoveryArchive('+JSON.stringify(request)+')')
  assert.ok(await invoke({...expiry,action:'prepare-expiry'}))
  assert.deepEqual(readdirSync(root), [message.ticket + '.expired'])
  assert.ok(await invoke(expiry))
  assert.ok(await invoke(expiry))
  assert.equal(readdirSync(root).length,0)
  clearTimeout(watchdog)
  checkpoint('complete')
  console.log('PASS real Electron sandbox preload, IPC, safeStorage, two encrypted answers, final manifest and expiry')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
