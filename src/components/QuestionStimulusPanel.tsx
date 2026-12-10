import type { KioskQuestionItem } from '../types/official-exam.types'
import { TtsFormattedText } from './TtsFormattedText'

interface QuestionStimulusPanelProps {
  audioObjectKey?: string | null
  items?: KioskQuestionItem[]
  activeItemId?: string | null
  submittedItemIds: ReadonlySet<string>
  submittedItemAnswers: Readonly<Record<string, string>>
  playingMedia: boolean
  interactionBusy: boolean
  onPlayMedia?: (objectKey: string) => Promise<void>
  onSelectItem?: (itemId: string) => void
}

export function QuestionStimulusPanel({ audioObjectKey, items = [], activeItemId, submittedItemIds,
  submittedItemAnswers, playingMedia, interactionBusy, onPlayMedia, onSelectItem }: QuestionStimulusPanelProps) {
  const sortedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  const hasAudio = Boolean(audioObjectKey && onPlayMedia)
  if (!hasAudio && sortedItems.length === 0) return null

  return (
    <div className="v41-stimulus-panel">
      {hasAudio ? (
        <button className="btn btn-secondary" type="button" disabled={playingMedia || interactionBusy}
          onClick={() => void onPlayMedia?.(audioObjectKey as string)}>
          <span aria-hidden="true">🔊</span> {playingMedia ? 'Đang phát…' : 'Nghe âm thanh'}
        </button>
      ) : null}
      {sortedItems.length > 0 ? (
        <div className="v41-item-list" aria-label="Các câu hỏi con">
          {sortedItems.map((item) => {
            const isSubmitted = submittedItemIds.has(item.id)
            const isActive = item.id === activeItemId && !isSubmitted
            const submittedAnswer = submittedItemAnswers[item.id]?.trim()
            return (
              <article key={item.id}
                className={`v41-item-card ${isActive ? 'is-active' : ''} ${isSubmitted ? 'is-submitted' : ''}`}
                aria-current={isActive ? 'step' : undefined}>
                <div className="v41-item-card-header">
                  <strong>Câu {item.orderIndex}</strong>
                  <span>{isSubmitted ? 'Đã lưu' : isActive ? 'Đang làm' : 'Chưa trả lời'}</span>
                </div>
                <p><TtsFormattedText text={item.promptText} /></p>
                {isSubmitted ? (
                  <details className="v41-item-saved-answer">
                    <summary>Xem câu trả lời đã lưu</summary>
                    <p aria-label={`Câu trả lời đã lưu cho câu ${item.orderIndex}`}>
                      {submittedAnswer || 'Câu trả lời bằng giọng nói đã được lưu.'}
                    </p>
                  </details>
                ) : !isActive ? (
                  <button type="button" className="v41-item-select" disabled={interactionBusy}
                    onClick={() => onSelectItem?.(item.id)}>Trả lời câu này</button>
                ) : <span className="v41-item-active-label">Trả lời ở khung bên dưới</span>}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
