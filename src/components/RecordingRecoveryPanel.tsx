import { useEffect, useState } from 'react'
import type { RecordingEvidenceSummary } from '../types/recording-evidence.types'
import type { RecoveryReport } from '../services/api'
import { decodeRecoveredAudio, type RecoveredAudio } from '../services/recording-recovery'
import { restoredGrant } from '../services/session-resume'

interface Props {
  summary: RecordingEvidenceSummary
  singleWord?: boolean
  en: boolean
  allowPlayback: boolean
  approvedId?: string
  closedWithoutGrant?: boolean
  sessionControlled?: boolean
  remaining: number
  report: () => Promise<RecoveryReport>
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
  closedWithoutGrant = false,
  sessionControlled,
  report,
  onUse,
  onRecord,
}: Props) {
  const [decoded, setDecoded] = useState<RecoveredAudio | null>()
  const [url, setUrl] = useState('')
  const [legacyGrant, setGrant] = useState<string>()
  const grant = approvedId ?? legacyGrant
  const [status, setStatus] = useState<'idle' | 'sending' | 'waiting' | 'closed' | 'offline'>('idle')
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
      const grantedId = restoredGrant(response, summary) ?? response.incidents.find(
        i =>
          i.captureId === captureId &&
          (i.kind === 'RECORDING_INTERRUPTED' || i.kind === 'RECORDING_REFUND') &&
          i.status === 'RECORDING_GRANTED' &&
          i.canUseGrant !== false,
      )?.id
      if (grantedId) {
        setGrant(grantedId)
        setStatus('idle')
        return
      }
      const isClosed = response.incidents.some(
        i =>
          i.captureId === captureId &&
          (i.kind === 'RECORDING_INTERRUPTED' || i.kind === 'RECORDING_REFUND') &&
          (i.status === 'RESOLVED' || i.status === 'DENIED') &&
          i.canUseGrant !== true,
      )
      setStatus(isClosed ? 'closed' : 'waiting')
    } catch { setStatus('offline') }
  }

  const t = (vi: string, english: string) => en ? english : vi
  const isClosedWithoutGrant = closedWithoutGrant || status === 'closed'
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
      sessionControlled ? <span>{t('Hết lượt ghi âm.', 'No recording attempts left.')}</span> :
      isClosedWithoutGrant ? (
        <p className="recording-recovery-closed" role="status">
          {t(
            'Yêu cầu hỗ trợ ghi âm đã được xử lý không cấp thêm lượt. Vui lòng dùng bản ghi đã lưu (nếu khả dụng) hoặc báo Giám thị.',
            'Recording recovery request was closed without an additional attempt. Use the saved recording if available or notify your proctor.',
          )}
        </p>
      ) : (
        <button type="button" className="btn btn-secondary" disabled={status === 'sending'} onClick={() => void requestHelp()}>
          {status === 'waiting' ? t('Chờ giám thị · Kiểm tra lại', 'Waiting for proctor · Check again') :
            status === 'offline' ? t('Chưa gửi được · Thử lại', 'Not sent · Retry') : t('Yêu cầu giám thị hỗ trợ', 'Request proctor help')}
        </button>
      )}
  </aside>
}
