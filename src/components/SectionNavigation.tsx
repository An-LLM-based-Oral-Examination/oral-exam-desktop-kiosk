import { useExamText } from '../i18n/exam'
import { useLayoutEffect, useRef } from 'react'
import type { WorkstationExamQuestion } from '../types/official-exam.types'
import { ExamIcon } from './ExamIcon'
import { isTimedRoleplay } from '../utils/question-policy'

export function DialogueBadge({ status }: { status?: string }) {
  const t = useExamText()
  if (!status) return null
  const label = status === 'finished' ? t('Đã kết thúc', 'Completed')
    : status === 'ready' ? t('Có phản hồi', 'Reply ready')
    : status === 'interrupted' ? t('Gián đoạn', 'Interrupted')
    : status === 'locked' ? t('Đang hội thoại', 'In conversation')
    : status === 'open' ? t('Đang làm', 'In progress') : t('Chưa bắt đầu', 'Not started')
  return <small className="dialogue-badge" data-state={status}>
    <span aria-hidden>{status === 'ready' ? '●' : status === 'interrupted' ? '⚠' : status === 'finished' ? '✓' : '○'}</span> {label}
  </small>
}

export type SectionTarget = { questionId: string; itemId?: string }

export function sectionEntries(
  questions: WorkstationExamQuestion[],
  completed: string[],
  submitted: ReadonlySet<string>,
  slotIds: string[] = [],
  pending?: (id: string, item?: string) => boolean,
  syncing?: (id: string, item?: string) => boolean,
  needsAttention?: (id: string) => boolean,
  dialogueStatus?: (id: string) => string,
) {
  const order = new Map(slotIds.map((id, i) => [id, i + 1]))
  const sorted = [...questions].sort((a, b) => a.orderIndex - b.orderIndex).flatMap(question => {
    const { questionId, structureSlotId, items } = question
    const key = structureSlotId ?? questionId
    const slot = order.get(key) ?? question.slotOrderInSection ?? order.size + 1
    order.set(key, slot)
    const ids = items?.length ? [...items].sort((a, b) => a.orderIndex - b.orderIndex).map(item => item.id) : [undefined]
    return ids.map(itemId => ({
      ...(isTimedRoleplay(question) ? { dialogue: question.roleplayFinished ? 'finished' : dialogueStatus?.(questionId) ?? 'idle' } : {}),
      ...(needsAttention?.(questionId) ? { attention: true } : {}),
      ...(syncing?.(questionId, itemId) ? { syncing: true } : {}),
      ...(pending?.(questionId, itemId) ? { pending: true } : {}),
      slot, questionId, itemId, saved: itemId ? submitted.has(itemId) : completed.includes(questionId),
    }))
  }).sort((a, b) => a.slot - b.slot)
  let number = 0
  return sorted.map((entry, index) => {
    if (sorted[index - 1]?.slot !== entry.slot) number = 0
    return { ...entry, number: ++number }
  })
}

type Entries = ReturnType<typeof sectionEntries>

function byTask(entries: Entries) {
  const groups = new Map<number, Entries>()
  for (const entry of entries) {
    const group = groups.get(entry.slot)
    if (group) group.push(entry)
    else groups.set(entry.slot, [entry])
  }
  return [...groups.entries()]
}

function matches(entry: SectionTarget, target?: SectionTarget) {
  return entry.questionId === target?.questionId && entry.itemId === target.itemId
}

export function SectionNavigation({ entries, active, disabled, onSelect, showItemTabs = true }: {
  showItemTabs?: boolean
  entries: Entries
  active: SectionTarget
  disabled: boolean
  onSelect: (target: SectionTarget) => void
}) {
  const t = useExamText()
  const lastViewed = useRef(new Map<number, SectionTarget>())
  const nav = useRef<HTMLElement>(null)
  const tasks = byTask(entries)
  const current = entries.find(entry => matches(entry, active))
  const selected = tasks.find(([slot]) => slot === current?.slot)?.[1] ?? []
  const slot = current?.slot
  useLayoutEffect(() => {
    if (slot === undefined) return
    lastViewed.current.set(slot, { questionId: active.questionId, itemId: active.itemId })
    nav.current?.querySelectorAll?.('[aria-current]').forEach(button =>
      button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }))
  }, [slot, active.questionId, active.itemId])
  if (entries.length < 2 || (!showItemTabs && tasks.length < 2)) return null

  return <nav ref={nav} className="section-tabs" aria-label={t('Câu hỏi trong phần', 'Questions in this part')}>
    {tasks.length > 1 && <div className="task-tabs">
      {tasks.map(([id, group]) => {
        const count = group.filter(entry => entry.saved).length
        const attention = group.some(entry => entry.attention)
        const complete = count === group.length && !attention
        return <button key={id} type="button" className="task-tab" data-complete={complete}
          aria-label={t(`Bài ${id}, ${count}/${group.length} câu đã lưu`, `Task ${id}, ${count}/${group.length} saved`)}
          aria-current={slot === id ? 'page' : undefined} disabled={disabled}
          onClick={() => {
            if (slot === id) return
            const remembered = lastViewed.current.get(id)
            const target = group.find(entry => matches(entry, remembered)) ??
              group.find(entry => !entry.saved) ?? group[0]
            onSelect({ questionId: target.questionId, itemId: target.itemId })
          }}>
          {t('Bài', 'Task')} {id}
          <DialogueBadge status={group[0].dialogue} />
          {!group[0].dialogue && attention && <span title={t('Cần kiểm tra hội thoại', 'Conversation needs review')}> ⚠</span>}
          {!group[0].dialogue && complete && <ExamIcon name="check" size={15} />}
        </button>
      })}
    </div>}
    {showItemTabs && selected.length > 1 && <div className="task-questions" key={slot}>
      {selected.map(entry => <button key={entry.itemId ?? entry.questionId} type="button"
        aria-label={`${t('Câu', 'Question')} ${entry.number}${entry.saved ? t(', đã lưu', ', saved') : ''}`}
        aria-current={current === entry ? 'step' : undefined} disabled={disabled}
        onClick={() => current !== entry && onSelect({ questionId: entry.questionId, itemId: entry.itemId })}>
        {t('Câu', 'Question')} {entry.number}
        {entry.pending && <span className="pending-dot" title={t('Chờ xác nhận', 'Pending confirmation')}>●</span>}
        {entry.attention ? ' ⚠' : entry.saved && <ExamIcon name="check" size={15} />}
      </button>)}
    </div>}
  </nav>
}

export function SectionReview({ entries }: { entries: Entries }) {
  const t = useExamText()
  const syncing = byTask(entries.filter(entry => !entry.saved && entry.syncing))
  const pending = byTask(entries.filter(entry => !entry.saved && !entry.syncing && entry.pending))
  const unanswered = byTask(entries.filter(entry => !entry.saved && !entry.syncing && !entry.pending))
  return <>
    {syncing.length > 0 && <div className="task-unanswered task-pending">
      <strong>{t('Đã lưu trên máy, chờ đồng bộ', 'Saved locally, awaiting sync')}</strong>
      {syncing.map(([slot, group]) => <div key={slot}>
        <span>{t('Bài', 'Task')} {slot}</span> {t('Câu', 'Question')} {group.map(entry => entry.number).join(', ')}
      </div>)}
    </div>}
    {pending.length > 0 && <div className="task-unanswered task-pending">
      <strong>{t('Câu chờ xác nhận', 'Pending confirmation')}</strong>
      {pending.map(([slot, group]) => <div key={slot}>
        <span>{t('Bài', 'Task')} {slot}</span> {t('Câu', 'Question')} {group.map(entry => entry.number).join(', ')}
      </div>)}
    </div>}
    {unanswered.length > 0 && <div className="task-unanswered">
      <strong>{t('Câu chưa trả lời', 'Unanswered questions')}</strong>
      {unanswered.map(([slot, group]) => <div key={slot}>
        <span>{t('Bài', 'Task')} {slot}</span> {t('Câu', 'Question')} {group.map(entry => entry.number).join(', ')}
      </div>)}
    </div>}
    <p>{t('Khi hoàn thành, bạn sẽ không thể quay lại.', 'Once you finish, you cannot go back.')}</p>
  </>
}
