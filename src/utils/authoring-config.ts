export interface WritingWordLimits {
  minWords: number | null
  maxWords: number | null
}

export type WritingWordStatus = 'none' | 'under' | 'met' | 'over'

export interface WritingWordEvaluation {
  status: WritingWordStatus
  targetLabel: string | null
  statusLabel: string | null
}

export interface RoleplayCueCardConfig {
  studentRole: string | null
  aiRole: string | null
  scenario: string | null
  talkingPoints: string[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseConfigObject(raw: unknown): Record<string, unknown> | null {
  if (raw == null) return null
  if (isPlainRecord(raw)) return raw
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isPlainRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value)
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.floor(parsed)
    }
  }
  return null
}

function readOptionalText(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function readStringList(record: Record<string, unknown>, ...keys: string[]): string[] {
  for (const key of keys) {
    const value = record[key]
    if (Array.isArray(value)) {
      const items = value
        .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
        .map((entry) => entry.trim())
      if (items.length > 0) return items
    }
  }
  return []
}

export function parseWritingWordLimits(authoringConfigJson: unknown): WritingWordLimits {
  const config = parseConfigObject(authoringConfigJson)
  if (!config) return { minWords: null, maxWords: null }

  const minWords = parsePositiveInteger(config.minWords ?? config.min_words)
  const rawMaxWords = parsePositiveInteger(config.maxWords ?? config.max_words)
  const maxWords =
    rawMaxWords !== null && (minWords === null || rawMaxWords >= minWords)
      ? rawMaxWords
      : null

  return { minWords, maxWords }
}

export function evaluateWritingWordCount(
  wordCount: number,
  limits: WritingWordLimits,
): WritingWordEvaluation {
  const safeCount = Math.max(0, Math.floor(Number.isFinite(wordCount) ? wordCount : 0))
  const { minWords, maxWords } = limits

  if (minWords === null && maxWords === null) {
    return { status: 'none', targetLabel: null, statusLabel: null }
  }

  const targetLabel =
    minWords !== null && maxWords !== null
      ? `Mục tiêu: ${minWords}–${maxWords} từ`
      : minWords !== null
        ? `Mục tiêu: tối thiểu ${minWords} từ`
        : `Mục tiêu: tối đa ${maxWords} từ`

  if (minWords !== null && safeCount < minWords) {
    return {
      status: 'under',
      targetLabel,
      statusLabel: `Chưa đủ từ tối thiểu (thiếu ${minWords - safeCount} từ)`,
    }
  }

  if (maxWords !== null && safeCount > maxWords) {
    return {
      status: 'over',
      targetLabel,
      statusLabel: `Vượt mức khuyến nghị (${safeCount - maxWords} từ)`,
    }
  }

  return {
    status: 'met',
    targetLabel,
    statusLabel: 'Đạt yêu cầu',
  }
}

export function parseRoleplayCueCardConfig(authoringConfigJson: unknown): RoleplayCueCardConfig {
  const config = parseConfigObject(authoringConfigJson)
  if (!config) {
    return { studentRole: null, aiRole: null, scenario: null, talkingPoints: [] }
  }

  const presentation = isPlainRecord(config.presentation) ? config.presentation : null
  const nestedCueCard = isPlainRecord(config.cueCard) ? config.cueCard : config
  const presentationPoints = presentation ? readStringList(presentation, 'cues', 'talkingPoints') : []
  return {
    studentRole:
      (presentation ? readOptionalText(presentation, 'studentRole') : null) ??
      readOptionalText(
        nestedCueCard,
        'studentRole',
        'candidateRole',
        'yourRole',
        'student_role',
      ),
    aiRole:
      (presentation ? readOptionalText(presentation, 'examinerRole', 'aiRole') : null) ??
      readOptionalText(
        nestedCueCard,
        'aiRole',
        'examinerRole',
        'partnerRole',
        'ai_role',
      ),
    scenario: readOptionalText(nestedCueCard, 'scenario', 'situation', 'context'),
    talkingPoints:
      presentationPoints.length > 0
        ? presentationPoints
        : readStringList(
            nestedCueCard,
            'talkingPoints',
            'objectives',
            'bulletPoints',
            'cues',
            'tasks',
          ),
  }
}
