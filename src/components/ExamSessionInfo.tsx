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
  onTextScale?: () => void
  scale?: number
  workLocation?: ReactNode
  hasSections: boolean
  isOnline: boolean
  pendingTurnDraftsCount: number
  onEmergencyExit: () => void
  children: ReactNode
}

export function ExamSessionInfo({ ticket, studentName, studentCode, examRemainingSeconds,
  sectionRemainingSeconds, slotRemainingSeconds = null, workLocation, hasSections,
  onTextScale, scale = 100, isOnline, pendingTurnDraftsCount, onEmergencyExit, children }: ExamSessionInfoProps) {
  const [openPanel, setOpenPanel] = useState<'info' | 'outline' | null>(null)
  // Retain the panel content while the closing transition runs.
  const [renderedPanel, setRenderedPanel] = useState<'info' | 'outline' | null>(null)
  const infoToggleRef = useRef<HTMLButtonElement>(null)
  const outlineToggleRef = useRef<HTMLButtonElement>(null)
  const header = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!openPanel) return
    const dismiss = (event: Event) => {
      if (!header.current?.contains(event.target as Node)) setOpenPanel(null)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [openPanel])
  const showInfo = openPanel === 'info'
  const showOutline = openPanel === 'outline'
  const togglePanel = (panel: 'info' | 'outline') => {
    setRenderedPanel(panel)
    setOpenPanel((current) => current === panel ? null : panel)
  }
  const urgency = examRemainingSeconds <= 60 ? 'is-danger' : examRemainingSeconds <= 300 ? 'is-warning' : ''

  return (
    <header ref={header} className="exam-session-header" aria-label="Thông tin chung" onKeyDown={(event) => {
      if (event.key === 'Escape' && openPanel) {
        ;(showInfo ? infoToggleRef : outlineToggleRef).current?.focus()
        setOpenPanel(null)
      }
    }}>
      <div className="exam-summary-strip">
        <div className="exam-course-summary">
          <span className="exam-brand-mark" aria-hidden="true"><ExamIcon name="book" size={24} /></span>
          <div>
            <strong>{ticket.courseCode || 'Oral Exam'}</strong>
            <div className="exam-work-location" aria-label="Vị trí trong đề thi">{workLocation}</div>
          </div>
        </div>
        <div className="exam-clock-group">
          <section className={`exam-header-clock ${urgency}`} aria-label="Thời gian toàn bài">
            <span>Toàn bài</span>
            <strong role="timer" aria-label="Tổng thời gian còn lại của bài thi">{formatDuration(examRemainingSeconds)}</strong>
          </section>
          {hasSections ? <section className={`exam-header-clock ${sectionRemainingSeconds <= 0 ? 'is-danger' : sectionRemainingSeconds <= 60 ? 'is-warning' : ''}`} aria-label="Thời gian Phần">
            <span>Phần</span>
            <strong role="timer" aria-label="Thời gian còn lại của Phần">{formatDuration(sectionRemainingSeconds)}</strong>
          </section> : null}
          <section className="exam-header-clock" aria-label="Thời gian Bài">
            <span>Bài</span>
            {slotRemainingSeconds === null
              ? <strong className="exam-shared-time">{hasSections ? 'Theo thời gian Phần' : 'Theo thời gian toàn bài'}</strong>
              : <strong className={slotRemainingSeconds <= 15 ? 'is-danger' : ''} role="timer">{formatDuration(slotRemainingSeconds)}</strong>}
          </section>
        </div>
      </div>
      <div className="exam-header-toolbar">
        <div className="exam-header-toggles">
          <button type="button" className="exam-panel-toggle exam-font" onClick={onTextScale}
            aria-label={`Cỡ chữ ${scale}%`}>Aa <small>{scale}%</small></button>
          <button ref={infoToggleRef} aria-label="Thông tin kỳ thi" title={studentName} className="exam-panel-toggle" type="button" aria-expanded={showInfo}
            aria-controls="exam-general-panel" onClick={() => togglePanel('info')}>
            <span className="exam-student-avatar" aria-hidden="true">{(studentName || "SV").split(/\s+/).slice(-2).map(part => part[0]).join("").toUpperCase()}</span><span className="exam-info-label">Thông tin kỳ thi</span> <span className={`exam-disclosure-icon ${showInfo ? 'is-expanded' : ''}`}><ExamIcon name="chevronDown" size={16} /></span>
          </button>
          {children ? <button ref={outlineToggleRef} className="exam-panel-toggle" type="button" aria-expanded={showOutline}
            aria-controls="exam-outline-panel" onClick={() => togglePanel('outline')}>
            Cấu trúc đề
            <span className={`exam-disclosure-icon ${showOutline ? 'is-expanded' : ''}`}><ExamIcon name="chevronDown" size={16} /></span>
          </button> : null}
        </div>

        <div className={`exam-sync-state ${isOnline ? 'is-online' : 'is-offline'}`} role="status">
          <span className="exam-connection-dot" aria-hidden="true" />
          {isOnline ? 'Đã kết nối' : 'Mất kết nối'}
          {pendingTurnDraftsCount > 0 ? <span>{pendingTurnDraftsCount} chờ đồng bộ</span> : null}
        </div>
        <button className="exam-emergency-exit" type="button"
          title="Chỉ dành cho Cán bộ Khảo thí khi xử lý sự cố thiết bị"
          aria-label="Thoát khẩn cấp — Chỉ dành cho Cán bộ Khảo thí" onClick={onEmergencyExit}>
          <ExamIcon name="shield" size={18} /> <span>Thoát khẩn cấp</span>
        </button>
      </div>
      <div className={`exam-header-panels ${openPanel ? 'is-open' : ''}`} aria-hidden={!openPanel} inert={!openPanel}>
        <div className="exam-header-panels-clip">
          <div className="exam-header-panels-content">
        <section id="exam-general-panel" className="exam-general-panel" hidden={renderedPanel !== 'info'} aria-label="Thông tin kỳ thi">
          <h3>Thông tin kỳ thi</h3>
          <dl>
            <div><dt>Môn thi</dt><dd>{ticket.courseName || ticket.sessionTitle}</dd></div>
            <div><dt>Mã môn</dt><dd>{ticket.courseCode || '—'}</dd></div>
            <div><dt>Ca thi</dt><dd>{ticket.shiftName}</dd></div>
            <div><dt>Phòng</dt><dd>{formatRoomLab(ticket.roomLab)}</dd></div>
            <div><dt>Thông tin sinh viên</dt><dd>{studentName || 'Sinh viên'}</dd></div>
            <div><dt>MSSV</dt><dd>{studentCode || '—'}</dd></div>
          </dl>
        </section>
        {children ? <section id="exam-outline-panel" className="exam-outline-section" hidden={renderedPanel !== 'outline'} aria-label="Cấu trúc bài thi">
          <h3>Cấu trúc bài thi</h3>
          {children}
        </section> : null}
          </div>
        </div>
      </div>
    </header>
  )
}
