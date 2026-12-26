export interface QuestionGroup {
  label: string
  count: number
}

export interface QuestionPresentation {
  groups?: QuestionGroup[]
  textFormat?: 'dialogue'
  studentRole?: string
  examinerRole?: string
  cues?: string[]
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function parseGroups(value: unknown, itemCount: number) {
  if (!Array.isArray(value) || !value.length || value.length > itemCount) return undefined
  const groups: QuestionGroup[] = []
  let total = 0
  for (const group of value) {
    const label = text(group?.label)
    if (!label || !Number.isSafeInteger(group.count) || group.count < 1) return undefined
    groups.push({ label, count: group.count })
    total += group.count
  }
  return total === itemCount ? groups : undefined
}

/** Optional public metadata. Never derive the skill being assessed from a position or point value. */
export function questionPresentation(json: string | null | undefined, itemCount: number): QuestionPresentation {
  if (!json) return {}
  try {
    const data = JSON.parse(json)?.presentation
    if (data?.version !== 1) return {}
    return {
      groups: parseGroups(data.groups, itemCount),
      textFormat: data.textFormat === 'dialogue' ? 'dialogue' : undefined,
      studentRole: text(data.studentRole),
      examinerRole: text(data.examinerRole),
      cues: Array.isArray(data.cues) ? data.cues.map(text).filter(Boolean) : undefined,
    }
  } catch {
    return {}
  }
}
