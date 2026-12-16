import { useLayoutEffect, useRef, useState } from 'react'
import type { KioskQuestionItem } from '../types/official-exam.types'
import { TtsFormattedText } from './TtsFormattedText'
import type { QuestionGroup } from '../utils/question-presentation'
import { ExamIcon } from './ExamIcon'

interface ItemSelectorProps {
  items: KioskQuestionItem[]
  active: KioskQuestionItem
  saved: ReadonlySet<string>
  disabled: boolean
  groups?: QuestionGroup[]
  audioOnly: boolean
  onSelect?: (id: string) => void
}

export function ItemSelector({ items, active, saved, disabled, groups, audioOnly, onSelect }: ItemSelectorProps) {
  const [expanded, setExpanded] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const container = list.current
    const current = container?.querySelector('.current')
    if (!container || !current || !container.getBoundingClientRect) return
    const box = container.getBoundingClientRect()
    const item = current.getBoundingClientRect()
    if (item.top < box.top || item.bottom > box.bottom) {
      const label = current.querySelector('.item-group-name')
      container.scrollTop += (label ?? current).getBoundingClientRect().top - box.top
    }
  }, [active.id, expanded])
  const ordered = [...items].sort((a, b) => a.orderIndex - b.orderIndex)
  const labels = groups?.flatMap(group => Array<string>(group.count).fill(group.label))
  return <div className="item-selector">
    <nav aria-label="Câu hỏi trong bài">
      {ordered.map(item => (
        <button key={item.id} type="button" disabled={disabled || saved.has(item.id)}
          aria-label={`Câu ${item.orderIndex}${saved.has(item.id) ? ', đã lưu' : ''}`}
          aria-current={active.id === item.id ? 'step' : undefined}
          onClick={() => onSelect?.(item.id)}>
          {item.orderIndex}{saved.has(item.id) && <ExamIcon name="check" size={14} />}
        </button>
      ))}
      {!audioOnly && items.length > 1 && <button className="all-items" type="button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? 'Thu gọn' : 'Tất cả câu hỏi'}</button>}
    </nav>
    {!audioOnly && <div ref={list} className="item-texts" key={expanded ? 'all' : active.id}>
      {ordered.map((item, index) => {
        const current = item.id === active.id
        if (!expanded && !current) return null
        const group = labels?.[index]
        const showGroup = group && (!expanded || index === 0 || labels?.[index - 1] !== group)
        return <div key={item.id} className={current ? 'current' : ''}>
          {showGroup && <h3 className="item-group-name">{group}</h3>}
          <div className="item-question">
            <strong>Câu {item.orderIndex}{saved.has(item.id) && ' · Đã lưu'}</strong>
            <p><TtsFormattedText text={item.promptText} /></p>
          </div>
        </div>
      })}
    </div>}
  </div>
}
