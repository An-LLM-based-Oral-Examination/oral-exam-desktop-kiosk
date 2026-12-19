export const colors = { yellow: 'Vàng', mint: 'Xanh lá', blue: 'Xanh dương', pink: 'Hồng' }
export type Color = keyof typeof colors
export interface TextSpan { start: number; end: number }
export interface Annotation extends TextSpan { color: Color; note: string }

export function intersects(a: TextSpan, b: TextSpan) {
  return a.start < b.end && b.start < a.end
}

// Keep offsets in UTF-16 units, as used by DOM Range. No copied passages or live DOM references in state.
export function selectionSpan(root: HTMLElement, range: Range): TextSpan | undefined {
  if (!root.contains(range.commonAncestorContainer)) return
  const text = range.toString()
  if (!text.trim()) return
  const prefix = document.createRange()
  prefix.selectNodeContents(root)
  prefix.setEnd(range.startContainer, range.startOffset)
  const start = prefix.toString().length
  return { start: start + text.length - text.trimStart().length, end: start + text.trimEnd().length }
}

export function restoreRanges(root: HTMLElement, records: Annotation[]) {
  const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const result = new Map<Annotation, Range>()
  let current = nodes.nextNode()
  let offset = 0
  // Records are disjoint and ordered. A single pass also covers bold spans and dialogues.
  function locate(position: number, isStart: boolean) {
    while (current) {
      const limit = offset + (current as Text).length
      if (position < limit || (!isStart && position === limit)) {
        return { node: current, index: position - offset }
      }
      offset = limit
      current = nodes.nextNode()
    }
  }
  for (const record of records) {
    const start = locate(record.start, true)
    const end = locate(record.end, false)
    if (!start || !end) break
    const range = document.createRange()
    range.setStart(start.node, start.index)
    range.setEnd(end.node, end.index)
    result.set(record, range)
  }
  return result
}

export function edit(records: Annotation[], span: TextSpan, value: Annotation | null) {
  const rest = records.filter(item => item.start !== span.start || item.end !== span.end)
  if (!value) return rest
  if (rest.some(item => intersects(item, value))) return records
  return [...rest, value].sort((a, b) => a.start - b.start)
}
