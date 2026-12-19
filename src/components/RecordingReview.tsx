import { useEffect, useRef, useState } from 'react'
import { ExamIcon } from './ExamIcon'
import { useExamText } from '../i18n/exam'
import type { recordingPolicy } from '../utils/recording-policy'

interface Props {
  policy: ReturnType<typeof recordingPolicy>
  busy: boolean
  onPlaying: (playing: boolean) => void
  onRecord: () => void
  onSend?: () => void
  onChooseTake?: (takeNumber: number, finalize: boolean) => void
}

export function RecordingReview({ policy, busy, onPlaying, onRecord, onSend, onChooseTake }: Props) {
  const t = useExamText()
  const [playing, setPlaying] = useState<number | null>(null)
  const choose = policy.canChoose && onChooseTake
  const [error, setError] = useState(false)
  const player = useRef<HTMLAudioElement | null>(null)
  const generation = useRef(0)

  function stop() {
    generation.current++
    const audio = player.current
    if (audio) {
      audio.onerror = audio.onended = null
      audio.pause()
      URL.revokeObjectURL(audio.src)
      player.current = null
    }
    setPlaying(null)
    onPlaying(false)
  }
  useEffect(() => stop, [policy.playback])

  async function listen(takeNumber: number, source: Blob | string) {
    if (playing) return stop()
    if (busy) return
    const request = ++generation.current
    setPlaying(takeNumber)
    onPlaying(true)
    setError(false)
    function failed() {
      if (generation.current !== request) return
      stop()
      setError(true)
    }
    try {
      let blob = source
      if (typeof blob === 'string') {
        const result = await window.kioskApi?.downloadMediaFromR2(blob)
        if (!result?.ok) throw new Error('Recording unavailable')
        blob = new Blob([result.data], { type: 'audio/webm' })
      }
      if (generation.current !== request) return
      const audio = new Audio(URL.createObjectURL(blob))
      player.current = audio
      audio.onended = stop
      audio.onerror = failed
      await audio.play()
    } catch { failed() }
  }

  function playbackButton(takeNumber: number, source: Blob | string | null) {
    if (!source) return null
    const active = playing === takeNumber
    const text = active ? t('Dừng nghe', 'Stop playback') : t('Nghe lại', 'Play recording')
    return <button type="button" className={choose ? 'take-play' : 'btn btn-secondary'}
      disabled={(busy || playing !== null) && !active}
      aria-label={choose ? t(`${text} lần ${takeNumber}`, `${text} · Take ${takeNumber}`) : text}
      onClick={() => void listen(takeNumber, source)}>
      {choose && <ExamIcon name={active ? 'stop' : 'headphones'} size={18} />}
      {text}
    </button>
  }

  return <div className="recording-review">
    {choose ? (
      <div className="take-options" role="radiogroup" aria-label={t('Bản ghi được chọn', 'Selected recording')}>
        {policy.takes.map(({ takeNumber, playback }) => (
          <div key={takeNumber} className="take-option">
            <label>
              <input type="radio" name="answer-take" value={takeNumber}
                checked={policy.selectedTakeNumber === takeNumber} disabled={busy || playing !== null}
                onChange={() => choose(takeNumber, false)} />
              {t(`Lần ${takeNumber}`, `Take ${takeNumber}`)}
            </label>
            {playbackButton(takeNumber, playback)}
          </div>
        ))}
      </div>
    ) : playbackButton(policy.selectedTakeNumber, policy.playback)}
    {policy.remaining > 0 && <button type="button" className="btn btn-secondary take-record" disabled={busy || playing !== null}
      onClick={onRecord}>{t('Ghi lại', 'Record again')} ({policy.remaining})</button>}
    {policy.reviewing ? <button type="button" className={policy.reviewBeforeSending ? 'practice-primary-btn' : 'practice-primary-btn take-finalize'} disabled={busy || playing !== null}
      onClick={onSend}>{policy.reviewBeforeSending ? t('Gửi câu trả lời', 'Send answer') : t('Chốt và tiếp tục', 'Confirm and continue')}</button>
      : choose && <button type="button" className="practice-primary-btn take-finalize" disabled={busy || playing !== null}
        onClick={() => choose(policy.selectedTakeNumber, true)}>{t('Chốt và tiếp tục', 'Confirm and continue')}</button>}
    <div className="playback-feedback">{error && <p role="alert">{t('Không thể phát bản ghi.', 'Unable to play recording.')}</p>}</div>
  </div>
}
