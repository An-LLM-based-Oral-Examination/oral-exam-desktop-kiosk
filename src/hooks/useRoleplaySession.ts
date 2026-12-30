import { useEffect, useState } from 'react'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { isTimedRoleplay, presentationKind } from '../utils/question-policy'
import { WAIT_FOR_REPLY_MS } from '../utils/roleplay-turn'

export type ConversationPhase = 'answering' | 'sending' | 'thinking' | 'complete' | 'unavailable' | 'review' | 'ready' | 'playing' | 'listening'
type FailedReply = { submissionId: string; retryAttempts?: number }
type Turn = { phase: ConversationPhase; index: number; since?: number; timed: boolean; failedReply?: FailedReply }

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
  const [now, setNow] = useState(Date.now)
  const active = (t: Turn) => t.timed ? t.phase !== 'complete' :
    t.phase === 'answering' || t.phase === 'sending' || t.phase === 'thinking'
  const currentOpen = !!id && (turn ? active(turn) : !!followUp)
  const isOpen = (key: string) => (key === id ? currentOpen : !!turns[key] && active(turns[key]))
  const interrupted = (t?: Turn) => !!t?.timed && (t.phase === 'review' || t.phase === 'unavailable' ||
    (t.since !== undefined && now >= t.since + WAIT_FOR_REPLY_MS))
  const pending = currentOpen || Object.values(turns).some(active)
  const longWait = turn?.since !== undefined && now >= turn.since + 30_000
  useEffect(() => {
    if (turn?.since === undefined) return
    const since = turn.since
    const timers = [WAIT_FOR_REPLY_MS, 30_000].map(delay =>
      window.setTimeout(() => setNow(Date.now()), Math.max(0, since + delay - Date.now())))
    return () => timers.forEach(timer => window.clearTimeout(timer))
  }, [turn?.since, id])
  useEffect(() => {
    setAway(false)
    if (!pending || online) return
    const timer = window.setTimeout(() => setAway(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [scope, online, pending])

  function mark(questionId: string, index: number, phase: ConversationPhase, source = ticket, sealedAt = Date.now(), failedReply?: FailedReply) {
    if (signal.aborted) return
    const target = source?.questions.find(q => q.questionId === questionId && presentationKind(q) === 'AI_ROLEPLAY')
    if (!target) return
    const timed = isTimedRoleplay(target)
    const targetScope = scopeFor(source)
    setState((old) => {
      const previous = old.scope === targetScope ? old.turns : {}
      const prev = previous[questionId]
      if (prev?.index > index || (timed && prev?.phase === 'complete')) return old
      const since = timed && (phase === 'sending' || phase === 'thinking' || phase === 'ready')
        ? prev?.since ?? sealedAt : phase === 'unavailable' ? prev?.since : undefined
      if (prev?.phase === phase && prev.index === index && prev.since === since &&
          prev.failedReply?.submissionId === failedReply?.submissionId &&
          prev.failedReply?.retryAttempts === failedReply?.retryAttempts) return old
      return { scope: targetScope, turns: { ...previous, [questionId]: { phase, index, timed, since, failedReply } } }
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
    locked: Object.values(turns).some(t => t.timed && active(t)) ||
      (currentOpen && (isTimedRoleplay(question) || online || !away)),
    longWait,
    interrupted: Object.values(turns).some(interrupted),
    ready: (key: string) => turns[key]?.phase === 'ready',
    status: (key: string) => {
      const value = turns[key]
      if (!value) return 'idle'
      if (value.phase === 'complete') return 'finished'
      if (value.phase === 'ready' && key !== id) return 'ready'
      if (interrupted(value)) return 'interrupted'
      return key === id ? 'locked' : 'open'
    },
    sealedAt: turn?.since,
    pending,
    waiting: turn?.phase === 'thinking' || turn?.phase === 'sending',
    phase: turn?.phase,
    failedReply: turn?.failedReply && turn.timed && turn.phase === 'review'
      ? { ...turn.failedReply, index: turn.index } : undefined,
    number: Math.max(0, followUp ?? 0, turn?.index ?? 0, ...sent) + 1,
  }
}
