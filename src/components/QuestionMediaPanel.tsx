import { TtsFormattedText } from './TtsFormattedText'

interface QuestionMediaPanelProps {
  imageKey: string
  imageUrl: string
  imageDescription?: string | null
  title: string
  failed: boolean
  onError: () => void
}

export function QuestionMediaPanel({
  imageKey,
  imageUrl,
  imageDescription,
  title,
  failed,
  onError,
}: QuestionMediaPanelProps) {
  return (
    <figure className="practice-question-figure">
      {!failed ? (
        <img
          key={imageKey}
          src={imageUrl}
          alt={imageDescription ?? `Hình minh họa cho ${title}`}
          loading="eager"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={onError}
        />
      ) : (
        <p className="field-hint" role="status">Không thể tải hình minh họa.</p>
      )}
      {imageDescription ? (
        <figcaption><TtsFormattedText text={imageDescription} /></figcaption>
      ) : null}
    </figure>
  )
}
