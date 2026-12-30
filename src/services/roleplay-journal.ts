import { accessTicketCache, loadTicketTurnDrafts } from './offline-draft'
import { type ApiClient, isRoleplayReceiptsPending } from './api'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { isTimedRoleplay } from '../utils/question-policy'

// Store decisions in the encrypted ticket cache, under its existing retention policy.
// Never insert a playback marker or an empty audio answer into the submission queue.
export const roleplayDecision = (ticket: string, question: string, decision?: 'sealed' | 'received') =>
  accessTicketCache(ticket, 'roleplay-v1', 'finish:' + question, decision)

export const playbackDecision = (ticket: string, submission: string, state?: 'completed' | 'received' | 'text-only') =>
  accessTicketCache(ticket, 'roleplay-v1', 'playback:' + submission, state)

// Record the timeout only after the final capture has been saved. The same encrypted
// decision survives a restart. Never seal another task or reopen an acknowledged turn.
export async function sealExpiredRoleplays(ticket: StudentWorkstationTicket,
  scope: { sectionId: string } | { slotId: string }) {
  for (const question of ticket.questions) {
    if (!isTimedRoleplay(question) || question.roleplayFinished) continue
    if ('slotId' in scope ? question.structureSlotId !== scope.slotId : question.sectionId !== scope.sectionId) continue
    if (!await roleplayDecision(ticket.id, question.questionId)) {
      await roleplayDecision(ticket.id, question.questionId, 'sealed')
    }
  }
}

export async function flushRoleplayDecisions(api: Pick<ApiClient, 'finishRoleplay'>, ticket: StudentWorkstationTicket) {
  for (const question of ticket.questions.filter(isTimedRoleplay)) {
    const id = question.questionId
    if (await roleplayDecision(ticket.id, id) !== 'sealed') continue
    const drafts = await loadTicketTurnDrafts(ticket.id)
    if (drafts.some(d => d.metadata.questionId === id)) continue
    // roleplayFinished may be optimistic. Only an acknowledged finish closes the journal.
    try {
      await api.finishRoleplay(ticket.id, id)
    } catch (error) {
      // Keep the seal for reconciliation. Other tasks can still sync and the server
      // remains responsible for enforcing manual navigation and final submission.
      if (isRoleplayReceiptsPending(error)) continue
      throw error
    }
    await roleplayDecision(ticket.id, id, 'received')
  }
}
