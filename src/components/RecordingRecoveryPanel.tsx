import { useEffect, useState } from 'react'
import type { RecordingEvidenceSummary } from '../types/recording-evidence.types'
import { decodeRecoveredAudio, type RecoveredAudio } from '../services/recording-recovery'

interface Props {
  summary: RecordingEvidenceSummary
  singleWord?: boolean
  en: boolean
  allowPlayback: boolean
  approvedId?: string
  remaining: number
  onUse: (result: RecoveredAudio) => void
  onRecord: (grant?: string) => void
}

export function RecordingRecoveryPanel({
  summary,
  singleWord,
  en,
  allowPlayback,
  remaining,
  approvedId,
  onUse,
  onRecord,
}: Props) {
  const [decoded, setDecoded] = useState<RecoveredAudio | null>()
  const [url, setUrl] = useState('')
  const grant = approvedId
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

  const t = (vi: string, english: string) => en ? english : vi
  return <aside role="region" aria-label={t('Khôi phục ghi âm', 'Recording recovery')} className="recording-recovery-panel">
    <strong>{summary.state === 'STOPPED' ? t('Bản ghi chưa gửi', 'Unsent recording') : t('Ghi âm bị gián đoạn', 'Recording interrupted')}</strong>
    {url && <audio style={{ width: '100%' }} controls controlsList="nodownload" src={url} />}
    {decoded === undefined ? <span>{t('Đang kiểm tra…', 'Checking audio…')}</span> : decoded ?
      <button type="button" className="btn btn-primary" onClick={() => onUse(decoded)}>{t('Dùng bản ghi này', 'Use recording')}</button> :
      <span>{t('Không thể sử dụng đoạn đã lưu.', 'The saved audio is unusable.')}</span>}
    {(remaining > 0 || grant) ?
      <button type="button" className={decoded ? 'btn btn-secondary' : 'btn btn-primary'} onClick={() => onRecord(grant)}>
        {grant ? t('Dùng lượt được cấp', 'Use approved attempt') : t('Dùng lượt tiếp theo', 'Use next attempt')}
      </button> :
      <span>{t('Hết lượt ghi âm. Nếu gặp sự cố, vui lòng báo Giám thị.', 'No recording attempts left. If there was a problem, notify your proctor.')}</span>}
  </aside>
}
