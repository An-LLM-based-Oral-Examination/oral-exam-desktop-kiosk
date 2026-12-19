import { useExamText } from '../i18n/exam'
import { useEffect, useRef } from 'react'
import { ExamIcon } from './ExamIcon'

function formatRecordingTimer(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0')
  const seconds = Math.max(0, totalSeconds % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
}

function InputLevel({ stream }: { stream: MediaStream }) {
  const t = useExamText()
  const meter = useRef<HTMLMeterElement>(null)
  useEffect(() => {
    if (typeof AudioContext === 'undefined') return
    let context: AudioContext | undefined
    let frame = 0
    try {
      context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 1024
      context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      const update = () => {
        analyser.getFloatTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length)
        if (meter.current) meter.current.value = Math.min(1, rms * 6)
        frame = requestAnimationFrame(update)
      }
      update()
    } catch {
      if (meter.current) meter.current.hidden = true
    }
    return () => {
      cancelAnimationFrame(frame)
      void context?.close()
    }
  }, [stream])
  return <meter ref={meter} aria-label={t('Tín hiệu micro', 'Microphone level')} min={0} max={1} />
}

interface VoiceAnswerPanelProps {
  stream?: MediaStream | null
  wordCount?: number
  pausedByTask?: boolean
  remaining?: number
  retrying?: boolean
  recording: boolean
  busy: boolean
  transcribing: boolean
  generatingFollowUp: boolean
  elapsedSeconds: number
  allowsTranscriptEdit: boolean
  onToggleRecording: () => void
}

export function VoiceAnswerPanel({ retrying, remaining = 1, wordCount, stream, pausedByTask, recording, busy, transcribing, generatingFollowUp, elapsedSeconds,
  allowsTranscriptEdit, onToggleRecording }: VoiceAnswerPanelProps) {
  const t = useExamText()
  const processingMessage = generatingFollowUp
    ? t('Đang chuẩn bị câu hỏi phụ. Câu trả lời của bạn đã được ghi nhận.', 'Your answer has been saved. Preparing a follow-up question.')
    : transcribing || busy
      ? t('Đang xử lý câu trả lời…', 'Processing your answer…')
      : null

  return (
    <div className={`practice-voice-stage ${recording ? 'is-recording' : ''} ${processingMessage ? 'is-processing' : ''}`}>
      <div className="voice-policy">
        {retrying ? <span className="field-hint">{t('Lượt ghi còn lại', 'Recordings remaining')}: {remaining}</span> : remaining > 1 ? <span className="field-hint">{t('Số lần được ghi lại', 'Re-recordings available')}: {remaining - 1}</span> : !allowsTranscriptEdit ? (
          <div className="voice-once-notice" role="status" aria-label={t('Quy định ghi âm một lần', 'One recording only')}>
            <strong aria-label={t('Sau khi dừng, bạn không thể ghi lại hoặc sửa nội dung nhận diện', 'Once you stop, you cannot record again or edit the transcript')}>{wordCount ? t(`Ghi âm một lần cho cả ${wordCount} từ.`, `Record all ${wordCount} words in one take.`) : t('Câu hỏi chỉ ghi âm một lần.', 'Only one recording is allowed for this question.')}</strong>
          </div>
        ) : null}
      </div>
      <div className="exam-voice-controls">
        <button type="button"
          className={`practice-mic-orb ${recording ? 'is-recording' : ''} ${transcribing || busy ? 'is-busy' : ''}`}
          aria-pressed={recording} aria-label={recording ? t('Dừng ghi âm', 'Stop recording') : t('Bắt đầu ghi âm', 'Start recording')}
          onClick={onToggleRecording} disabled={busy || pausedByTask || transcribing || generatingFollowUp}>
          <ExamIcon name={recording ? 'stop' : 'mic'} size={26} />
          <span className="practice-mic-label">{recording ? t('Dừng · ', 'Stop · ') + formatRecordingTimer(elapsedSeconds) : t('Ghi âm', 'Record')}</span>
        </button>
        <div className="voice-feedback">
          {recording && stream ? <InputLevel stream={stream} /> : null}
          {processingMessage && !recording ? <p className="practice-mic-status" role="status">{processingMessage}</p> : null}
        </div>
      </div>
    </div>
  )
}
