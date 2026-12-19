import { useExamText } from '../i18n/exam'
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
  cardNavigation?: boolean
  sectionOffset?: number
  groups?: QuestionGroup[]
  audioOnly: boolean
  onSelect?: (id: string) => void
}

export function ItemSelector({ cardNavigation, items, active, saved, disabled, sectionOffset, groups, audioOnly, onSelect }: ItemSelectorProps) {
  const t = useExamText()
  const [expanded, setExpanded] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const container = list.current
    const current = container?.querySelector?.('.current')
    if (!container || !current || !container.getBoundingClientRect) return
    const reveal = () => {
      const box = container.getBoundingClientRect()
      const item = current.getBoundingClientRect()
      if (item.top < box.top || item.bottom > box.bottom) {
        const label = current.querySelector?.('.item-group-name')
        container.scrollTop += (label ?? current).getBoundingClientRect().top - box.top
      }
    }
    reveal()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(reveal)
    observer.observe(container)
    observer.observe(current)
    return () => observer.disconnect()
  }, [active.id, expanded])
  const ordered = [...items].sort((a, b) => a.orderIndex - b.orderIndex)
  const labels = groups?.flatMap(group => Array<string>(group.count).fill(group.label))
  const shared = sectionOffset !== undefined
  if (shared && audioOnly) return null
  return <div className="item-selector">
    {!shared && !cardNavigation && <nav aria-label={t('Câu hỏi trong bài', 'Questions in this task')}>
      {ordered.map(item => (
        <button key={item.id} type="button" disabled={disabled || saved.has(item.id)}
          aria-label={`${t('Câu', 'Question')} ${item.orderIndex}${saved.has(item.id) ? t(', đã lưu', ', saved') : ''}`}
          aria-current={active.id === item.id ? 'step' : undefined}
          onClick={() => active.id !== item.id && onSelect?.(item.id)}>
          {item.orderIndex}{saved.has(item.id) && <ExamIcon name="check" size={14} />}
        </button>
      ))}
    </nav>}
    {!audioOnly && items.length > 1 && <button className="all-items" type="button" aria-expanded={expanded}
      aria-label={expanded ? t('Thu gọn câu hỏi', 'Collapse questions') : t('Hiện tất cả câu hỏi', 'Show all questions')}
      onClick={() => setExpanded(!expanded)}><ExamIcon name="chevronDown" size={19} /></button>}
    {!audioOnly && <div ref={list} className="item-texts" data-expanded={expanded}>
      {ordered.map((item, index) => {
        const current = item.id === active.id
        if (!expanded && !current) return null
        const group = labels?.[index]
        const showGroup = group && (!expanded || index === 0 || labels?.[index - 1] !== group)
        return <div key={item.id} className={current ? 'current' : ''}>
          {showGroup && <h3 className="item-group-name">{group}</h3>}
          <div className="item-question" data-saved={saved.has(item.id)}>
            {onSelect && <button type="button" className="item-hit" disabled={disabled || (!shared && saved.has(item.id))}
              aria-label={t('Câu', 'Question') + ' ' + (shared ? sectionOffset + index + 1 : item.orderIndex)
                + (saved.has(item.id) ? t(', đã lưu', ', saved') : '')}
              aria-current={current ? 'step' : undefined}
              aria-pressed={current} onClick={() => !current && onSelect(item.id)} />}
            <strong>{t('Câu', 'Question')} {shared ? sectionOffset + index + 1 : item.orderIndex}{saved.has(item.id) && <span className="item-check" role="img" aria-label={t('Đã lưu', 'Saved')}><ExamIcon name="check" size={18} /></span>}</strong>
            <p><TtsFormattedText text={item.promptText} /></p>
          </div>
        </div>
      })}
    </div>}
  </div>
}
