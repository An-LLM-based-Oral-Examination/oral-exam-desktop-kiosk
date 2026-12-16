import { useEffect, useRef } from 'react'
import { ExamIcon } from './ExamIcon'

function formatRecordingTimer(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0')
  const seconds = Math.max(0, totalSeconds % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
}

function InputLevel({ stream }: { stream: MediaStream }) {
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
  return <meter ref={meter} aria-label="Tín hiệu micro" min={0} max={1} />
}

interface VoiceAnswerPanelProps {
  stream?: MediaStream | null
  pausedByTask?: boolean
  recording: boolean
  busy: boolean
  transcribing: boolean
  generatingFollowUp: boolean
  elapsedSeconds: number
  allowsTranscriptEdit: boolean
  onToggleRecording: () => void
}

export function VoiceAnswerPanel({ stream, pausedByTask, recording, busy, transcribing, generatingFollowUp, elapsedSeconds,
  allowsTranscriptEdit, onToggleRecording }: VoiceAnswerPanelProps) {
  const processingMessage = generatingFollowUp
    ? 'Đang chuẩn bị câu hỏi phụ. Câu trả lời của bạn đã được ghi nhận.'
    : transcribing || busy
      ? 'Đang xử lý câu trả lời…'
      : null

  return (
    <div className={`practice-voice-stage ${recording ? 'is-recording' : ''} ${processingMessage ? 'is-processing' : ''}`}>
      {!allowsTranscriptEdit ? (
        <div className="voice-once-notice" role="status" aria-label="Quy định ghi âm một lần">
          <strong aria-label="Sau khi dừng, bạn không thể ghi lại hoặc sửa nội dung nhận diện">Câu hỏi chỉ ghi âm một lần.</strong>
        </div>
      ) : null}
      <div className="exam-voice-controls">
        <button type="button"
          className={`practice-mic-orb ${recording ? 'is-recording' : ''} ${transcribing || busy ? 'is-busy' : ''}`}
          aria-pressed={recording} aria-label={recording ? 'Dừng ghi âm' : 'Bắt đầu ghi âm'}
          onClick={onToggleRecording} disabled={busy || pausedByTask || transcribing || generatingFollowUp}>
          <ExamIcon name={recording ? 'stop' : 'mic'} size={26} />
          <span className="practice-mic-label">{recording ? 'Dừng · ' + formatRecordingTimer(elapsedSeconds) : 'Ghi âm'}</span>
        </button>
        {recording && stream ? <InputLevel stream={stream} /> : null}
        {processingMessage && !recording ? <p className="practice-mic-status" role="status">{processingMessage}</p> : null}
      </div>
    </div>
  )
}
