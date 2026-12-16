import type { KioskQuestionItem } from '../types/official-exam.types'
import { TtsFormattedText } from './TtsFormattedText'
import { ExamIcon } from './ExamIcon'

interface QuestionStimulusPanelProps {
  audioObjectKey?: string | null
  audioPlayCount?: number
  maxAudioPlays?: number | null
  remainingAudioPlays?: number | null
  items?: KioskQuestionItem[]
  activeItemId?: string | null
  submittedItemIds: ReadonlySet<string>
  submittedItemAnswers: Readonly<Record<string, string>>
  playingMedia: boolean
  interactionBusy: boolean
  isAudioPromptOral?: boolean
  hideItemPromptByDefault?: boolean
  playingItemAudioId?: string | null
  itemAudioErrors?: Readonly<Record<string, string>>
  revealedFallbackItemIds?: ReadonlySet<string>
  onPlayMedia?: (objectKey: string) => Promise<void>
  onPlayItemAudio?: (item: KioskQuestionItem) => Promise<void>
  onRevealItemFallback?: (itemId: string) => void
  onSelectItem?: (itemId: string) => void
}

export function QuestionStimulusPanel({
  audioObjectKey,
  audioPlayCount = 0,
  maxAudioPlays = null,
  remainingAudioPlays = null,
  items = [],
  activeItemId,
  submittedItemIds,
  submittedItemAnswers,
  playingMedia,
  interactionBusy,
  isAudioPromptOral = false,
  hideItemPromptByDefault = false,
  playingItemAudioId = null,
  itemAudioErrors,
  revealedFallbackItemIds,
  onPlayMedia,
  onPlayItemAudio,
  onRevealItemFallback,
  onSelectItem,
}: QuestionStimulusPanelProps) {
  const sortedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  const hasAudio = Boolean(audioObjectKey && onPlayMedia)
  if (!hasAudio && sortedItems.length === 0) return null

  const hasPlayLimit = typeof maxAudioPlays === 'number' && Number.isFinite(maxAudioPlays)
  const safePlayCount = Math.max(0, audioPlayCount)
  const safeRemaining = hasPlayLimit
    ? Math.max(0, remainingAudioPlays ?? maxAudioPlays - safePlayCount)
    : null
  const isPlayExhausted = hasPlayLimit && safeRemaining !== null && safeRemaining <= 0

  const audioButtonLabel = playingMedia
    ? 'Đang phát…'
    : isPlayExhausted
      ? 'Đã hết lượt nghe'
      : hasPlayLimit
        ? `Phát âm thanh (còn ${safeRemaining} lượt)`
        : 'Nghe âm thanh'

  return (
    <div className="v41-stimulus-panel">
      {hasAudio ? (
        <div className="v41-audio-control-bar">
          <button
            className="btn btn-secondary"
            type="button"
            disabled={playingMedia || interactionBusy || isPlayExhausted || playingItemAudioId !== null}
            onClick={() => void onPlayMedia?.(audioObjectKey as string)?.catch(() => undefined)}
          >
            <ExamIcon name="headphones" size={19} /> {audioButtonLabel}
          </button>
          {hasPlayLimit ? (
            <span className="v41-audio-play-counter" role="status">
              Đã nghe {safePlayCount} / {maxAudioPlays} lượt
            </span>
          ) : null}
        </div>
      ) : null}
      {sortedItems.length > 0 ? (
        <div className="v41-item-list" aria-label="Các câu hỏi con">
          {sortedItems.map((item) => {
            const isSubmitted = submittedItemIds.has(item.id)
            const isActive = item.id === activeItemId && !isSubmitted
            const submittedAnswer = submittedItemAnswers[item.id]?.trim()
            const itemAudioError = itemAudioErrors?.[item.id] ?? ''
            const isFallbackRevealed = Boolean(revealedFallbackItemIds?.has(item.id))
            const isPromptHidden = Boolean(hideItemPromptByDefault && !isFallbackRevealed)
            const showItemAudioControl = Boolean(
              onPlayItemAudio && (isAudioPromptOral || item.promptTtsAudioKey),
            )
            const isThisItemPlaying = playingItemAudioId === item.id

            return (
              <article
                key={item.id}
                className={`v41-item-card ${isActive ? 'is-active' : ''} ${isSubmitted ? 'is-submitted' : ''}`}
                aria-current={isActive ? 'step' : undefined}
              >
                <div className="v41-item-card-header">
                  <strong>Câu {item.orderIndex}</strong>
                  <span>{isSubmitted ? 'Đã lưu' : isActive ? 'Đang làm' : 'Chưa trả lời'}</span>
                </div>
                {!isPromptHidden ? (
                  <>
                    {hideItemPromptByDefault && isFallbackRevealed ? (
                      <span className="v41-item-fallback-badge">Văn bản dự phòng</span>
                    ) : null}
                    <p><TtsFormattedText text={item.promptText} /></p>
                  </>
                ) : (
                  <p className="v41-item-audio-hidden-hint">
                    Câu hỏi âm thanh — nhấn nút bên dưới để nghe nội dung câu hỏi.
                  </p>
                )}
                {showItemAudioControl ? (
                  <div className="v41-item-audio-controls">
                    <button
                      type="button"
                      className="btn btn-secondary v41-item-audio-btn"
                      disabled={interactionBusy || playingMedia || playingItemAudioId !== null}
                      onClick={() => void onPlayItemAudio?.(item)?.catch(() => undefined)}
                    >
                      <ExamIcon name="headphones" size={18} />{' '}
                      {isThisItemPlaying ? 'Đang phát…' : 'Nghe câu hỏi âm thanh'}
                    </button>
                    {itemAudioError ? (
                      <div className="v41-item-audio-error-box" role="alert">
                        <p className="v41-item-audio-error">{itemAudioError}</p>
                        {isPromptHidden && onRevealItemFallback ? (
                          <button
                            type="button"
                            className="btn btn-ghost v41-item-fallback-btn"
                            onClick={() => onRevealItemFallback(item.id)}
                          >
                            Hiện văn bản dự phòng do lỗi phát âm thanh
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {isSubmitted ? (
                  <details className="v41-item-saved-answer">
                    <summary>Xem câu trả lời đã lưu</summary>
                    <p aria-label={`Câu trả lời đã lưu cho câu ${item.orderIndex}`}>
                      {submittedAnswer || 'Câu trả lời bằng giọng nói đã được lưu.'}
                    </p>
                  </details>
                ) : !isActive ? (
                  <button
                    type="button"
                    className="v41-item-select"
                    disabled={interactionBusy}
                    onClick={() => onSelectItem?.(item.id)}
                  >
                    Trả lời câu này
                  </button>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
