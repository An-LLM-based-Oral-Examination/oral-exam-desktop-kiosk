export type ClozeSegment =
  | { kind: 'text'; value: string }
  | { kind: 'blank'; index: string | null; value: string }

const CLOZE_BLANK_PATTERN =
  /\(\d+\)\s*(?:[A-Za-zÀ-ỹ0-9'-]+\s*)?_(?:\s*_)*(?:[A-Za-zÀ-ỹ0-9'-]+(?:_(?:\s*_)*[A-Za-zÀ-ỹ0-9'-]*)*)?|_(?:\s*_)+/g

export function parseClozeSegments(text: string | null | undefined): ClozeSegment[] {
  const source = text ?? ''
  if (!source) return []

  const segments: ClozeSegment[] = []
  let lastIndex = 0

  for (const match of source.matchAll(CLOZE_BLANK_PATTERN)) {
    const rawMatch = match[0]
    const matchIndex = match.index ?? 0
    if (matchIndex > lastIndex) {
      segments.push({ kind: 'text', value: source.slice(lastIndex, matchIndex) })
    }

    const trimmed = rawMatch.trim()
    const trailingSpaces = rawMatch.slice(rawMatch.trimEnd().length)
    const leadingSpaces = rawMatch.slice(0, rawMatch.length - rawMatch.trimStart().length)

    if (leadingSpaces) {
      segments.push({ kind: 'text', value: leadingSpaces })
    }

    const indexMatch = trimmed.match(/^\((\d+)\)/)
    segments.push({
      kind: 'blank',
      index: indexMatch ? indexMatch[1] : null,
      value: trimmed,
    })

    if (trailingSpaces) {
      segments.push({ kind: 'text', value: trailingSpaces })
    }

    lastIndex = matchIndex + rawMatch.length
  }

  if (lastIndex < source.length) {
    segments.push({ kind: 'text', value: source.slice(lastIndex) })
  }

  return segments
}
