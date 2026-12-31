import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../services/api'
import { ApiProblemError } from '../services/api'
import type { useRoleplaySession } from '../hooks/useRoleplaySession'
import { playbackDecision } from '../services/roleplay-journal'
import { useExamText } from '../i18n/exam'
import type { ActiveFollowUpState } from '../types/kiosk.types'
import type { RoleplayResponseMode } from '../types/official-exam.types'
import { captionAt, VoiceGate, WAIT_FOR_REPLY_MS } from '../utils/roleplay-turn'
import { ExamIcon } from './ExamIcon'

// Two TTS attempts, storage and download start only after the text has arrived.
const DUAL_AUDIO_WAIT_MS = 21_000

export interface DialogueActions {
  dialogueApi?: Pick<ApiClient, 'roleplayAudio' | 'roleplayPlayback'>
  onVoiceStart?: (delayed: MediaStream) => Promise<boolean>
  onVoiceEnd?: () => void
  onFinishConversation?: () => Promise<void>
  onRetryConversation?: () => void
  onAudioSettled?: (submissionId: string) => void
  noiseFloor?: number
}

type Props = DialogueActions & {
  ticketId: string; questionId: string; mode: RoleplayResponseMode; role: string
  session?: ReturnType<typeof useRoleplaySession>; reply: ActiveFollowUpState | null
  stream?: MediaStream | null; online: boolean; recording: boolean; disabled: boolean
  finished?: boolean; expired: boolean
}

export function TimedRoleplay(props: Props) {
  const { role, ticketId, mode, questionId, session, reply, online, stream, disabled, recording, expired, dialogueApi: api } = props
  const t = useExamText()
  const latest = useRef(props)
  latest.current = props
  const [started, setStarted] = useState(false)
  const [paused, setPaused] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const [speech, setSpeech] = useState(false)
  const [silence, setSilence] = useState(0)
  const [level, setLevel] = useState(0)
  const [text, setText] = useState('')
  const [heard, setHeard] = useState('')
  const [playing, setPlaying] = useState(false)
  const [replay, setReplay] = useState(false)
  const [failed, setFailed] = useState(false)
  const audioCache = useRef<{ id: string; clip: AudioBuffer } | null>(null)
  const id = reply?.parentSubmissionId
  const phase = session?.phase
  const finished = props.finished || phase === 'complete'
  const unavailable = phase === 'review' || phase === 'unavailable'
  const attempts = session?.failedReply?.retryAttempts
  const canRetry = !!props.onRetryConversation && (attempts === 0 || attempts === 1)
  const waiting = !!session?.waiting
  const locked = !!session?.isOpen(questionId)
  const active = started && !paused && !expired && !finished && !confirming && !waiting && !unavailable && !saving && (!disabled || recording)
  const needsReply = !!id && (heard !== id || replay)
  const listening = active && !needsReply && !playing && (online || recording || speech)
  const prompt = mode === 'AUDIO_ONLY' ? '' : reply?.prompt ?? ''
  const dialog = useRef<HTMLDialogElement>(null)
  // The entire clip is already decoded, so a network loss must not interrupt
  // playback. Reconcile a lost completion acknowledgement on reconnect.
  useEffect(() => {
    if (!online || !id || !api || mode === 'TEXT_ONLY' || expired || finished) return
    let current = true
    void playbackDecision(ticketId, id).then(async state => {
      if (!current || state !== 'completed') return
      // Approved recovery can reset an interrupted PLAYING acknowledgement.
      // Restore the sequence without requesting or playing the audio again.
      if (reply?.roleplayPlaybackState === 'NOT_PLAYED') {
        await api.roleplayPlayback(ticketId, id, 'PLAYING')
        if (!current) return
      }
      if (reply?.roleplayPlaybackState !== 'COMPLETED') {
        await api.roleplayPlayback(ticketId, id, 'COMPLETED')
      }
      if (current) await playbackDecision(ticketId, id, 'received')
    }).catch(() => undefined)
    return () => { current = false }
  }, [ticketId, id, api, online, mode, expired, finished, reply?.roleplayPlaybackState])
  useEffect(() => {
    if (confirming && !expired) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirming, expired])

  // The V3 recorder receives a delayed stream. Analyser frames stay live so
  // the 400ms headroom includes onset detection and local manifest creation.
  useEffect(() => {
    if (!listening || !stream) return
    const gate = new VoiceGate(latest.current.noiseFloor)
    let ctx: AudioContext | undefined
    let feed: MediaStreamAudioDestinationNode | undefined
    let frame = 0
    let cancelled = false
    let sent = false
    let opened: Promise<boolean> | undefined
    const failedToStart = () => {
      if (!cancelled) { setError(true); setSpeech(false); setPaused(true) }
    }
    try {
      ctx = new AudioContext()
      const mic = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      mic.connect(analyser)
      const delay = ctx.createDelay(1)
      delay.delayTime.value = 0.4
      feed = ctx.createMediaStreamDestination()
      mic.connect(delay).connect(feed)
      const samples = new Float32Array(analyser.fftSize)
      const tick = (now: number) => {
        if (cancelled || sent) return
        analyser.getFloatTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((total, value) => total + value * value, 0) / samples.length)
        const state = gate.sample(rms, now)
        setLevel(Math.min(1, rms * 10))
        setSilence(state.silence)
        if (state.start && feed && !opened && latest.current.online) {
          setSpeech(true)
          setText('')
          opened = latest.current.onVoiceStart?.(feed.stream) ?? Promise.resolve(false)
          void opened.then(ok => { if (!ok) failedToStart() }, failedToStart)
        }
        if (state.stop && opened) {
          sent = true
          void opened.then(ok => { if (!cancelled && ok) latest.current.onVoiceEnd?.() }, failedToStart)
        } else frame = requestAnimationFrame(tick)
      }
      void ctx.resume().then(() => { if (!cancelled) frame = requestAnimationFrame(tick) }, failedToStart)
    } catch { failedToStart() }
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      if (latest.current.expired && !sent && opened && latest.current.recording) latest.current.onVoiceEnd?.()
      feed?.stream.getTracks().forEach(track => track.stop())
      void ctx?.close().catch(() => undefined)
      setSpeech(false)
      setSilence(0)
      setLevel(0)
    }
  }, [listening, stream, id])

  useEffect(() => {
    if (!active || !needsReply || !id || !api || !reply || failed) return
    const ac = new AbortController()
    const deadline = Date.now() + DUAL_AUDIO_WAIT_MS
    const allowTextFallback = mode === 'AUDIO_AND_TEXT' && !replay
    let fallbackTimer: number | undefined
    let ctx: AudioContext | undefined
    let player: AudioBufferSourceNode | undefined
    let frame = 0
    const live = () => !ac.signal.aborted && !latest.current.expired && !latest.current.finished
    const mark = (value: 'playing' | 'listening' | 'unavailable') =>
      latest.current.session?.mark(questionId, reply.followUpIndex, value)
    const done = () => {
      if (!live()) return
      window.clearTimeout(fallbackTimer)
      setText(prompt)
      setHeard(id)
      setReplay(false)
      setPlaying(false)
      mark('listening')
    }
    // Fetch, decode and PLAYING share one deadline per reply. A delayed AI
    // response must not skip synthesis or start audio over a later turn.
    const useText = () => {
      if (!live()) return
      audioCache.current = null
      // This reply was read, never heard. Preserve that choice across remounts
      // without reporting a fictitious COMPLETED acknowledgement to the server.
      if (allowTextFallback && reply.roleplayPlaybackState !== 'COMPLETED') {
        void playbackDecision(ticketId, id, 'text-only').catch(() => undefined)
      }
      done()
      ac.abort()
    }
    const notifyCompleted = async () => {
      await playbackDecision(ticketId, id, 'completed')
      await api.roleplayPlayback(ticketId, id, 'COMPLETED')
      await playbackDecision(ticketId, id, 'received')
    }
    const play = async () => {
      if (mode === 'TEXT_ONLY') { done(); return }
      if (!replay && (reply.roleplayPlaybackState === 'COMPLETED' || await playbackDecision(ticketId, id))) {
        done()
        return
      }
      if (!live()) return
      if (allowTextFallback && Date.now() >= deadline) { useText(); return }
      ctx = new AudioContext()
      await ctx.resume()
      if (!live()) return
      let clip = audioCache.current?.id === id ? audioCache.current.clip : undefined
      if (!clip) {
        const signal = mode === 'AUDIO_ONLY' ? AbortSignal.any([ac.signal, AbortSignal.timeout(WAIT_FOR_REPLY_MS)]) : ac.signal
        const file = await api.roleplayAudio(ticketId, id, signal).catch(async error => {
          const transient = error instanceof TypeError || (error instanceof ApiProblemError &&
            [0, 408, 429, 500, 502, 503, 504].includes(error.status))
          if (!transient || signal.aborted || !live()) throw error
          return api.roleplayAudio(ticketId, id, signal)
        }).finally(() => {
          if (live() && allowTextFallback) latest.current.onAudioSettled?.(id)
        })
        if (!live()) return
        if (file.playbackState === 'COMPLETED' && !replay) { done(); return }
        const bytes = Uint8Array.from(atob(file.audioBase64), c => c.charCodeAt(0))
        clip = await ctx.decodeAudioData(bytes.buffer)
        if (!live() || signal.aborted) throw new Error('Expired audio request')
        audioCache.current = { id, clip }
      }
      if (!live()) return
      if (allowTextFallback && Date.now() >= deadline) { useText(); return }
      if (!replay) await api.roleplayPlayback(ticketId, id, 'PLAYING', ac.signal)
      if (!live()) return
      if (allowTextFallback && Date.now() >= deadline) { useText(); return }
      player = ctx.createBufferSource()
      player.buffer = clip
      const meter = ctx.createAnalyser()
      player.connect(meter).connect(ctx.destination)
      const samples = new Float32Array(meter.fftSize)
      const duration = clip.duration
      const start = ctx.currentTime
      const tick = () => {
        if (!live() || !ctx) return
        meter.getFloatTimeDomainData(samples)
        setLevel(Math.min(1, Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length) * 10))
        if (!replay && prompt) setText(captionAt(prompt, (ctx.currentTime - start) / duration))
        frame = requestAnimationFrame(tick)
      }
      player.onended = () => {
        if (!live()) return
        cancelAnimationFrame(frame)
        if (!replay) void notifyCompleted().catch(() => undefined)
        done()
      }
      player.start()
      window.clearTimeout(fallbackTimer)
      mark('playing')
      setPlaying(true)
      tick()
    }
    if (allowTextFallback) fallbackTimer = window.setTimeout(useText, Math.max(0, deadline - Date.now()))
    void play().catch(error => {
      if (!live()) return
      const denied = error instanceof ApiProblemError && [401, 403, 409].includes(error.status) &&
        ![error.message, error.problem.errorCode].some(value => value?.includes('ROLEPLAY_AUDIO_UNAVAILABLE'))
      if (mode === 'AUDIO_AND_TEXT' && !denied) useText()
      else { setFailed(true); setPlaying(false); mark('unavailable') }
    })
    return () => {
      window.clearTimeout(fallbackTimer)
      ac.abort()
      cancelAnimationFrame(frame)
      if (player) { player.onended = null; player.stop() }
      void ctx?.close().catch(() => undefined)
    }
  }, [active, needsReply, id, mode, replay, failed, api, ticketId, questionId, prompt])

  if (finished || expired) return <div className="practice-complete-card" role="status">
    <ExamIcon name="check" /> {t('Hội thoại đã kết thúc', 'Conversation completed')}
  </div>
  const canFinish = (started || locked) && !speech && !recording && !playing && !disabled && !saving
  const canReplay = mode === 'AUDIO_AND_TEXT' && id && heard === id && audioCache.current?.id === id && listening && !speech
  const thinking = online && !playing && !paused && !confirming && !saving && !failed && !error &&
    !unavailable && !session?.interrupted && (waiting || (active && needsReply && !replay))
  const status = playing ? t('Đang nói', 'Speaking') : thinking
    ? t('Đang suy nghĩ', 'Thinking') : paused ? t('Đã tạm dừng', 'Paused')
    : !online && !speech ? t('Đang chờ kết nối', 'Waiting for connection')
    : listening ? t('Đang lắng nghe', 'Listening') : t('Hội thoại', 'Conversation')
  return <section className="timed-dialogue" aria-label={t('Hội thoại', 'Conversation')}>
    <strong>{role}</strong>
    {!started && !locked ? <p>{t(
      'Bạn nói trước. Im lặng 3 giây để gửi mỗi lượt, sau đó chờ AI trả lời. Khi đã nói, hãy kết thúc hội thoại trước khi đổi bài.',
      'You speak first. Your turn ends automatically after 3 seconds of silence. Wait for the AI to finish before speaking. Finish the conversation before switching tasks.')}{' '}
      {mode === 'AUDIO_ONLY' ? t('Mỗi câu chỉ phát một lần. Bạn có thể nói để hỏi lại.', 'You can hear each response only once. You may ask the AI to repeat it.')
        : mode === 'AUDIO_AND_TEXT' ? t('Bạn có thể đọc và nghe phản hồi của AI.', "You can read and listen to the AI's responses.")
        : t('Phản hồi hiển thị bằng chữ.', 'The AI will respond in text.')}</p> : null}
    {text && mode !== 'AUDIO_ONLY' && <p className="role-turn">{text}</p>}
    <div className="dialogue-indicator" role="status">
      {thinking ? <span className="dialogue-thinking" aria-hidden="true"><i /><i /><i /></span>
        : speech && silence > 0.04 ? <span className="dialogue-ring" style={{ background: `conic-gradient(#1966c7 ${silence * 360}deg, #deebfa 0deg)` }} />
        : <span className="dialogue-level" aria-hidden>{[0.4, 0.7, 1, 0.7, 0.4].map((factor, i) =>
          <i key={i} style={{ height: 5 + 42 * factor * level }} />)}</span>}
      {status}
    </div>
    {unavailable && !failed && <p role="status">{canRetry
      ? t('Câu trả lời đã được lưu. Hãy thử lại để nhận phản hồi.', 'Your answer is saved. Try again to get a response.')
      : attempts === 2
        ? t('Câu trả lời đã được lưu. Bạn có thể kết thúc hội thoại để tiếp tục làm bài.',
          'Your answer is saved. You can finish the conversation and continue your exam.')
        : t('Hãy kết thúc hội thoại để chuyển bài.', 'Finish the conversation to switch tasks.')}</p>}
    {waiting && session?.interrupted && <p role="status">{session.longWait
      ? t('Bạn có thể tiếp tục chờ hoặc kết thúc hội thoại.', 'You can keep waiting or finish the conversation.')
      : t('Phản hồi đang mất nhiều thời gian hơn bình thường.', 'The reply is taking longer than usual.')}</p>}
    {error && <p role="alert">{t('Không thể tiếp tục. Vui lòng thử lại.', 'Unable to continue. Please retry.')}</p>}
    <div className="dialogue-actions">
      {canRetry ? <button type="button" className="practice-primary-btn" disabled={!online || disabled || saving || confirming || recording} onClick={() => {
        setStarted(true); setPaused(false); setError(false); props.onRetryConversation?.()
      }}>{t('Thử lại', 'Try again')}</button> :
      failed ? <button type="button" className="btn btn-secondary" disabled={!online || disabled} onClick={() => {
        setFailed(false); session?.mark(questionId, reply?.followUpIndex ?? 0, 'ready')
      }}>{t('Thử lại', 'Retry')}</button> :
        !started && !waiting && !unavailable || paused ? <button type="button" className="practice-primary-btn" disabled={!online || disabled || !stream}
          onClick={() => { setStarted(true); setPaused(false); setError(false) }}>
          {locked || paused ? t('Tiếp tục hội thoại', 'Resume conversation') : t('Bắt đầu hội thoại', 'Start conversation')}</button>
        : listening && !speech && <button type="button" className="btn btn-secondary" onClick={() => setPaused(true)}>{t('Tạm dừng', 'Pause')}</button>}
      {canReplay && <button type="button" className="btn btn-secondary" onClick={() => setReplay(true)}>{t('Nghe lại', 'Replay')}</button>}
      {canFinish && <button type="button" className="btn btn-secondary" onClick={() => setConfirming(true)}>{t('Kết thúc hội thoại', 'Finish conversation')}</button>}
    </div>
    <dialog ref={dialog} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} className="section-modal" aria-label={t('Kết thúc hội thoại?', 'Finish conversation?')} onCancel={() => setConfirming(false)}>
      <h2>{t('Kết thúc hội thoại?', 'Finish conversation?')}</h2>
      <p>{locked
        ? t('Sau khi kết thúc, bạn không thể quay lại hoặc ghi thêm câu trả lời. Các câu đã ghi sẽ được giữ lại.',
          'Once you finish, you cannot return to this conversation or record any further answers. Your recorded answers will be kept.')
        : t('Bạn chưa ghi câu trả lời nào. Nếu kết thúc bây giờ, bài này sẽ được nộp trống.',
          "You haven't recorded any answers yet. If you finish now, this task will be submitted without an answer.")}</p>
      <div className="section-modal-actions">
        <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => setConfirming(false)}>{t('Hủy', 'Cancel')}</button>
        <button type="button" className="section-advance-btn" disabled={!canFinish} onClick={async () => {
          setSaving(true)
          try { await props.onFinishConversation?.() } catch { setError(true) }
          finally { setSaving(false); setConfirming(false) }
        }}>{t('Kết thúc hội thoại', 'Finish conversation')}</button>
      </div>
    </dialog>
  </section>
}
