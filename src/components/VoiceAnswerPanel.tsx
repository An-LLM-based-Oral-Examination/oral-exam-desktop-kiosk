import { ExamIcon } from './ExamIcon'

function formatRecordingTimer(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0')
  const seconds = Math.max(0, totalSeconds % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
}

interface VoiceAnswerPanelProps {
  recording: boolean
  busy: boolean
  transcribing: boolean
  generatingFollowUp: boolean
  elapsedSeconds: number
  allowsTranscriptEdit: boolean
  onToggleRecording: () => void
}

export function VoiceAnswerPanel({ recording, busy, transcribing, generatingFollowUp, elapsedSeconds,
  allowsTranscriptEdit, onToggleRecording }: VoiceAnswerPanelProps) {
  const processingMessage = generatingFollowUp
    ? 'Đang chuẩn bị câu hỏi phụ. Câu trả lời của bạn đã được ghi nhận.'
    : transcribing || busy
      ? 'Câu trả lời đang được xử lý. Vui lòng chờ trong giây lát.'
      : null

  return (
    <div className={`practice-voice-stage ${recording ? 'is-recording' : ''} ${processingMessage ? 'is-processing' : ''}`}>
      {!allowsTranscriptEdit ? (
        <div className="voice-once-notice" role="status" aria-label="Quy định ghi âm một lần">
          <span className="voice-once-notice-icon" aria-hidden="true">!</span>
          <span>
            <strong>Câu hỏi chỉ ghi âm một lần.</strong>{' '}
            Sau khi dừng, câu trả lời sẽ được lưu và bạn không thể ghi lại hoặc sửa nội dung nhận diện.
          </span>
        </div>
      ) : null}
      <div className="exam-voice-controls">
      <button type="button"
        className={`practice-mic-orb ${recording ? 'is-recording' : ''} ${transcribing || busy ? 'is-busy' : ''}`}
        aria-pressed={recording} aria-label={recording ? 'Dừng ghi âm' : 'Bắt đầu ghi âm'}
        onClick={onToggleRecording} disabled={busy || transcribing || generatingFollowUp}>
        <ExamIcon name={recording ? 'stop' : 'mic'} size={26} />
        <span className="practice-mic-label">{recording ? formatRecordingTimer(elapsedSeconds) : 'Ghi âm'}</span>
      </button>
        <div className="exam-voice-instructions">
          {recording || processingMessage ? <p className="practice-mic-status" role="status">
            {recording ? 'Đang ghi âm. Nhấn để dừng.' : processingMessage}
          </p> : null}
          <p className="practice-mic-hint">Nhấn nút hoặc phím <kbd>Space</kbd> để bật/tắt.</p>
        </div>
      </div>
    </div>
  )
}
