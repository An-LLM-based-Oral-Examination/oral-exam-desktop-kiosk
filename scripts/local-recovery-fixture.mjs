import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export const recoveryDatabase = 'oralexam_kiosk_b01_e2e_20261212'
export const recoveryApiBase = 'http://127.0.0.1:5015/api/v1'

export function fixtureSql(statement) {
  return execFileSync('docker', ['exec', 'oralexam-postgres', 'psql', '-U', 'oralexam', '-d', recoveryDatabase,
    '-v', 'ON_ERROR_STOP=1', '-Atc', statement], { encoding: 'utf8', windowsHide: true }).trim()
}

/** Verify the actual listener/container/database identity before any API/SQL mutation. */
export function assertRecoveryFixture() {
  assert.equal(process.env.KIOSK_E2E_ALLOW_MUTATION, '1', 'Disposable E2E mutation opt-in required.')
  let container
  try {
    container = JSON.parse(execFileSync('docker', ['inspect', 'oralexam-kiosk-b01-e2e'], { encoding: 'utf8', windowsHide: true }))[0]
  } catch { throw new Error('Start the isolated recovery API fixture first.') }
  const connection = container.Config.Env.find(entry => entry.startsWith('ConnectionStrings__DefaultConnection=')) ?? ''
  assert.ok(new RegExp(`(?:^|;)Database=${recoveryDatabase}(?:;|$)`).test(connection), 'API must point to the disposable cloned database.')
  assert.ok(/(?:=|;)Host=(?:postgres|oralexam-postgres);/.test(connection), 'Only the local PostgreSQL container is permitted.')
  assert.ok(container.State.Running)
  assert.ok(container.NetworkSettings.Ports['5000/tcp'].some(port => port.HostIp === '127.0.0.1' && port.HostPort === '5015'))
  assert.equal(fixtureSql('SELECT current_database();'), recoveryDatabase)
}
