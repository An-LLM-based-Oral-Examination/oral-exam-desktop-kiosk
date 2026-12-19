type Snapshot = { text: string; start: number; end: number }
type Entry = { before: Snapshot; after: Snapshot }
type Timeline = { undo: Entry[]; redo: Entry[]; group?: string; time?: number }

// One manager per ticket/part, owned by ExamScreen. Never persist edits or override recovered drafts.
export class WritingHistoryManager {
  private readonly timelines = new Map<string, Timeline>()

  status(key: string, text: string) {
    const line = this.timelines.get(key)
    return {
      undo: line?.undo.at(-1)?.after.text === text,
      redo: line?.redo.at(-1)?.before.text === text,
    }
  }

  resume(key: string, text: string) {
    const line = this.timelines.get(key)
    if (!line) return
    if ((line.undo.at(-1)?.after.text ?? line.redo.at(-1)?.before.text) !== text) {
      this.timelines.delete(key)
    } else {
      line.group = undefined
    }
  }

  record(key: string, before: Snapshot, after: Snapshot, input: string, now = Date.now()) {
    if (before.text === after.text) return
    let line = this.timelines.get(key)
    if (!line || (line.undo.at(-1)?.after.text ?? line.redo.at(-1)?.before.text) !== before.text) {
      line = { undo: [], redo: [] }
      this.timelines.set(key, line)
    }
    const last = line.undo.at(-1)
    const composing = input === 'insertCompositionText'
    const continuous = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(input)
      && before.start === before.end && last?.after.end === before.start
      && now - (line.time ?? 0) < 750
    if (last && line.group === input && (composing || continuous)) {
      last.after = after
    } else {
      line.undo.push({ before, after })
      if (line.undo.length > 10) line.undo.shift()
    }
    line.group = input
    line.time = now
    line.redo.length = 0
  }

  move(key: string, text: string, command: 'undo' | 'redo') {
    const line = this.timelines.get(key)
    if (!line || !this.status(key, text)[command]) return
    const entry = line[command].pop()!
    line.group = undefined
    line[command === 'undo' ? 'redo' : 'undo'].push(entry)
    return command === 'undo' ? entry.before : entry.after
  }
}
