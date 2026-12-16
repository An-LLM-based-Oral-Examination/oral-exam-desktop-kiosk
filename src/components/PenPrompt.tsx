import { TtsFormattedText } from './TtsFormattedText'

export function PenPrompt({ kind, content, dialogue }: { kind?: string | null; content: string; dialogue?: boolean }) {
  if (kind === 'AUDIO_QA' || kind === 'AUDIO_PROMPT_ORAL') return null
  if (dialogue && kind === 'READING_MULTI_ORAL') {
    return <div className="reading-dialogue">
      {content.split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
        const turn = /^([^:]{1,60}):\s*(.+)$/.exec(line)
        return <p key={index}>
          {turn && <strong>{turn[1].trim()}</strong>}
          <TtsFormattedText text={turn?.[2] ?? line} />
        </p>
      })}
    </div>
  }
  return <>
    {kind === 'READ_ALOUD_CLOZE' ? (
      <p className="pen-cloze">{content.split(/((?:\(\d+\)\s*)?[a-zA-Z]*[ \t]*_(?:[ \t]*_)+)/g).map((part, index) => {
        if (index % 2 === 0) return part
        const number = part.match(/^\((\d+)\)/)?.[1] ?? (index + 1) / 2
        const word = part.replace(/^\(\d+\)/, '').replace(/\s/g, '')
        return <mark key={index}><sup>{number}</sup> {word}</mark>
      })}</p>
    ) : (
      <p className="practice-question-prompt">
        <TtsFormattedText text={content} />
      </p>
    )}
  </>
}
