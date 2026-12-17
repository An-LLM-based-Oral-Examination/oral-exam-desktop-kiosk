import { useEffect, useState } from 'react'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatDuration } from '../utils/formatters'
import { isStrictSlotTimersSection } from '../utils/section-runtime'
import { ExamIcon } from './ExamIcon'

interface ExamOutlineProps {
  ticket: StudentWorkstationTicket
  question: StudentWorkstationTicket['questions'][number]
  questionIndex: number
  activeQuestionItemId: string | null
  sectionRemainingSeconds: number
  onSelectQuestion?: (questionIndex: number) => void
  navigationDisabled?: boolean
}

function countDisplayedQuestions(question: StudentWorkstationTicket['questions'][number]): number {
  return question.items?.length || 1
}

function formatConfiguredDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null
  if (seconds % 60 === 0) return `${seconds / 60} phút`
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`
}


export function ExamOutline({
  ticket,
  question,
  questionIndex,
  activeQuestionItemId,
  sectionRemainingSeconds,
  onSelectQuestion,
  navigationDisabled = false,
}: ExamOutlineProps) {
  const activeSectionState = ticket.sectionStates?.find((state) => state.sectionId === ticket.activeSectionId)
    ?? ticket.sectionStates?.find((state) => state.status === 'IN_PROGRESS')
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(activeSectionState?.sectionId ?? null)
  useEffect(() => {
    if (activeSectionState?.sectionId) setExpandedSectionId(activeSectionState.sectionId)
  }, [activeSectionState?.sectionId])

  return (
        <nav className="section-stepper" aria-label={`Cấu trúc đề thi gồm ${ticket.sections?.length ?? 0} phần`}>
          {ticket.sections?.map((section) => {
            const state = ticket.sectionStates?.find((candidate) => candidate.sectionId === section.sectionId)
            const status = state?.status ?? 'NOT_STARTED'
            const sectionHasStrictSlotTimers = isStrictSlotTimersSection(ticket, section.sectionId)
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
              const firstQuestion = questions[0]
              const targetQuestionIndex = firstQuestion
                ? ticket.questions.findIndex((candidate) => candidate.questionId === firstQuestion.questionId)
                : -1
              const isCurrent = status === 'IN_PROGRESS' && (
                sectionHasStrictSlotTimers
                  ? (ticket.activeSlotId ?? question.structureSlotId) === slotId
                  : question.structureSlotId === slotId
              )
              return {
                slotId,
                taskIndex,
                questionCount,
                followUpCount,
                durationLabel: formatConfiguredDuration(slotState?.allocatedSeconds),
                isCurrent,
                currentQuestionNumber,
                questions,
                targetQuestionIndex,
              }
            })
            const ungroupedQuestions = sectionQuestions.filter((candidate) => !candidate.structureSlotId)
            if (!sectionHasStrictSlotTimers && tasks.length === 0 && ungroupedQuestions.length > 1) {
              ungroupedQuestions.forEach((candidate, idx) => {
                const targetQuestionIndex = ticket.questions.findIndex((q) => q.questionId === candidate.questionId)
                const isCurrent = status === 'IN_PROGRESS' && candidate.questionId === question.questionId
                const currentQuestionItemIndex = candidate.items?.length
                  ? Math.max(0, candidate.items.findIndex((item) => item.id === activeQuestionItemId))
                  : 0
                tasks.push({
                  slotId: `section-${section.sectionId}-q-${candidate.questionId}`,
                  taskIndex: idx,
                  questionCount: countDisplayedQuestions(candidate),
                  followUpCount: candidate.hasFollowUp ? Math.max(0, candidate.maxFollowUpQuestions ?? 0) : 0,
                  durationLabel: null,
                  isCurrent,
                  currentQuestionNumber: isCurrent ? currentQuestionItemIndex + 1 : null,
                  questions: [candidate],
                  targetQuestionIndex,
                })
              })
            } else if (ungroupedQuestions.length > 0 || tasks.length === 0) {
              const firstUngrouped = ungroupedQuestions[0]
              const targetQuestionIndex = firstUngrouped
                ? ticket.questions.findIndex((q) => q.questionId === firstUngrouped.questionId)
                : -1
              tasks.push({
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
                isCurrent:
                  section.sectionId === activeSectionState?.sectionId &&
                  (sectionHasStrictSlotTimers ? !ticket.activeSlotId : !question.structureSlotId),
                currentQuestionNumber: sectionQuestions.some((candidate) => candidate.questionId === question.questionId)
                  ? questionIndex + 1
                  : null,
                questions: ungroupedQuestions,
                targetQuestionIndex,
              })
            }
            const totalQuestionCount = tasks.reduce((count, task) => count + task.questionCount, 0)
            const isExpanded = expandedSectionId === section.sectionId
            const statusLabel =
              status === 'COMPLETED'
                ? 'Đã hoàn thành'
                : status === 'TIMED_OUT'
                  ? 'Hết giờ'
                  : status === 'IN_PROGRESS'
                    ? 'Đang làm'
                    : 'Chưa mở'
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
                    title={`${isExpanded ? 'Thu gọn' : 'Mở rộng'} Phần ${section.orderIndex}`}
                    onClick={() => setExpandedSectionId(isExpanded ? null : section.sectionId)}
                  >
                    <span className="section-step-heading">
                      <strong>Phần {section.orderIndex}/{ticket.sections?.length} · {section.title}</strong>
                      <small>
                        {section.durationMinutes > 0 ? `${section.durationMinutes} phút · ` : ''}
                        {status === 'IN_PROGRESS' ? `Còn ${formatDuration(sectionRemainingSeconds)}` : statusLabel}
                      </small>
                      <span className="section-step-summary">{tasks.length} bài · {totalQuestionCount} câu</span>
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
                      {tasks.map((task) => {
                        const canClickTask =
                          status === 'IN_PROGRESS' &&
                          !sectionHasStrictSlotTimers &&
                          Boolean(onSelectQuestion) &&
                          task.targetQuestionIndex >= 0
                        const taskInner = (
                          <>
                            <b>Bài {task.taskIndex + 1}</b>
                            <span>{task.questionCount} câu</span>
                            {task.durationLabel ? <span>{task.durationLabel}</span> : null}
                            {task.followUpCount > 0 ? <small>Có thể có {task.followUpCount} câu hỏi phụ</small> : null}
                            {task.isCurrent && task.currentQuestionNumber ? (
                              <em>Câu {task.currentQuestionNumber}/{task.questionCount}</em>
                            ) : null}
                          </>
                        )
                        if (!canClickTask) {
                          return (
                            <span
                              className={`section-task-summary ${task.isCurrent ? 'is-current' : ''}`}
                              key={task.slotId}
                            >
                              {taskInner}
                            </span>
                          )
                        }
                        return (
                          <div className="section-task-entry" key={task.slotId}>
                            <button
                              type="button"
                              className={`section-task-summary is-clickable ${task.isCurrent ? 'is-current' : ''}`}
                              disabled={navigationDisabled}
                              aria-current={task.isCurrent ? 'step' : undefined}
                              onClick={() => onSelectQuestion?.(task.targetQuestionIndex)}
                            >
                              {taskInner}
                            </button>
                            {task.questions.length > 1 ? (
                              <div className="section-task-question-list" role="group" aria-label={`Các câu trong Bài ${task.taskIndex + 1}`}>
                                {task.questions.map((slotQuestion, qIdx) => {
                                  const qTargetIndex = ticket.questions.findIndex((c) => c.questionId === slotQuestion.questionId)
                                  const qIsCurrent = slotQuestion.questionId === question.questionId
                                  return (
                                    <button
                                      key={slotQuestion.questionId}
                                      type="button"
                                      className={`section-task-question-btn ${qIsCurrent ? 'is-current' : ''}`}
                                      disabled={navigationDisabled || qTargetIndex < 0}
                                      aria-current={qIsCurrent ? 'step' : undefined}
                                      onClick={() => {
                                        if (qTargetIndex >= 0) onSelectQuestion?.(qTargetIndex)
                                      }}
                                    >
                                      Câu {qIdx + 1}{slotQuestion.title ? ` · ${slotQuestion.title}` : ''}
                                    </button>
                                  )
                                })}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </span>
                  </span>
                </span>
              </section>
            )
          })}
        </nav>
  )
}
