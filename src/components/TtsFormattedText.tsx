interface TtsFormattedTextProps {
  text?: string | null
}

const TTS_PAUSE_PATTERN = /(\|\||<short\s+pause>)/gi
const EMPHASIS_PATTERN = /(\*\*[^*]+\*\*)/g

export function TtsFormattedText({ text }: TtsFormattedTextProps) {
  const visibleText = (text ?? '').replace(TTS_PAUSE_PATTERN, ' ')
  return (
    <>
      {visibleText.split(EMPHASIS_PATTERN).map((part, index) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <strong key={`${index}:${part}`}>{part.slice(2, -2)}</strong>
        ) : (
          part
        ),
      )}
    </>
  )
}
