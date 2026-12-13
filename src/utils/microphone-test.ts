export const MIC_TEST_REQUIRED_SIGNAL_MS = 2_000
export const MIC_TEST_MIN_DECIBELS = 50

// Count sampled sound, not time spent waiting for permission or silent frames.
// A throttled/background frame cannot stand in for unobserved audio.
export function createMicrophoneSignalTracker() {
  let previousTime: number | null = null
  let previousHadSignal = false
  let signalMs = 0
  return (level: number, now: number): boolean => {
    const hasSignal = level > MIC_TEST_MIN_DECIBELS
    if (previousTime !== null && previousHadSignal && hasSignal) {
      signalMs += Math.min(100, Math.max(0, now - previousTime))
    }
    previousTime = now
    previousHadSignal = hasSignal
    return signalMs >= MIC_TEST_REQUIRED_SIGNAL_MS
  }
}
