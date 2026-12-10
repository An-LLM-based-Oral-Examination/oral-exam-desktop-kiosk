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
    <div className="practice-voice-stage">
      <button type="button"
        className={`practice-mic-orb ${recording ? 'is-recording' : ''} ${transcribing || busy ? 'is-busy' : ''}`}
        aria-pressed={recording} aria-label={recording ? 'Dừng ghi âm' : 'Bắt đầu ghi âm'}
        onClick={onToggleRecording} disabled={busy || transcribing || generatingFollowUp}>
        <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" className={recording ? 'is-pulsing' : ''} aria-hidden="true">
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" x2="12" y1="19" y2="22" />
        </svg>
        <span className="practice-mic-label">{recording ? formatRecordingTimer(elapsedSeconds) : 'Ghi âm'}</span>
      </button>
      <p className="practice-mic-status" aria-live="polite">
        {recording ? 'Nhấn để dừng ghi âm' : processingMessage ?? 'Nhấn để bắt đầu ghi âm'}
      </p>
      <p className="practice-mic-hint">Nhấn nút hoặc phím <kbd>Space</kbd> để bật/tắt.{' '}
        {allowsTranscriptEdit ? 'Dừng để kiểm tra nội dung nhận diện trước khi lưu.' : 'Dừng để lưu câu trả lời.'}</p>
    </div>
  )
}
