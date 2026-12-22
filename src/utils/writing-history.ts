type Snapshot = { text: string; start: number; end: number }
type Entry = { before: Snapshot; after: Snapshot }
type Timeline = { undo: Entry[]; redo: Entry[]; group?: string; time?: number }

// One manager per ticket/part, owned by ExamScreen. Never persist edits or override recovered drafts.
export class WritingHistoryManager {
  private readonly timelines = new Map<string, Timeline>()

  // Only restore editor whitespace when the saved content still matches this timeline.
  editorText(key: string, saved: string) {
    const line = this.timelines.get(key)
    const text = line?.undo.at(-1)?.after.text ?? line?.redo.at(-1)?.before.text
    return text !== undefined && text.trimEnd() === saved ? text : saved
  }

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

export function writingSaveState(text: string, acknowledged: string | null, syncing = false) {
  if (syncing) return 'syncing'
  return acknowledged !== null && text.trimEnd() === acknowledged ? 'synced' : 'local'
}

// Tracks only time spent viewing each open essay. It never controls the exam deadline.
export class WritingTimeTracker {
  private readonly totals = new Map<string, number>()
  private active?: string
  private since = 0

  select(key?: string, now = performance.now()) {
    if (this.active === key) return
    if (this.active) this.totals.set(this.active, this.milliseconds(this.active, now))
    this.active = key
    this.since = now
  }

  restore(key: string, seconds: number) {
    if (Number.isFinite(seconds) && seconds > 0 && !this.totals.has(key)) {
      this.totals.set(key, seconds * 1000)
    }
  }

  private milliseconds(key: string, now: number) {
    return (this.totals.get(key) ?? 0) + (key === this.active ? Math.max(0, now - this.since) : 0)
  }

  seconds(key: string, now = performance.now()) {
    return Math.min(14_400, Math.max(1, Math.round(this.milliseconds(key, now) / 1000)))
  }
}
