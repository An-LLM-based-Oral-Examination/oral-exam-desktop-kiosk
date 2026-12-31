import { useExamText } from '../i18n/exam'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { KioskQuestionItem } from '../types/official-exam.types'
import { TtsFormattedText } from './TtsFormattedText'

/** An already authorized playback may resume only inside its original section. */
export const PausedPlaybackContext = createContext<Map<string, HTMLAudioElement> | null>(null)

export function releaseAudio(audio: HTMLAudioElement) {
  audio.onloadedmetadata = audio.ontimeupdate = audio.onerror = audio.onended = null
  audio.pause()
  URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  audio.load()
}

interface QuestionStimulusPanelProps {
  playbackId?: string
  audioOnly?: boolean
  maxAudioPlays?: number | null
  remainingAudioPlays?: number | null
  remainingPlays?: number | null
  maxPlays?: number | null
  audioObjectKey?: string | null
  items?: KioskQuestionItem[]
  activeItemId?: string | null
  submittedItemIds: ReadonlySet<string>
  submittedItemAnswers: Readonly<Record<string, string>>
  playingMedia: boolean
  interactionBusy: boolean
  audioBusy?: boolean
  onCommitMediaPlay?: (objectKey: string) => Promise<void>
  onPlayMedia?: (objectKey: string) => Promise<string | undefined | void>
  onPlayingChange?: (playing: boolean) => void
  onSelectItem?: (itemId: string) => void
}

export function QuestionStimulusPanel({ playbackId, onCommitMediaPlay, remainingAudioPlays, maxAudioPlays, remainingPlays = remainingAudioPlays, maxPlays = maxAudioPlays, audioOnly, audioObjectKey, items = [], activeItemId, submittedItemIds,
  submittedItemAnswers, interactionBusy, audioBusy = interactionBusy, onPlayMedia, onPlayingChange, onSelectItem }: QuestionStimulusPanelProps) {
  const t = useExamText()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const paused = useContext(PausedPlaybackContext)
  const playbackKey = playbackId && audioObjectKey ? JSON.stringify([playbackId, audioObjectKey]) : null
  const canResume = useRef(false)
  const aliveRef = useRef(true)
  const pendingRef = useRef(false)
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'ended'>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)
  const [audioError, setAudioError] = useState('')
  const changeRef = useRef(onPlayingChange)
  changeRef.current = onPlayingChange
  useEffect(() => {
    aliveRef.current = true
    const saved = playbackKey && paused?.get(playbackKey)
    if (saved && playbackKey) {
      paused?.delete(playbackKey)
      canResume.current = true
      bindAudio(saved)
      setElapsed(saved.currentTime)
      setDuration(Number.isFinite(saved.duration) ? saved.duration : 0)
      setState('paused')
    }
    return () => {
      aliveRef.current = false
      const audio = audioRef.current
      if (audio && canResume.current && playbackKey && paused && !audio.ended && !audio.error) {
        audio.pause()
        audio.onloadedmetadata = audio.ontimeupdate = audio.onerror = audio.onended = null
        paused.set(playbackKey, audio)
      } else if (audio) releaseAudio(audio)
      audioRef.current = null
      changeRef.current?.(false)
    }
  }, [paused, playbackKey])
  function bindAudio(audio: HTMLAudioElement) {
    audioRef.current = audio
    audio.onloadedmetadata = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0)
    audio.ontimeupdate = () => setElapsed(audio.currentTime)
    audio.onended = () => { setState('ended'); changeRef.current?.(false) }
    audio.onerror = () => {
      setState('ended')
      setAudioError(t('Không phát được âm thanh. Vui lòng báo Giám thị.', 'Audio playback failed. Please notify the proctor.'))
      changeRef.current?.(false)
    }
  }
  const formatTime = (value: number) => {
    const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
    return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
  }
  const toggleAudio = async () => {
    const existing = audioRef.current
    if (state === 'playing' && existing) {
      existing.pause()
      setState('paused')
      // Do not hand an unconfirmed play to another task or start a recording over it.
      if (!pendingRef.current) changeRef.current?.(false)
      return
    }
    if (pendingRef.current) return
    if (state === 'paused' && existing) {
      changeRef.current?.(true)
      try { await existing.play(); if (aliveRef.current) { setAudioError(''); setState('playing'); changeRef.current?.(true) } }
      catch { if (aliveRef.current) changeRef.current?.(false); if (aliveRef.current) setAudioError(t('Không thể tiếp tục phát âm thanh. Vui lòng báo Giám thị.', 'Unable to resume playback. Please notify the proctor.')) }
      return
    }
    if (!audioObjectKey || !onPlayMedia) return
    pendingRef.current = true
    setState('loading'); setAudioError(''); changeRef.current?.(true)
    try {
      const url = await onPlayMedia(audioObjectKey)
      if (!url) { if (aliveRef.current) setState('idle'); return }
      if (!aliveRef.current) { URL.revokeObjectURL(url); return }
      if (existing) releaseAudio(existing)
      canResume.current = false
      const audio = new Audio(url)
      bindAudio(audio)
      setElapsed(0); setDuration(0)
      try {
        if (maxPlays != null && maxPlays > 0 && !onCommitMediaPlay) throw new Error('Không thể xác nhận lượt nghe.')
        await onCommitMediaPlay?.(audioObjectKey)
      } catch (error) {
        if (!aliveRef.current || audioRef.current !== audio) return
        audio.pause()
        audio.currentTime = 0
        releaseAudio(audio)
        audioRef.current = null
        setElapsed(0)
        setState('idle')
        const failure = error as { status?: number; problem?: { errorCode?: string } } | null
        const code = failure?.status === 409 ? failure.problem?.errorCode : undefined
        setAudioError(code === 'SLOT_PREPARING'
          ? t('Đang trong thời gian chuẩn bị đọc ngữ liệu.', 'You can listen after the preparation time ends.')
          : code === 'AUDIO_PLAY_LIMIT_EXCEEDED'
            ? t('Bạn đã dùng hết lượt nghe cho câu hỏi này.', 'You have used all available plays for this question.')
            : t('Chưa thể phát âm thanh. Hãy thử lại hoặc báo Giám thị.', 'Audio is unavailable. Please try again or tell your proctor.'))
        return
      }
      if (!aliveRef.current || audioRef.current !== audio || audio.error) return
      canResume.current = true
      try {
        await audio.play()
        if (aliveRef.current && audioRef.current === audio && !audio.ended && !audio.error) setState('playing')
      } catch {
        if (aliveRef.current && audioRef.current === audio) {
          // Retry this authorized clip, even when its confirmation used the last play.
          audio.currentTime = 0
          setState('paused')
          setAudioError(t('Bấm tiếp tục để thử lại cùng lượt nghe.', 'Press resume to retry this play.'))
        }
      }
    } catch {
      if (aliveRef.current) { setState('ended'); setAudioError(t('Không phát được âm thanh. Vui lòng báo Giám thị.', 'Audio playback failed. Please notify the proctor.')) }
    } finally {
      pendingRef.current = false
      if (aliveRef.current && (!audioRef.current || audioRef.current.paused)) changeRef.current?.(false)
    }
  }
  const sortedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  const hasAudio = Boolean(audioObjectKey && onPlayMedia)
  if (!hasAudio && sortedItems.length === 0) return null

  return (
    <div className="v41-stimulus-panel">
      {hasAudio ? (
        <div className="exam-audio-player" aria-label={t('Âm thanh câu hỏi', 'Question audio')}>
          <button className="exam-audio-toggle" type="button" disabled={state === 'loading' || (remainingPlays === 0 && state !== 'playing' && state !== 'paused') || (audioBusy && state !== 'playing')}
            onClick={() => void toggleAudio()} aria-label={state === 'playing' ? t('Tạm dừng âm thanh', 'Pause audio') : state === 'paused' ? t('Tiếp tục âm thanh', 'Resume audio') : remainingPlays != null ? t(`Phát âm thanh (còn ${remainingPlays} lượt)`, `Play audio (${remainingPlays} left)`) : t('Nghe âm thanh', 'Play audio')}>
            {state === 'playing' ? <span aria-hidden="true">Ⅱ</span> : <span aria-hidden="true">▶</span>}
          </button>
          <div className="exam-audio-details">
            <strong>{state === 'loading' ? t('Đang chuẩn bị âm thanh…', 'Loading audio…') : state === 'playing' ? t('Đang phát âm thanh', 'Playing audio') : state === 'paused' ? t('Đã tạm dừng', 'Paused') : t('Âm thanh câu hỏi', 'Question audio')}</strong>
            <div className="exam-audio-timeline"><span>{formatTime(elapsed)}</span><div className="exam-audio-track" role="progressbar" aria-label={t('Tiến độ âm thanh', 'Playback progress')} aria-valuemin={0} aria-valuemax={Math.floor(duration)} aria-valuenow={Math.min(Math.floor(elapsed), Math.floor(duration))}><div style={{ width: `${duration > 0 ? Math.min(100, elapsed / duration * 100) : 0}%` }} /></div><span>{duration > 0 ? formatTime(duration) : '--:--'}</span></div>
            {remainingPlays != null && maxPlays != null && <small>{t(`Còn ${remainingPlays}/${maxPlays} lượt nghe`, `${remainingPlays}/${maxPlays} plays left`)}</small>}
          </div>
        </div>
      ) : null}
      {hasAudio && audioError ? <p className="exam-audio-message" role="alert">{audioError}</p> : null}
      {sortedItems.length > 0 ? (
        <div className="v41-item-list" aria-label={t('Các câu hỏi con', 'Questions')}>
          {sortedItems.map((item) => {
            const isSubmitted = submittedItemIds.has(item.id)
            const isActive = item.id === activeItemId && !isSubmitted
            const submittedAnswer = submittedItemAnswers[item.id]?.trim()
            return (
              <article key={item.id}
                className={`v41-item-card ${isActive ? 'is-active' : ''} ${isSubmitted ? 'is-submitted' : ''}`}
                aria-current={isActive ? 'step' : undefined}>
                <div className="v41-item-card-header">
                  <strong>{t('Câu', 'Question')} {item.orderIndex}</strong>
                  <span>{isSubmitted ? t('Đã lưu', 'Saved') : isActive ? t('Đang làm', 'In progress') : t('Chưa trả lời', 'Unanswered')}</span>
                </div>
                {!audioOnly && <p><TtsFormattedText text={item.promptText} /></p>}
                {isSubmitted ? (
                  <details className="v41-item-saved-answer">
                    <summary>{t('Xem câu trả lời đã lưu', 'View saved answer')}</summary>
                    <p aria-label={t(`Câu trả lời đã lưu cho câu ${item.orderIndex}`, `Saved answer for question ${item.orderIndex}`)}>
                      {submittedAnswer || t('Câu trả lời bằng giọng nói đã được lưu.', 'Your recording has been saved.')}
                    </p>
                  </details>
                ) : !isActive ? (
                  <button type="button" className="v41-item-select" disabled={interactionBusy}
                    onClick={() => onSelectItem?.(item.id)}>{t('Trả lời câu này', 'Answer this question')}</button>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
