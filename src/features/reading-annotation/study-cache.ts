import { accessStudyCache } from '../../services/offline-draft'
import type { Annotation } from './ranges'

export interface StudySnapshot {
  notes: Record<string, string>
  documents: [string, Annotation[]][]
}

// One active write and one latest snapshot per section. A remount waits for pending edits.
const pending = new Map<string, { next?: StudySnapshot; done: Promise<void> }>()

export function saveStudy(ticket: string, section: string | null, snapshot: StudySnapshot) {
  const id = JSON.stringify([ticket, section])
  const active = pending.get(id)
  if (active) {
    active.next = snapshot
    return active.done
  }
  const entry: { next?: StudySnapshot; done: Promise<void> } = { next: snapshot, done: Promise.resolve() }
  pending.set(id, entry)
  entry.done = (async () => {
    try {
      while (entry.next) {
        const data = JSON.stringify(entry.next)
        entry.next = undefined
        await accessStudyCache(ticket, section, data)
      }
    } finally { pending.delete(id) }
  })()
  return entry.done
}

export async function loadStudy(ticket: string, section: string | null): Promise<StudySnapshot | null> {
  await pending.get(JSON.stringify([ticket, section]))?.done
  const data = await accessStudyCache(ticket, section)
  return data ? JSON.parse(data) : null
}
