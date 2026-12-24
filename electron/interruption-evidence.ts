import { createHash } from 'node:crypto'
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Local hints only. Never infer the cause of an abrupt process death or grant time here.
const hints = ['APP_CRASH', 'EMERGENCY_EXIT', 'DEVICE_POWER', 'NETWORK_LOSS'] as const
type Hint = typeof hints[number]

export class InterruptionEvidence {
  private active?: string
  private current?: Hint

  constructor(private readonly directory: string) {}

  request(device: string, ticket: unknown, action: unknown): Hint | 'UNKNOWN' {
    if (!device || typeof ticket !== 'string' || !ticket || ticket.length > 128) return 'UNKNOWN'
    const id = createHash('sha256').update(JSON.stringify([device, ticket])).digest('hex')
    const file = join(this.directory, 'interruption-' + id)
    if (action === 'read') {
      try {
        const hint = readFileSync(file, 'utf8')
        return hints.find(code => code === hint) ?? 'UNKNOWN'
      } catch { return 'UNKNOWN' }
    }
    if (action === 'emergency') {
      if (file === this.active) this.observe('EMERGENCY_EXIT')
    } else if (action === 'arm' || action === 'clear') {
      if (action === 'arm' || this.active === file) {
        this.active = action === 'arm' ? file : undefined
        this.current = undefined
      }
      this.remove(file)
    }
    return 'UNKNOWN'
  }

  observe(code: Hint): void {
    if (!this.active || this.current === code || this.current === 'EMERGENCY_EXIT' || this.current === 'APP_CRASH') return
    try {
      writeFileSync(this.active, code, { mode: 0o600 })
      this.current = code
    } catch { /* A full disk must not prevent recovery. */ }
  }

  resolved(code: 'NETWORK_LOSS' | 'DEVICE_POWER'): void {
    if (this.active && this.current === code) {
      this.remove(this.active)
      this.current = undefined
    }
  }

  private remove(file: string): void {
    try { unlinkSync(file) } catch { /* Usually no hint has been recorded. */ }
  }
}
