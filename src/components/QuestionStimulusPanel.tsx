import { useEffect, useRef, useState } from 'react'
import type { KioskQuestionItem } from '../types/official-exam.types'
import { ExamIcon } from './ExamIcon'
import { TtsFormattedText } from './TtsFormattedText'

interface QuestionStimulusPanelProps {
  audioOnly?: boolean
  remainingPlays?: number | null
  maxPlays?: number | null
  audioObjectKey?: string | null
  audioPlayCount?: number
  maxAudioPlays?: number | null
  remainingAudioPlays?: number | null
  items?: KioskQuestionItem[]
  activeItemId?: string | null
  submittedItemIds: ReadonlySet<string>
  submittedItemAnswers: Readonly<Record<string, string>>
  playingMedia: boolean
  interactionBusy: boolean
  audioBusy?: boolean
  isAudioPromptOral?: boolean
  hideItemPromptByDefault?: boolean
  playingItemAudioId?: string | null
  itemAudioErrors?: Readonly<Record<string, string>>
  revealedFallbackItemIds?: ReadonlySet<string>
  onPlayMedia?: (objectKey: string) => Promise<string | undefined | void>
  onCommitMediaPlay?: (objectKey: string) => Promise<void>
  onPlayingChange?: (playing: boolean) => void
  onPlayItemAudio?: (item: KioskQuestionItem) => Promise<void>
  onRevealItemFallback?: (itemId: string) => void
  onSelectItem?: (itemId: string) => void
}

export function QuestionStimulusPanel({
  remainingPlays,
  maxPlays,
  audioOnly = false,
  audioObjectKey,
  audioPlayCount = 0,
  maxAudioPlays = null,
  remainingAudioPlays = null,
  items = [],
  activeItemId,
  submittedItemIds,
  submittedItemAnswers,
  playingMedia,
  interactionBusy,
  audioBusy = interactionBusy,
  isAudioPromptOral = false,
  hideItemPromptByDefault = false,
  playingItemAudioId = null,
  itemAudioErrors,
  revealedFallbackItemIds,
  onPlayMedia,
  onCommitMediaPlay,
  onPlayingChange,
  onPlayItemAudio,
  onRevealItemFallback,
  onSelectItem,
}: QuestionStimulusPanelProps) {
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
    const cleanupAudioInstance = (targetAudio: HTMLAudioElement | null, targetUrl: string | null) => {
      if (targetAudio) {
        targetAudio.onloadedmetadata = null
        targetAudio.ontimeupdate = null
        targetAudio.onended = null
        targetAudio.onerror = null
        targetAudio.pause()
        try {
          targetAudio.currentTime = 0
        } catch {
          // Ignore currentTime reset errors on unseekable streams.
        }
        targetAudio.removeAttribute('src')
        targetAudio.load()
        if (audioRef.current === targetAudio) audioRef.current = null
      }
      if (targetUrl) {
        URL.revokeObjectURL(targetUrl)
        if (urlRef.current === targetUrl) urlRef.current = null
      }
    }
    let activeAudio: HTMLAudioElement | null = null
    let activeUrl: string | null = null
    try {
      const url = await onPlayMedia(audioObjectKey)
      if (typeof url !== 'string' || !url) { if (aliveRef.current) setState('idle'); return }
      if (!aliveRef.current) { URL.revokeObjectURL(url); return }
      cleanupAudioInstance(audioRef.current, urlRef.current)
      activeUrl = url
      urlRef.current = url
      const audio = new Audio(url)
      activeAudio = audio
      audioRef.current = audio
      audio.onloadedmetadata = () => { if (aliveRef.current) setDuration(Number.isFinite(audio.duration) ? audio.duration : 0) }
      audio.ontimeupdate = () => { if (aliveRef.current) setElapsed(audio.currentTime) }
      audio.onended = () => { if (aliveRef.current) { setState('ended'); changeRef.current?.(false) } }
      audio.onerror = () => { if (aliveRef.current) { setState('ended'); setAudioError('Không phát được âm thanh. Vui lòng báo Giám thị.'); changeRef.current?.(false) } }
      setElapsed(0); setDuration(0)
      await audio.play()
      if (!aliveRef.current) {
        cleanupAudioInstance(audio, url)
        return
      }
      if (onCommitMediaPlay) {
        try {
          await onCommitMediaPlay(audioObjectKey)
        } catch (commitError) {
          cleanupAudioInstance(audio, url)
          if (aliveRef.current) {
            setElapsed(0)
            setDuration(0)
            setState('idle')
            if (!(commitError instanceof Error && commitError.name === 'AbortError')) {
              setAudioError(
                commitError instanceof Error && commitError.message.trim()
                  ? commitError.message
                  : 'Không thể xác nhận lượt nghe với máy chủ. Vui lòng thử lại hoặc báo Giám thị.',
              )
            }
            changeRef.current?.(false)
          }
          return
        }
      }
      if (!aliveRef.current) {
        cleanupAudioInstance(audio, url)
        return
      }
      setState('playing')
    } catch (playError) {
      cleanupAudioInstance(activeAudio, activeUrl)
      if (aliveRef.current) {
        setElapsed(0)
        setDuration(0)
        setState('idle')
        setAudioError(
          playError instanceof Error && playError.name === 'NotAllowedError'
            ? 'Trình duyệt hoặc hệ thống chưa cho phép phát âm thanh. Vui lòng nhấn phát lại (lượt nghe chưa bị trừ).'
            : playError instanceof Error && playError.message.trim()
              ? playError.message
              : 'Không phát được âm thanh. Vui lòng báo Giám thị.',
        )
      }
    } finally {
      pendingRef.current = false
      if (aliveRef.current && (!audioRef.current || audioRef.current.paused)) changeRef.current?.(false)
    }
  }
  const sortedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  const hasAudio = Boolean(audioObjectKey && onPlayMedia)
  if (!hasAudio && sortedItems.length === 0) return null

  const effectiveMaxPlays = maxPlays ?? maxAudioPlays ?? null
  const hasPlayLimit = typeof effectiveMaxPlays === 'number' && Number.isFinite(effectiveMaxPlays)
  const safeRemaining = hasPlayLimit
    ? Math.max(0, remainingPlays ?? remainingAudioPlays ?? effectiveMaxPlays - Math.max(0, audioPlayCount))
    : null
  const safePlayCount = hasPlayLimit
    ? (audioPlayCount > 0 ? audioPlayCount : Math.max(0, effectiveMaxPlays - (safeRemaining ?? 0)))
    : Math.max(0, audioPlayCount)
  const isPlayExhausted = hasPlayLimit && safeRemaining !== null && safeRemaining <= 0

  const audioButtonLabel = playingMedia || state === 'loading'
    ? 'Đang phát…'
    : isPlayExhausted
      ? 'Đã hết lượt nghe'
      : hasPlayLimit
        ? `Phát âm thanh (còn ${safeRemaining} lượt)`
        : 'Nghe âm thanh'

  return (
    <div className="v41-stimulus-panel">
      {hasAudio ? (
        <div className="exam-audio-player" aria-label="Âm thanh câu hỏi">
          <button
            className="exam-audio-toggle"
            type="button"
            disabled={
              state === 'loading' ||
              (isPlayExhausted && state !== 'playing' && state !== 'paused') ||
              (audioBusy && state !== 'playing') ||
              playingItemAudioId !== null
            }
            onClick={() => void toggleAudio()}
            aria-label={state === 'playing' ? 'Tạm dừng âm thanh' : state === 'paused' ? 'Tiếp tục âm thanh' : audioButtonLabel}
          >
            {state === 'playing' ? <span aria-hidden="true">Ⅱ</span> : <span aria-hidden="true">▶</span>}
            <span className="exam-sr-only">
              {state === 'playing' ? 'Tạm dừng' : state === 'paused' ? 'Tiếp tục' : audioButtonLabel}
            </span>
          </button>
          <div className="exam-audio-details">
            <strong>
              {state === 'loading'
                ? 'Đang chuẩn bị âm thanh…'
                : state === 'playing'
                  ? 'Đang phát âm thanh'
                  : state === 'paused'
                    ? 'Đã tạm dừng'
                    : hasPlayLimit
                      ? audioButtonLabel
                      : 'Âm thanh câu hỏi'}
            </strong>
            <div className="exam-audio-timeline"><span>{formatTime(elapsed)}</span><div className="exam-audio-track" role="progressbar" aria-label="Tiến độ âm thanh" aria-valuemin={0} aria-valuemax={Math.floor(duration)} aria-valuenow={Math.min(Math.floor(elapsed), Math.floor(duration))}><div style={{ width: `${duration > 0 ? Math.min(100, elapsed / duration * 100) : 0}%` }} /></div><span>{duration > 0 ? formatTime(duration) : '--:--'}</span></div>
            {hasPlayLimit ? (
              <small className="v41-audio-play-counter" role="status">
                Còn {safeRemaining}/{effectiveMaxPlays} lượt nghe · Đã nghe {safePlayCount} / {effectiveMaxPlays} lượt
              </small>
            ) : null}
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
            const itemAudioError = itemAudioErrors?.[item.id] ?? ''
            const isFallbackRevealed = Boolean(revealedFallbackItemIds?.has(item.id))
            const isPromptHidden = Boolean((audioOnly || hideItemPromptByDefault) && !isFallbackRevealed)
            const showItemAudioControl = Boolean(
              onPlayItemAudio && (isAudioPromptOral || item.promptTtsAudioKey),
            )
            const isThisItemPlaying = playingItemAudioId === item.id

            return (
              <article
                key={item.id}
                className={`v41-item-card ${isActive ? 'is-active' : ''} ${isSubmitted ? 'is-submitted' : ''}`}
                aria-current={isActive ? 'step' : undefined}
              >
                <div className="v41-item-card-header">
                  <strong>Câu {item.orderIndex}</strong>
                  <span>{isSubmitted ? 'Đã lưu' : isActive ? 'Đang làm' : 'Chưa trả lời'}</span>
                </div>
                {!isPromptHidden ? (
                  <>
                    {(audioOnly || hideItemPromptByDefault) && isFallbackRevealed ? (
                      <span className="v41-item-fallback-badge">Văn bản dự phòng</span>
                    ) : null}
                    <p><TtsFormattedText text={item.promptText} /></p>
                  </>
                ) : (
                  <p className="v41-item-audio-hidden-hint">
                    Câu hỏi âm thanh — nhấn nút bên dưới để nghe nội dung câu hỏi.
                  </p>
                )}
                {showItemAudioControl ? (
                  <div className="v41-item-audio-controls">
                    <button
                      type="button"
                      className="btn btn-secondary v41-item-audio-btn"
                      disabled={audioBusy || interactionBusy || playingMedia || playingItemAudioId !== null}
                      onClick={() => void onPlayItemAudio?.(item)?.catch(() => undefined)}
                    >
                      <ExamIcon name="headphones" size={18} />{' '}
                      {isThisItemPlaying ? 'Đang phát…' : 'Nghe câu hỏi âm thanh'}
                    </button>
                    {itemAudioError ? (
                      <div className="v41-item-audio-error-box" role="alert">
                        <p className="v41-item-audio-error">{itemAudioError}</p>
                        {isPromptHidden && !audioOnly && !isAudioPromptOral && item.promptText.trim() && onRevealItemFallback ? (
                          <button
                            type="button"
                            className="btn btn-ghost v41-item-fallback-btn"
                            onClick={() => onRevealItemFallback(item.id)}
                          >
                            Hiện văn bản dự phòng do lỗi phát âm thanh
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {isSubmitted ? (
                  <details className="v41-item-saved-answer">
                    <summary>Xem câu trả lời đã lưu</summary>
                    <p aria-label={`Câu trả lời đã lưu cho câu ${item.orderIndex}`}>
                      {submittedAnswer || 'Câu trả lời bằng giọng nói đã được lưu.'}
                    </p>
                  </details>
                ) : !isActive ? (
                  <button
                    type="button"
                    className="v41-item-select"
                    disabled={interactionBusy}
                    onClick={() => onSelectItem?.(item.id)}
                  >
                    Trả lời câu này
                  </button>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
