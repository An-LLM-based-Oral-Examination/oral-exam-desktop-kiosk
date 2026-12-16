import { useEffect, useRef, useState } from 'react'
import type { KioskQuestionItem } from '../types/official-exam.types'
import { TtsFormattedText } from './TtsFormattedText'

interface QuestionStimulusPanelProps {
  audioOnly?: boolean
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
  onPlayMedia?: (objectKey: string) => Promise<string | undefined>
  onPlayingChange?: (playing: boolean) => void
  onSelectItem?: (itemId: string) => void
}

export function QuestionStimulusPanel({ remainingPlays, maxPlays, audioOnly, audioObjectKey, items = [], activeItemId, submittedItemIds,
  submittedItemAnswers, interactionBusy, audioBusy = interactionBusy, onPlayMedia, onPlayingChange, onSelectItem }: QuestionStimulusPanelProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)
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
    return () => {
      aliveRef.current = false
      const audio = audioRef.current
      if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() }
      audioRef.current = null
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
      changeRef.current?.(false)
    }
  }, [])
  const formatTime = (value: number) => {
    const seconds = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
    return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`
  }
  const toggleAudio = async () => {
    if (pendingRef.current) return
    const existing = audioRef.current
    if (state === 'playing' && existing) { existing.pause(); setState('paused'); changeRef.current?.(false); return }
    if (state === 'paused' && existing) {
      try { await existing.play(); if (aliveRef.current) { setState('playing'); changeRef.current?.(true) } }
      catch { if (aliveRef.current) setAudioError('Không thể tiếp tục phát âm thanh. Vui lòng báo Giám thị.') }
      return
    }
    if (!audioObjectKey || !onPlayMedia) return
    pendingRef.current = true
    setState('loading'); setAudioError(''); changeRef.current?.(true)
    try {
      const url = await onPlayMedia(audioObjectKey)
      if (!url) { if (aliveRef.current) setState('idle'); return }
      if (!aliveRef.current) { URL.revokeObjectURL(url); return }
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      urlRef.current = url
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onloadedmetadata = () => { if (aliveRef.current) setDuration(Number.isFinite(audio.duration) ? audio.duration : 0) }
      audio.ontimeupdate = () => { if (aliveRef.current) setElapsed(audio.currentTime) }
      audio.onended = () => { if (aliveRef.current) { setState('ended'); changeRef.current?.(false) } }
      audio.onerror = () => { if (aliveRef.current) { setState('ended'); setAudioError('Không phát được âm thanh. Vui lòng báo Giám thị.'); changeRef.current?.(false) } }
      setElapsed(0); setDuration(0)
      await audio.play()
      if (aliveRef.current) setState('playing')
    } catch {
      if (aliveRef.current) { setState('ended'); setAudioError('Không phát được âm thanh. Vui lòng báo Giám thị.') }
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
        <div className="exam-audio-player" aria-label="Âm thanh câu hỏi">
          <button className="exam-audio-toggle" type="button" disabled={state === 'loading' || (remainingPlays === 0 && state !== 'playing' && state !== 'paused') || (audioBusy && state !== 'playing')}
            onClick={() => void toggleAudio()} aria-label={state === 'playing' ? 'Tạm dừng âm thanh' : state === 'paused' ? 'Tiếp tục âm thanh' : 'Nghe âm thanh'}>
            {state === 'playing' ? <span aria-hidden="true">Ⅱ</span> : <span aria-hidden="true">▶</span>}
          </button>
          <div className="exam-audio-details">
            <strong>{state === 'loading' ? 'Đang chuẩn bị âm thanh…' : state === 'playing' ? 'Đang phát âm thanh' : state === 'paused' ? 'Đã tạm dừng' : 'Âm thanh câu hỏi'}</strong>
            <div className="exam-audio-timeline"><span>{formatTime(elapsed)}</span><div className="exam-audio-track" role="progressbar" aria-label="Tiến độ âm thanh" aria-valuemin={0} aria-valuemax={Math.floor(duration)} aria-valuenow={Math.min(Math.floor(elapsed), Math.floor(duration))}><div style={{ width: `${duration > 0 ? Math.min(100, elapsed / duration * 100) : 0}%` }} /></div><span>{duration > 0 ? formatTime(duration) : '--:--'}</span></div>
            {remainingPlays != null && maxPlays != null && <small>Còn {remainingPlays}/{maxPlays} lượt nghe</small>}
            {audioError ? <p role="alert">{audioError}</p> : null}
          </div>
        </div>
      ) : null}
      {sortedItems.length > 0 ? (
        <div className="v41-item-list" aria-label="Các câu hỏi con">
          {sortedItems.map((item) => {
            const isSubmitted = submittedItemIds.has(item.id)
            const isActive = item.id === activeItemId && !isSubmitted
            const submittedAnswer = submittedItemAnswers[item.id]?.trim()
            return (
              <article key={item.id}
                className={`v41-item-card ${isActive ? 'is-active' : ''} ${isSubmitted ? 'is-submitted' : ''}`}
                aria-current={isActive ? 'step' : undefined}>
                <div className="v41-item-card-header">
                  <strong>Câu {item.orderIndex}</strong>
                  <span>{isSubmitted ? 'Đã lưu' : isActive ? 'Đang làm' : 'Chưa trả lời'}</span>
                </div>
                {!audioOnly && <p><TtsFormattedText text={item.promptText} /></p>}
                {isSubmitted ? (
                  <details className="v41-item-saved-answer">
                    <summary>Xem câu trả lời đã lưu</summary>
                    <p aria-label={`Câu trả lời đã lưu cho câu ${item.orderIndex}`}>
                      {submittedAnswer || 'Câu trả lời bằng giọng nói đã được lưu.'}
                    </p>
                  </details>
                ) : !isActive ? (
                  <button type="button" className="v41-item-select" disabled={interactionBusy}
                    onClick={() => onSelectItem?.(item.id)}>Trả lời câu này</button>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
