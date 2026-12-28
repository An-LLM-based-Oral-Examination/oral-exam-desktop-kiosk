import { accessTicketCache, loadTicketTurnDrafts } from './offline-draft'
import type { ApiClient } from './api'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { isTimedRoleplay } from '../utils/question-policy'

// Store decisions in the encrypted ticket cache, under its existing retention policy.
// Never insert a playback marker or an empty audio answer into the submission queue.
export const roleplayDecision = (ticket: string, question: string, decision?: 'sealed' | 'received') =>
  accessTicketCache(ticket, 'roleplay-v1', 'finish:' + question, decision)

export const playbackDecision = (ticket: string, submission: string, state?: 'completed' | 'received' | 'text-only') =>
  accessTicketCache(ticket, 'roleplay-v1', 'playback:' + submission, state)

export async function flushRoleplayDecisions(api: Pick<ApiClient, 'finishRoleplay'>, ticket: StudentWorkstationTicket) {
  for (const question of ticket.questions.filter(isTimedRoleplay)) {
    const id = question.questionId
    if (await roleplayDecision(ticket.id, id) !== 'sealed') continue
    const drafts = await loadTicketTurnDrafts(ticket.id)
    if (drafts.some(d => d.metadata.questionId === id)) continue
    await api.finishRoleplay(ticket.id, id)
    await roleplayDecision(ticket.id, id, 'received')
  }
}
