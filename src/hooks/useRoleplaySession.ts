import { useEffect, useState } from 'react'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { presentationKind } from '../utils/question-policy'

export type ConversationPhase = 'answering' | 'sending' | 'thinking' | 'complete' | 'unavailable' | 'review'
type Turn = { phase: ConversationPhase; index: number }

// Keep unfinished tasks separate. A delayed reply for A must never change B.
export function useRoleplaySession(
  ticket: StudentWorkstationTicket | null | undefined,
  questionIndex: number,
  online: boolean,
  followUp?: number,
) {
  const scopeFor = (source: typeof ticket) =>
    JSON.stringify([source?.id, source?.activeSectionId, source?.activeSlotId])
  const scope = scopeFor(ticket)
  const [state, setState] = useState<{ scope: string; turns: Record<string, Turn> }>({ scope, turns: {} })
  const [away, setAway] = useState(false)
  // A resumed ticket can have the same ticket, section and slot as before HOLD.
  const [requests, setRequests] = useState(() => new AbortController())
  const signal = requests.signal
  function interrupt() {
    requests.abort()
    setRequests(new AbortController())
    setState({ scope, turns: {} })
    setAway(false)
  }
  const turns = state.scope === scope ? state.turns : {}
  const question = ticket?.questions[questionIndex]
  const id = question && presentationKind(question) === 'AI_ROLEPLAY' ? question.questionId : undefined
  const turn = id ? turns[id] : undefined
  const active = (t: Turn) => t.phase === 'answering' || t.phase === 'sending' || t.phase === 'thinking'
  const currentOpen = !!id && (turn ? active(turn) : !!followUp)
  const isOpen = (key: string) => (key === id ? currentOpen : !!turns[key] && active(turns[key]))
  const pending = currentOpen || Object.values(turns).some(active)
  useEffect(() => {
    setAway(false)
    if (!pending || online) return
    const timer = window.setTimeout(() => setAway(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [scope, online, pending])

  function mark(questionId: string, index: number, phase: ConversationPhase, source = ticket) {
    if (signal.aborted) return
    if (!source?.questions.some((q) => q.questionId === questionId && presentationKind(q) === 'AI_ROLEPLAY'))
      return
    const targetScope = scopeFor(source)
    setState((old) => {
      const previous = old.scope === targetScope ? old.turns : {}
      if (previous[questionId]?.index > index) return old
      return { scope: targetScope, turns: { ...previous, [questionId]: { phase, index } } }
    })
  }
  const sent = id
    ? (ticket?.followUps?.filter((f) => f.questionId === id).map((f) => f.followUpIndex) ?? [])
    : []
  return {
    signal,
    interrupt,
    mark,
    isOpen,
    needsAttention: (key: string) => turns[key]?.phase === 'review' || turns[key]?.phase === 'unavailable',
    locked: currentOpen && (online || !away),
    pending,
    waiting: turn?.phase === 'thinking' || turn?.phase === 'sending',
    phase: turn?.phase,
    number: Math.max(0, followUp ?? 0, turn?.index ?? 0, ...sent) + 1,
  }
}
