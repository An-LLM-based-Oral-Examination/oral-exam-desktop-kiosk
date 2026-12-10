export interface MonotonicServerClock {
  now(): number
  sync(serverUtcNow: string | number): boolean
}

// Capture the browser monotonic source once. Audio tests and media code may temporarily
// replace performance.now(); the exam clock must keep an independent time base.
const defaultMonotonicNow = globalThis.performance.now.bind(globalThis.performance)

export function createMonotonicServerClock(
  monotonicNow: () => number = defaultMonotonicNow,
): MonotonicServerClock {
  let serverEpochMs = Date.now()
  let monotonicAnchorMs = monotonicNow()

  return {
    now(): number {
      return serverEpochMs + Math.max(0, monotonicNow() - monotonicAnchorMs)
    },
    sync(serverUtcNow: string | number): boolean {
      const parsed = typeof serverUtcNow === 'number' ? serverUtcNow : Date.parse(serverUtcNow)
      if (!Number.isFinite(parsed)) return false
      serverEpochMs = parsed
      monotonicAnchorMs = monotonicNow()
      return true
    },
  }
}
