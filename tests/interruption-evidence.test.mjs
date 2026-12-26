import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../electron/interruption-evidence.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
})
const { InterruptionEvidence } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'oes-hint-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const journal = new InterruptionEvidence(dir)
  const command = action => journal.request('device-A', 'ticket-A', action)
  command('arm')
  return { journal, dir, command }
}

test('crash hint survives restart, contains no identity or answer, and is scoped to device and ticket', t => {
  const { journal, dir } = fixture(t)
  journal.observe('APP_CRASH')
  journal.observe('NETWORK_LOSS')
  const [file] = readdirSync(dir)
  assert.match(file, /^interruption-[a-f0-9]{64}$/)
  assert.equal(readFileSync(join(dir, file), 'utf8'), 'APP_CRASH')
  const next = new InterruptionEvidence(dir)
  assert.equal(next.request('device-A', 'ticket-B', 'read'), 'UNKNOWN')
  assert.equal(next.request('device-B', 'ticket-A', 'read'), 'UNKNOWN')
  assert.equal(next.request('device-A', 'ticket-A', 'read'), 'APP_CRASH')
  next.request('device-A', 'ticket-A', 'arm')
  assert.equal(next.request('device-A', 'ticket-A', 'read'), 'UNKNOWN')
})

test('recovered transient events and malformed evidence cannot classify the next interruption', t => {
  const { journal, command, dir } = fixture(t)
  for (const code of ['NETWORK_LOSS', 'DEVICE_POWER']) {
    journal.observe(code)
    assert.equal(command('read'), code)
    journal.resolved(code)
    assert.equal(command('read'), 'UNKNOWN')
  }
  command('emergency')
  assert.equal(command('read'), 'EMERGENCY_EXIT')
  writeFileSync(join(dir, readdirSync(dir)[0]), 'SYSTEM')
  assert.equal(command('read'), 'UNKNOWN')
  command('clear')
  journal.observe('APP_CRASH')
  assert.deepEqual(readdirSync(dir), [])
})
