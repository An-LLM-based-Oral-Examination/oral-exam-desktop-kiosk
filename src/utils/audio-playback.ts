import type {
  ConsumeSlotAudioPlayResponse,
  KioskQuestionItem,
  KioskSlotState,
  WorkstationExamQuestion,
} from '../types/official-exam.types'

export function shouldConsumeSlotAudioPlay(maxAudioPlays: number | null | undefined): boolean {
  return typeof maxAudioPlays === 'number' && Number.isFinite(maxAudioPlays)
}

export function resolveEffectiveSlotMaxAudioPlays(
  slotState: Pick<KioskSlotState, 'maxAudioPlays'> | null | undefined,
  question: Pick<WorkstationExamQuestion, 'maxAudioPlays'> | null | undefined,
): number | null {
  if (shouldConsumeSlotAudioPlay(slotState?.maxAudioPlays)) {
    return slotState?.maxAudioPlays ?? null
  }
  if (shouldConsumeSlotAudioPlay(question?.maxAudioPlays)) {
    return question?.maxAudioPlays ?? null
  }
  return null
}

export interface ExecuteSlotAudioPlayOptions {
  ticketId: string
  targetSlotId: string | null
  objectKey: string
  maxAudioPlays: number | null | undefined
  remainingAudioPlays?: number | null
  inFlight: { current: boolean }
  generation?: { current: number }
  signal?: AbortSignal
  isStale?: () => boolean
  createClientAttemptId?: () => string
  consumeSlotAudioPlay: (
    ticketId: string,
    slotId: string,
    clientAttemptId?: string,
    signal?: AbortSignal,
  ) => Promise<ConsumeSlotAudioPlayResponse>
  onCounterUpdated?: (counter: ConsumeSlotAudioPlayResponse) => void
  createCachedObjectUrl: (ticketId: string, objectKey: string) => Promise<string>
  playObjectUrl: (objectUrl: string) => Promise<void>
  revokeObjectUrl: (objectUrl: string) => void
}

export async function executeSlotAudioPlay(options: ExecuteSlotAudioPlayOptions): Promise<boolean> {
  if (options.inFlight.current) return false

  const generationRef = options.generation
  const expectedGen = generationRef ? generationRef.current : 0
  const isStaleNow = () =>
    Boolean(options.signal?.aborted) ||
    (generationRef !== undefined && generationRef.current !== expectedGen) ||
    Boolean(options.isStale?.())

  if (isStaleNow()) return false

  const requiresConsume = shouldConsumeSlotAudioPlay(options.maxAudioPlays)
  if (
    requiresConsume &&
    typeof options.remainingAudioPlays === 'number' &&
    options.remainingAudioPlays <= 0
  ) {
    throw new Error('Đã hết lượt nghe âm thanh cho bài này.')
  }

  options.inFlight.current = true
  let objectUrl: string | null = null
  try {
    // Load the decrypted local cache first so a cache failure never burns a server audio play.
    objectUrl = await options.createCachedObjectUrl(options.ticketId, options.objectKey)
    if (isStaleNow()) return false

    if (requiresConsume) {
      if (!options.targetSlotId) {
        throw new Error('Không xác định được Slot đang làm.')
      }
      const attemptId = options.createClientAttemptId?.()
      const counter = await options.consumeSlotAudioPlay(
        options.ticketId,
        options.targetSlotId,
        attemptId,
        options.signal,
      )
      if (isStaleNow()) return false
      options.onCounterUpdated?.(counter)
    }

    if (isStaleNow()) return false
    await options.playObjectUrl(objectUrl)
    return !isStaleNow()
  } finally {
    if (objectUrl) {
      options.revokeObjectUrl(objectUrl)
    }
    // Only release inFlight if no newer teardown/playback generation owns the lock.
    if (generationRef === undefined || generationRef.current === expectedGen) {
      options.inFlight.current = false
    }
  }
}

export interface ResolveItemPromptAudioOptions {
  ticketId: string
  item: Pick<KioskQuestionItem, 'id' | 'promptText' | 'promptTtsAudioKey'>
  memoryCache: Map<string, Blob>
  loadPreCachedBlob: (ticketId: string, objectKey: string) => Promise<Blob | null>
  synthesizeSpeech: (text: string, signal?: AbortSignal) => Promise<Blob>
  signal?: AbortSignal
}

export interface ResolvedItemPromptAudio {
  blob: Blob
  source: 'memory' | 'precache' | 'tts'
}

export function buildItemPromptAudioCacheKey(ticketId: string, itemId: string): string {
  return `${ticketId}:${itemId}`
}

export async function resolveItemPromptAudio(
  options: ResolveItemPromptAudioOptions,
): Promise<ResolvedItemPromptAudio> {
  const cacheKey = buildItemPromptAudioCacheKey(options.ticketId, options.item.id)
  const existing = options.memoryCache.get(cacheKey)
  if (existing) {
    return { blob: existing, source: 'memory' }
  }

  if (options.item.promptTtsAudioKey) {
    try {
      const preCached = await options.loadPreCachedBlob(
        options.ticketId,
        options.item.promptTtsAudioKey,
      )
      if (preCached && preCached.size > 0) {
        options.memoryCache.set(cacheKey, preCached)
        return { blob: preCached, source: 'precache' }
      }
    } catch (preCacheError) {
      if (preCacheError instanceof Error && preCacheError.name === 'AbortError') {
        throw preCacheError
      }
      // A broken official clip must not silently change the assessment voice.
    }
    throw new Error('Không tải được âm thanh chính thức. Vui lòng thử lại hoặc báo Giám thị.')
  }

  if (options.signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError')
  }

  const synthesized = await options.synthesizeSpeech(options.item.promptText, options.signal)
  options.memoryCache.set(cacheKey, synthesized)
  return { blob: synthesized, source: 'tts' }
}
