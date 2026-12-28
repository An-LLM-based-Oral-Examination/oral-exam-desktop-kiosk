import type { WorkstationExamQuestion } from '../types/official-exam.types'

export interface RecordedOption {
  takeNumber: number
  audio?: Blob
  playbackUrl?: string | null
}

export interface RecordedTake {
  count: number
  audio?: Blob
  syncing?: boolean
  reviewing?: boolean
  takes?: RecordedOption[]
  selectedTakeNumber?: number
  isFinalized?: boolean
}

function isRoleplay(question: WorkstationExamQuestion) {
  return question.archetypeCode === 'AI_ROLEPLAY' || question.questionTypeCode === 'AI_ROLEPLAY'
}

// Sent dialogue turns are immutable. Selection for them happens locally before sending.
export function supportsTakeSelection(question: WorkstationExamQuestion | undefined, followUpIndex: number) {
  return Boolean(question?.sectionId && followUpIndex === 0 && (question.maxReRecordings ?? 0) > 0 && !isRoleplay(question))
}

// Existing tickets alone may finish choosing previously uploaded alternatives.
export function hasLegacySelection(question: WorkstationExamQuestion | undefined, itemId: string | null, followUpIndex: number) {
  if (!question || followUpIndex !== 0 || isRoleplay(question) || !question.maxReRecordings) return false
  const state = question.recordingStates?.find(entry => entry.questionItemId === itemId)
  return Boolean(state && !state.isFinalized && state.recordingCount > 0 && state.takes?.length)
}

export function recordingPolicy(
  question: WorkstationExamQuestion, itemId: string | null, followUpIndex: number,
  saved: boolean, local?: RecordedTake,
) {
  const roleplay = isRoleplay(question)
  const configured = Math.max(0, Math.floor(question.maxReRecordings ?? 0))
  const limit = roleplay && question.roleplayResponseMode ? 0 : configured
  const server = followUpIndex === 0
    ? question.recordingStates?.find(entry => entry.questionItemId === itemId)
    : undefined
  const count = Math.max(local?.count ?? 0, server?.recordingCount ?? 0, saved ? 1 : 0)
  const reviewing = Boolean(local?.reviewing && !saved && !server)
  const locked = (roleplay || followUpIndex > 0) && count > 0 && !reviewing
  const isFinalized = Boolean(server?.isFinalized || local?.isFinalized || locked)
  const legacySelection = !isFinalized && hasLegacySelection(question, itemId, followUpIndex)
  const useLocal = local?.count === count && !server?.isFinalized
  const selectedTakeNumber = (useLocal ? local.selectedTakeNumber : undefined)
    ?? server?.selectedTakeNumber ?? count
  const playbackAllowed = !(roleplay && question.roleplayResponseMode) && question.allowRecordingPlayback !== false

  // Merge the encrypted draft and the ticket by take number, never by list position.
  const options = new Map<number, RecordedOption>()
  for (const take of server?.takes ?? []) options.set(take.takeNumber, take)
  for (const take of local?.takes ?? []) {
    const remote = options.get(take.takeNumber)
    options.set(take.takeNumber, { ...take, playbackUrl: remote?.playbackUrl ?? take.playbackUrl })
  }
  const takes = [...options.values()]
    .filter(take => !isFinalized || take.takeNumber === selectedTakeNumber)
    .sort((a, b) => a.takeNumber - b.takeNumber)
    .map(take => ({
      takeNumber: take.takeNumber,
      playback: playbackAllowed ? take.audio ?? take.playbackUrl ?? null : null,
    }))
  const playback = takes.find(take => take.takeNumber === selectedTakeNumber)?.playback
    ?? (useLocal ? local.audio : undefined)
    ?? (server?.selectedTakeNumber === selectedTakeNumber || !server?.takes?.length ? server?.playbackUrl : null)
  return {
    count,
    serverCount: roleplay ? 0 : count,
    nextLocalCount: !isFinalized && !server && limit > 0 && count <= limit &&
      (roleplay || supportsTakeSelection(question, followUpIndex)) ? count + 1 : undefined,
    reviewBeforeSending: roleplay && limit > 0,
    reviewing,
    remaining: isFinalized ? 0 : Math.max(0, limit + 1 - count),
    playback: playbackAllowed ? playback ?? null : null,
    takes,
    selectedTakeNumber,
    isFinalized,
    legacySelection,
    canChoose: limit > 0 && (reviewing || legacySelection) && !isFinalized && takes.some(take => take.takeNumber === selectedTakeNumber),
  }
}
