import { useEffect, useState } from 'react'
import type { RecordingEvidenceSummary } from '../types/recording-evidence.types'
import type { RecoveryReport } from '../services/api'
import { decodeRecoveredAudio, type RecoveredAudio } from '../services/recording-recovery'

interface Props {
  summary: RecordingEvidenceSummary
  singleWord?: boolean
  en: boolean
  allowPlayback: boolean
  approvedId?: string
  sessionControlled?: boolean
  remaining: number
  report: () => Promise<RecoveryReport>
  onUse: (result: RecoveredAudio) => void
  onRecord: (grant?: string) => void
}

export function RecordingRecoveryPanel({ summary, singleWord, en, allowPlayback, remaining, approvedId, sessionControlled, report, onUse, onRecord }: Props) {
  const [decoded, setDecoded] = useState<RecoveredAudio | null>()
  const [url, setUrl] = useState('')
  const [legacyGrant, setGrant] = useState<string>()
  const grant = approvedId ?? legacyGrant
  const [status, setStatus] = useState<'idle' | 'sending' | 'waiting' | 'offline'>('idle')
  const { captureId } = summary.metadata
  useEffect(() => {
    let active = true
    let objectUrl = ''
    void decodeRecoveredAudio(summary, singleWord).then(audio => {
      if (!active) return
      setDecoded(audio)
      if (audio && allowPlayback) {
        objectUrl = URL.createObjectURL(audio.audio)
        setUrl(objectUrl)
      }
    }).catch(() => { if (active) setDecoded(null) })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [captureId, allowPlayback, singleWord])

  async function requestHelp() {
    setStatus('sending')
    try {
      const response = await report()
      const granted = response.incidents.find(i => i.captureId === captureId && i.status === 'RECORDING_GRANTED' && i.canUseGrant !== false)
      setGrant(granted?.id)
      setStatus('waiting')
    } catch { setStatus('offline') }
  }

  const t = (vi: string, english: string) => en ? english : vi
  return <aside role="region" style={{
    position: 'fixed', right: '2vw', bottom: '6rem', zIndex: 40, padding: '1rem',
    width: 'min(25rem, 90vw)', background: 'white', color: '#142d52', border: '1px solid #87abe6',
    borderRadius: '1rem', boxShadow: '0 6px 28px #16356225', display: 'grid', gap: '.65rem',
  }}>
    <strong>{summary.state === 'STOPPED' ? t('Bản ghi chưa gửi', 'Unsent recording') : t('Ghi âm bị gián đoạn', 'Recording interrupted')}</strong>
    {url && <audio style={{ width: '100%' }} controls controlsList="nodownload" src={url} />}
    {decoded === undefined ? t('Đang kiểm tra…', 'Checking audio…') : decoded ?
      <button type="button" onClick={() => onUse(decoded)}>{t('Dùng bản ghi này', 'Use recording')}</button> :
      t('Không thể sử dụng đoạn đã lưu.', 'The saved audio is unusable.')}
    {(remaining > 0 || grant) ?
      <button type="button" onClick={() => onRecord(grant)}>{grant ? t('Dùng lượt được cấp', 'Use approved attempt') :
        t('Dùng lượt tiếp theo', 'Use next attempt')}</button> :
      sessionControlled ? <span>{t('Hết lượt ghi âm.', 'No recording attempts left.')}</span> :
      <button type="button" disabled={status === 'sending'} onClick={() => void requestHelp()}>
        {status === 'waiting' ? t('Chờ giám thị · Kiểm tra lại', 'Waiting for proctor · Check again') :
          status === 'offline' ? t('Chưa gửi được · Thử lại', 'Not sent · Retry') : t('Yêu cầu giám thị hỗ trợ', 'Request proctor help')}
      </button>}
  </aside>
}
