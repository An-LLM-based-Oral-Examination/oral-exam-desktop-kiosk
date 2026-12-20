import { useExamText } from '../i18n/exam'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { StudentWorkstationTicket } from '../types/official-exam.types'
import { formatDuration, formatRoomLab } from '../utils/formatters'
import { ExamIcon } from './ExamIcon'

interface ExamSessionInfoProps {
  ticket: StudentWorkstationTicket
  studentName: string
  studentCode: string
  examRemainingSeconds: number
  sectionRemainingSeconds: number
  slotRemainingSeconds?: number | null
  onTextScale?: (value: number) => void
  scale?: number
  workLocation?: ReactNode
  hasSections: boolean
  sharedSectionClock?: boolean
  isOnline: boolean
  pendingTurnDraftsCount: number
  onEmergencyExit: () => void
  navigation?: ReactNode
  children: ReactNode
}


const scales = [80, 90, 100, 110, 120] as const

function SectionClock({ ticket, remaining }: { ticket: StudentWorkstationTicket; remaining: number }) {
  const t = useExamText()
  const state = ticket.sectionStates?.find(s => ticket.activeSectionId
    ? s.sectionId === ticket.activeSectionId : s.status === 'IN_PROGRESS')
  const section = ticket.sections?.find(s => s.sectionId === (state?.sectionId ?? ticket.activeSectionId))
  // Deadlines include carry-over and any shortening at the end of the examination.
  const span = state?.startedAt && state.deadlineUtc
    ? (Date.parse(state.deadlineUtc) - Date.parse(state.startedAt)) / 1000 : 0
  const allocated = (state?.allocatedSeconds ?? 0) + (state?.carryOverSeconds ?? 0)
  const total = span > 0 ? span : allocated > 0 ? allocated : (section?.durationMinutes ?? 0) * 60
  const ratio = total > 0 ? Math.min(1, Math.max(0, remaining / total)) : null
  const isUnderOneMinute = remaining > 0 && remaining < 60
  const tone = isUnderOneMinute || remaining === 0
    ? 'urgent'
    : ratio === null || ratio > 0.5
      ? 'normal'
      : ratio < 0.2
        ? 'urgent'
        : 'warning'
  const ordinal = state?.sectionOrderIndex ?? section?.orderIndex
  const label = ordinal ? t('Phần ', 'Part ') + ordinal : t('Phần', 'Part')
  const timerLabel = isUnderOneMinute
    ? t(`Cảnh báo: Thời gian còn lại của ${label} dưới 1 phút (${formatDuration(remaining)})`, `Warning: Less than 1 minute remaining for ${label} (${formatDuration(remaining)})`)
    : t('Thời gian còn lại của Phần', 'Time remaining in this part')
  return <section className={`section-clock${isUnderOneMinute ? ' is-warning-minute' : ''}`} data-tone={tone} data-under-minute={isUnderOneMinute ? 'true' : undefined} aria-label={t('Thời gian Phần', 'Part timer')}>
    {ratio !== null && <div key={state?.sectionId ?? ticket.activeSectionId} role="progressbar"
      aria-label={t('Thời gian còn lại của ', 'Time remaining for ') + label} aria-valuetext={formatDuration(remaining)}
      aria-valuenow={Math.round(ratio * 100)}>
      <div style={{ transform: 'scaleX(' + ratio + ')' }} />
    </div>}
    {isUnderOneMinute && (
      <span className="section-clock-alert" role="status">
        {t('Sắp hết giờ (< 1 phút)', 'Under 1 min left')}
      </span>
    )}
    <strong role="timer" aria-label={timerLabel}>{formatDuration(remaining)}</strong>
  </section>
}

export function ExamSessionInfo({ ticket, studentName, studentCode, examRemainingSeconds,
  sectionRemainingSeconds, slotRemainingSeconds = null, workLocation, hasSections, sharedSectionClock,
  onTextScale, scale = 100, isOnline, pendingTurnDraftsCount, onEmergencyExit, navigation, children }: ExamSessionInfoProps) {
  const t = useExamText()
  const [openPanel, setOpenPanel] = useState<'info' | 'outline' | 'scale' | null>(null)
  // Retain the panel content while the closing transition runs.
  const [renderedPanel, setRenderedPanel] = useState<'info' | 'outline' | null>(null)
  const infoToggleRef = useRef<HTMLButtonElement>(null)
  const outlineToggleRef = useRef<HTMLButtonElement>(null)
  const scaleBox = useRef<HTMLDivElement>(null)
  const scaleButton = useRef<HTMLButtonElement>(null)
  const header = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!openPanel) return
    const dismiss = (event: Event) => {
      const boundary = openPanel === 'scale' ? scaleBox : header
      if (!boundary.current?.contains(event.target as Node)) setOpenPanel(null)
    }
    document.addEventListener('pointerdown', dismiss)
    if (openPanel !== 'scale') document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [openPanel])
  const showScale = openPanel === 'scale'
  const showInfo = openPanel === 'info'
  const showOutline = openPanel === 'outline'
  const togglePanel = (panel: 'info' | 'outline') => {
    setRenderedPanel(panel)
    setOpenPanel((current) => current === panel ? null : panel)
  }
  const urgency = examRemainingSeconds <= 60 ? 'is-danger' : examRemainingSeconds <= 300 ? 'is-warning' : ''

  return (
    <>
    <header ref={header} className="exam-session-header" aria-label={t('Thông tin chung', 'Overview')} onKeyDown={(event) => {
      if (event.key === 'Escape' && openPanel) {
        const trigger = showScale ? scaleButton : showInfo ? infoToggleRef : outlineToggleRef
        trigger.current?.focus()
        setOpenPanel(null)
      }
    }}>
      <div className="exam-summary-strip">
        <div className="exam-course-summary">
          <span className="exam-brand-mark" aria-hidden="true"><ExamIcon name="book" size={24} /></span>
          <div>
            <strong>{ticket.courseCode || 'Oral Exam'}</strong>
            <div className="exam-work-location" aria-label={t('Vị trí trong đề thi', 'Current position')}>{workLocation}</div>
          </div>
        </div>
        <div className="exam-clock-group">
          <section className={`exam-header-clock ${urgency}`} aria-label={t('Thời gian toàn bài', 'Exam timer')}>
            <span>{t('Toàn bài', 'Exam')}</span>
            <strong role="timer" aria-label={t('Tổng thời gian còn lại của bài thi', 'Total time remaining')}>{formatDuration(examRemainingSeconds)}</strong>
          </section>
          {!sharedSectionClock && slotRemainingSeconds !== null && <section className="exam-header-clock" aria-label={t('Thời gian Bài', 'Task timer')}>
            <span>{t('Bài', 'Task')}</span>
            <strong className={slotRemainingSeconds <= 15 ? 'is-danger' : ''} role="timer">{formatDuration(slotRemainingSeconds)}</strong>
          </section>}
        </div>
      </div>
      <div className="exam-header-toolbar">
        <div className="exam-header-toggles">
          <div ref={scaleBox} className="exam-scale">
            <button ref={scaleButton} type="button" className="exam-panel-toggle exam-font"
              onClick={() => setOpenPanel(current => current === 'scale' ? null : 'scale')}
              aria-expanded={showScale} aria-controls="exam-font-options"
              aria-label={t(`Cỡ chữ ${scale}%`, `Text size ${scale}%`)}>Aa <small>{scale}%</small></button>
            <div id="exam-font-options" role="group" aria-label={t('Cỡ chữ', 'Text size')} inert={!showScale}
              className="exam-font-options" aria-hidden={!showScale}>
              <div>{scales.map(value => <button key={value} type="button"
                aria-pressed={scale === value} onClick={() => onTextScale?.(value)}>{value}%</button>)}</div>
            </div>
          </div>
          <button ref={infoToggleRef} aria-label={t('Thông tin kỳ thi', 'Exam details')} title={studentName} className="exam-panel-toggle" type="button" aria-expanded={showInfo}
            aria-controls="exam-general-panel" onClick={() => togglePanel('info')}>
            <span className="exam-student-avatar" aria-hidden="true">{(studentName || t('SV', 'ST')).split(/\s+/).slice(-2).map(part => part[0]).join("").toUpperCase()}</span><span className="exam-info-label">{t('Thông tin kỳ thi', 'Exam details')}</span> <span className={`exam-disclosure-icon ${showInfo ? 'is-expanded' : ''}`}><ExamIcon name="chevronDown" size={16} /></span>
          </button>
          {children ? <button ref={outlineToggleRef} className="exam-panel-toggle" type="button" aria-expanded={showOutline}
            aria-controls="exam-outline-panel" onClick={() => togglePanel('outline')}>
            {t('Cấu trúc đề', 'Exam structure')}
            <span className={`exam-disclosure-icon ${showOutline ? 'is-expanded' : ''}`}><ExamIcon name="chevronDown" size={16} /></span>
          </button> : null}
        </div>

        <div className={`exam-sync-state ${isOnline ? 'is-online' : 'is-offline'}`} role="status">
          <span className="exam-connection-dot" aria-hidden="true" />
          {isOnline ? t('Đã kết nối', 'Connected') : t('Mất kết nối', 'Offline')}
          {pendingTurnDraftsCount > 0 ? <span>{pendingTurnDraftsCount} {t('chờ đồng bộ', 'pending sync')}</span> : null}
        </div>
        <button className="exam-emergency-exit" type="button"
          title={t('Chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị', 'For examination officers handling device issues only')}
          aria-label={t('Thoát khẩn cấp — Chỉ dành cho Cán bộ Khảo thí', 'Emergency exit — examination officers only')} onClick={onEmergencyExit}>
          <ExamIcon name="shield" size={18} /> <span>{t('Thoát khẩn cấp', 'Emergency exit')}</span>
        </button>
      </div>
      <div className={`exam-header-panels ${showInfo || showOutline ? 'is-open' : ''}`} aria-hidden={!showInfo && !showOutline} inert={!showInfo && !showOutline}>
        <div className="exam-header-panels-clip">
          <div className="exam-header-panels-content">
        <section id="exam-general-panel" className="exam-general-panel" hidden={renderedPanel !== 'info'} aria-label={t('Thông tin kỳ thi', 'Exam details')}>
          <h3>{t('Thông tin kỳ thi', 'Exam details')}</h3>
          <dl>
            <div><dt>{t('Môn thi', 'Course')}</dt><dd>{ticket.courseName || ticket.sessionTitle}</dd></div>
            <div><dt>{t('Mã môn', 'Course code')}</dt><dd>{ticket.courseCode || '—'}</dd></div>
            <div><dt>{t('Ca thi', 'Session')}</dt><dd>{ticket.shiftName}</dd></div>
            {(ticket.examDistributionMode === 'SHARED_PER_SHIFT' || ticket.examDistributionMode === 'UNIQUE_PER_STUDENT') && (
              <div>
                <dt>{t('Phân phối đề', 'Paper assignment')}</dt>
                <dd>{ticket.examDistributionMode === 'SHARED_PER_SHIFT'
                  ? t('Chung đề trong ca', 'Same paper across all rooms in this time slot')
                  : t('Khác đề trong phòng', 'Different papers within this room')}</dd>
              </div>
            )}
            <div><dt>{t('Phòng', 'Room')}</dt><dd>{t(formatRoomLab(ticket.roomLab), ticket.roomLab?.trim() || '—')}</dd></div>
            <div><dt>{t('Thông tin sinh viên', 'Student')}</dt><dd>{studentName || t('Sinh viên', 'Student')}</dd></div>
            <div><dt>{t('MSSV', 'Student ID')}</dt><dd>{studentCode || '—'}</dd></div>
          </dl>
        </section>
        {children ? <section id="exam-outline-panel" className="exam-outline-section" hidden={renderedPanel !== 'outline'} aria-label={t('Cấu trúc bài thi', 'Exam structure')}>
          <h3>{t('Cấu trúc bài thi', 'Exam structure')}</h3>
          {children}
        </section> : null}
          </div>
        </div>
      </div>
    </header>
    {hasSections && <div className="exam-navigation">
      {navigation}
      <SectionClock ticket={ticket} remaining={sectionRemainingSeconds} />
    </div>}
    </>
  )
}
