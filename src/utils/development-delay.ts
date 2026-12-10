export async function waitForDevelopmentDelay(
  isDevelopment: unknown,
  rawDelayMs: unknown,
): Promise<void> {
  if (isDevelopment !== true && isDevelopment !== 'true') return
  const delayMs = typeof rawDelayMs === 'string' ? Number.parseInt(rawDelayMs, 10) : Number(rawDelayMs)
  if (!Number.isFinite(delayMs) || delayMs <= 0) return
  await new Promise((resolve) => globalThis.setTimeout(resolve, Math.min(delayMs, 120_000)))
}
