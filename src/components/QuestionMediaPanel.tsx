import { useExamText } from '../i18n/exam'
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
  const t = useExamText()
  return (
    <figure className="practice-question-figure">
      {!failed ? (
        <img
          key={imageKey}
          src={imageUrl}
          alt={imageDescription ?? t(`Hình minh họa cho ${title}`, `Illustration for ${title}`)}
          loading="eager"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={onError}
        />
      ) : (
        <p className="field-hint" role="status">{t('Không thể tải hình minh họa.', 'Unable to load the image.')}</p>
      )}
      {imageDescription ? (
        <figcaption><TtsFormattedText text={imageDescription} /></figcaption>
      ) : null}
    </figure>
  )
}
