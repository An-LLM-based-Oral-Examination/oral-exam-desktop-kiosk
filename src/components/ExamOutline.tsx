import { useExamText } from '../i18n/exam'
import { useEffect, useState } from 'react'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatDuration } from '../utils/formatters'
import { ExamIcon } from './ExamIcon'
import { isTimedRoleplay } from '../utils/question-policy'
import { DialogueBadge } from './SectionNavigation'

interface ExamOutlineProps {
  dialogueStatus?: (id: string) => string
  ticket: StudentWorkstationTicket
  question: StudentWorkstationTicket['questions'][number]
  questionIndex: number
  activeQuestionItemId: string | null
  sectionRemainingSeconds: number
}

function countDisplayedQuestions(question: StudentWorkstationTicket['questions'][number]): number {
  return question.items?.length || 1
}

function formatConfiguredDuration(t: ReturnType<typeof useExamText>, seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null
  if (seconds % 60 === 0) return t(`${seconds / 60} phút`, `${seconds / 60} min`)
  return t(`${Math.floor(seconds / 60)} phút ${seconds % 60} giây`, `${Math.floor(seconds / 60)} min ${seconds % 60} sec`)
}


export function ExamOutline({ ticket, question, questionIndex, activeQuestionItemId, sectionRemainingSeconds, dialogueStatus }: ExamOutlineProps) {
  const t = useExamText()
  const activeSectionState = ticket.sectionStates?.find((state) => state.sectionId === ticket.activeSectionId)
    ?? ticket.sectionStates?.find((state) => state.status === 'IN_PROGRESS')
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(activeSectionState?.sectionId ?? null)
  useEffect(() => {
    if (activeSectionState?.sectionId) setExpandedSectionId(activeSectionState.sectionId)
  }, [activeSectionState?.sectionId])

  return (
        <nav className="section-stepper" aria-label={t(`Cấu trúc đề thi gồm ${ticket.sections?.length ?? 0} phần`, `Exam structure, ${ticket.sections?.length ?? 0} parts`)}>
          {ticket.sections?.map((section) => {
            const state = ticket.sectionStates?.find((candidate) => candidate.sectionId === section.sectionId)
            const status = state?.status ?? 'NOT_STARTED'
            const sectionQuestions = ticket.questions.filter((candidate) => candidate.sectionId === section.sectionId)
            const configuredSlotIds = section.slotIds ?? []
            const inferredSlotIds = sectionQuestions.reduce<string[]>((slotIds, candidate) => {
              const slotId = candidate.structureSlotId
              if (slotId && !slotIds.includes(slotId)) slotIds.push(slotId)
              return slotIds
            }, [])
            const slotIds = configuredSlotIds.length > 0 ? configuredSlotIds : inferredSlotIds
            const tasks = slotIds.map((slotId, taskIndex) => {
              const questions = sectionQuestions.filter((candidate) => candidate.structureSlotId === slotId)
              const questionCount = questions.reduce((count, candidate) => count + countDisplayedQuestions(candidate), 0)
              const currentQuestionIndex = questions.findIndex((candidate) => candidate.questionId === question.questionId)
              const questionsBeforeCurrent = currentQuestionIndex > 0
                ? questions
                    .slice(0, currentQuestionIndex)
                    .reduce((count, candidate) => count + countDisplayedQuestions(candidate), 0)
                : 0
              const currentQuestionItemIndex = question.items?.length
                ? Math.max(0, question.items.findIndex((item) => item.id === activeQuestionItemId))
                : 0
              const currentQuestionNumber = currentQuestionIndex >= 0
                ? questionsBeforeCurrent + currentQuestionItemIndex + 1
                : null
              const followUpCount = questions.reduce(
                (count, candidate) => count + (candidate.hasFollowUp ? Math.max(0, candidate.maxFollowUpQuestions ?? 0) : 0),
                0,
              )
              const slotState = ticket.slotStates?.find((candidate) => candidate.slotId === slotId)
              const timed = questions.find(isTimedRoleplay)
              return {
                dialogue: timed ? timed.roleplayFinished ? 'finished' : dialogueStatus?.(timed.questionId) ?? 'idle' : undefined,
                slotId,
                taskIndex,
                questionCount,
                followUpCount,
                durationLabel: formatConfiguredDuration(t, slotState?.allocatedSeconds),
                isCurrent: status === 'IN_PROGRESS' && (section.hasStrictSlotTimers ? ticket.activeSlotId ?? question.structureSlotId : question.structureSlotId) === slotId,
                currentQuestionNumber,
              }
            })
            const ungroupedQuestions = sectionQuestions.filter((candidate) => !candidate.structureSlotId)
            if (ungroupedQuestions.length > 0 || tasks.length === 0) {
              tasks.push({
                dialogue: undefined,
                slotId: `section-${section.sectionId}`,
                taskIndex: tasks.length,
                questionCount: ungroupedQuestions.reduce(
                  (count, candidate) => count + countDisplayedQuestions(candidate),
                  0,
                ),
                followUpCount: ungroupedQuestions.reduce(
                  (count, candidate) => count + (candidate.hasFollowUp ? Math.max(0, candidate.maxFollowUpQuestions ?? 0) : 0),
                  0,
                ),
                durationLabel: null,
                isCurrent: section.sectionId === activeSectionState?.sectionId && !ticket.activeSlotId,
                currentQuestionNumber: sectionQuestions.some((candidate) => candidate.questionId === question.questionId)
                  ? questionIndex + 1
                  : null,
              })
            }
            const totalQuestionCount = tasks.reduce((count, task) => count + task.questionCount, 0)
            const isExpanded = expandedSectionId === section.sectionId
            const statusLabel =
              status === 'COMPLETED'
                ? t('Đã hoàn thành', 'Completed')
                : status === 'TIMED_OUT'
                  ? t('Hết giờ', 'Time up')
                  : status === 'IN_PROGRESS'
                    ? t('Đang làm', 'In progress')
                    : t('Chưa mở', 'Locked')
            return (
              <section
                key={section.sectionId}
                className={`section-step is-${status.toLowerCase().replace('_', '-')}`}
                aria-current={status === 'IN_PROGRESS' ? 'step' : undefined}
              >
                <span className="section-step-index">{section.orderIndex}</span>
                <span className="section-step-content">
                  <button
                    className="section-step-toggle"
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={`section-outline-${section.sectionId}`}
                    title={`${isExpanded ? t('Thu gọn', 'Collapse') : t('Mở rộng', 'Expand')} ${t('Phần', 'part')} ${section.orderIndex}`}
                    onClick={() => setExpandedSectionId(isExpanded ? null : section.sectionId)}
                  >
                    <span className="section-step-heading">
                      <strong>{t('Phần', 'Part')} {section.orderIndex}/{ticket.sections?.length} · {section.title}</strong>
                      <small>
                        {section.durationMinutes > 0 ? t(`${section.durationMinutes} phút · `, `${section.durationMinutes} min · `) : ''}
                        {status === 'IN_PROGRESS' ? t(`Còn ${formatDuration(sectionRemainingSeconds)}`, `${formatDuration(sectionRemainingSeconds)} left`) : statusLabel}
                      </small>
                      <span className="section-step-summary">{tasks.length} {t('bài', tasks.length === 1 ? 'task' : 'tasks')} · {totalQuestionCount} {t('câu', totalQuestionCount === 1 ? 'question' : 'questions')}</span>
                    </span>
                    <span className={`section-status is-${status.toLowerCase().replace('_', '-')}`}>{statusLabel}</span>
                    <span className={`section-chevron ${isExpanded ? 'is-expanded' : ''}`}><ExamIcon name="chevronDown" size={19} /></span>
                  </button>
                  <span
                    id={`section-outline-${section.sectionId}`}
                    className={`section-task-disclosure ${isExpanded ? 'is-expanded' : ''}`}
                    aria-hidden={!isExpanded}
                  >
                    <span className="section-task-list">
                      {tasks.map((task) => (
                        <span
                          className={`section-task-summary ${task.isCurrent ? 'is-current' : ''}`}
                          key={task.slotId}
                        >
                          <b>{t('Bài', 'Task')} {task.taskIndex + 1}</b>
                          <span>{task.questionCount} {t('câu', task.questionCount === 1 ? 'question' : 'questions')}</span>
                          {task.durationLabel ? <span>{task.durationLabel}</span> : null}
                          <DialogueBadge status={task.dialogue} />
                          {!task.dialogue && task.followUpCount > 0 ? <small>{t(`Có thể có ${task.followUpCount} câu hỏi phụ`, `Up to ${task.followUpCount} follow-up ${task.followUpCount === 1 ? 'question' : 'questions'}`)}</small> : null}
                          {task.isCurrent && task.currentQuestionNumber ? (
                            <em>{t('Câu', 'Question')} {task.currentQuestionNumber}/{task.questionCount}</em>
                          ) : null}
                        </span>
                      ))}
                    </span>
                  </span>
                </span>
              </section>
            )
          })}
        </nav>
  )
}
