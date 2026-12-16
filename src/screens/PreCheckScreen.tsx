import { DialogTransition } from '../components/DialogTransition'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CheckInPhotoPolicy,
  DirectCheckInVerificationStatus,
  TicketCheckInPhotoResponse,
} from '../types/official-exam.types'
import { captureCheckInPhoto } from '../utils/check-in-photo'
import { describeCheckInPhotoFailure } from '../utils/check-in-photo-error'

interface PreCheckScreenProps {
  microphoneReady: boolean
  recordingFormatSupported: boolean
  audioDevices?: Array<{ deviceId: string; label: string }>
  selectedAudioDeviceId?: string
  micLevel: number
  displayCount: number
  allowMultipleDisplays?: boolean
  isKioskMode: boolean
  altTabTestMode: boolean
  platform: string
  securitySnapshot: KioskSecuritySnapshot | null
  scanningEnvironment: boolean
  onRefreshEnvironment: () => Promise<void>
  testingMic?: boolean
  busy: boolean
  onTest: () => Promise<void>
  onSelectAudioDevice?: (deviceId: string) => void
  onCheckIn: () => Promise<void>
  photoSealed?: boolean
  hasCheckInPhoto?: boolean
  checkInPhotoPolicy?: CheckInPhotoPolicy
  directCheckInVerificationStatus?: DirectCheckInVerificationStatus
  onUploadCheckInPhoto?: (photo: Blob) => Promise<TicketCheckInPhotoResponse>
  onCameraUnavailable?: (details: string) => Promise<void>
  onReturnToSignIn?: () => void
}

const MIC_LEVEL_BAR_COUNT = 16
export function PreCheckScreen({
  microphoneReady,
  recordingFormatSupported,
  audioDevices = [],
  selectedAudioDeviceId = '',
  micLevel,
  displayCount,
  allowMultipleDisplays = false,
  isKioskMode,
  altTabTestMode,
  platform,
  securitySnapshot,
  scanningEnvironment,
  onRefreshEnvironment,
  testingMic = false,
  busy,
  onTest,
  onSelectAudioDevice,
  onCheckIn,
  photoSealed = false,
  hasCheckInPhoto,
  checkInPhotoPolicy = 'DISABLED',
  directCheckInVerificationStatus = 'NONE',
  onUploadCheckInPhoto,
  onCameraUnavailable,
  onReturnToSignIn,
}: PreCheckScreenProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraBusy, setCameraBusy] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [photoUploadError, setPhotoUploadError] = useState('')
  const [directVerificationError, setDirectVerificationError] = useState('')
  const [capturedPhoto, setCapturedPhoto] = useState<Blob | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [showPhotoConfirm, setShowPhotoConfirm] = useState(false)
  const cameraCheckEnabled = checkInPhotoPolicy !== 'DISABLED' && Boolean(onUploadCheckInPhoto)
  const directVerificationConfirmed = directCheckInVerificationStatus === 'CONFIRMED'
  const directVerificationPending = directCheckInVerificationStatus === 'PENDING'
  const [photoAccepted, setPhotoAccepted] = useState(hasCheckInPhoto || !cameraCheckEnabled)

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraActive(false)
  }, [])

  const clearLocalPreview = useCallback(() => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = null
    setPreviewUrl('')
    setCapturedPhoto(null)
  }, [])

  useEffect(() => {
    setPhotoAccepted(Boolean(hasCheckInPhoto) || !cameraCheckEnabled)
  }, [cameraCheckEnabled, hasCheckInPhoto])

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [])

  function keepSavedPhoto(): void {
    stopCamera()
    clearLocalPreview()
    setShowPhotoConfirm(false)
    setCameraError('')
    setPhotoUploadError('')
    setDirectVerificationError('')
    setPhotoAccepted(true)
  }

  async function startCamera(): Promise<void> {
    setCameraBusy(true)
    setCameraError('')
    setPhotoUploadError('')
    setDirectVerificationError('')
    setPhotoAccepted(false)
    setShowPhotoConfirm(false)
    clearLocalPreview()
    stopCamera()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      })
      streamRef.current = stream
      if (!videoRef.current) throw new Error('Không thể mở khung xem camera.')
      videoRef.current.srcObject = stream
      await videoRef.current.play()
      setCameraActive(true)
    } catch (error) {
      stopCamera()
      const detail = error instanceof Error ? error.message : 'Không thể sử dụng camera.'
      setCameraError(detail)
    } finally {
      setCameraBusy(false)
    }
  }

  async function capturePhoto(): Promise<void> {
    if (!videoRef.current || cameraBusy) return
    setCameraBusy(true)
    setCameraError('')
    setPhotoUploadError('')
    try {
      const photo = await captureCheckInPhoto(videoRef.current)
      const localUrl = URL.createObjectURL(photo)
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = localUrl
      setCapturedPhoto(photo)
      setPreviewUrl(localUrl)
      setPhotoAccepted(false)
      stopCamera()
    } catch (error) {
      stopCamera()
      setCameraError(error instanceof Error ? error.message : 'Không thể chụp ảnh.')
    } finally {
      setCameraBusy(false)
    }
  }

  async function acceptPhoto(): Promise<void> {
    if (!capturedPhoto || cameraBusy) return
    setCameraBusy(true)
    setPhotoUploadError('')
    try {
      if (!onUploadCheckInPhoto) throw new Error('Chức năng lưu ảnh chưa sẵn sàng.')
      await onUploadCheckInPhoto(capturedPhoto)
      setPhotoAccepted(true)
      setPreviewUrl('')
      setShowPhotoConfirm(false)
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
      setCapturedPhoto(null)
    } catch (error) {
      setShowPhotoConfirm(false)
      setPhotoUploadError(describeCheckInPhotoFailure(error))
    } finally {
      setCameraBusy(false)
    }
  }

  async function requestDirectVerification(): Promise<void> {
    if (checkInPhotoPolicy !== 'REQUIRED_WITH_PROCTOR_FALLBACK' || cameraBusy || !cameraError) return
    setCameraBusy(true)
    setDirectVerificationError('')
    try {
      if (!onCameraUnavailable) throw new Error('Không thể ghi nhận trạng thái camera.')
      await onCameraUnavailable(cameraError)
      stopCamera()
      clearLocalPreview()
      setPhotoAccepted(false)
      setPhotoUploadError('')
      setCameraError('')
    } catch (error) {
      setDirectVerificationError(describeCheckInPhotoFailure(error))
    } finally {
      setCameraBusy(false)
    }
  }
  const clampedDb = Math.max(0, Math.min(100, micLevel))
  const selectedMicrophoneName =
    audioDevices.find((device) => device.deviceId === selectedAudioDeviceId)?.label ??
    'Chưa phát hiện microphone'

  const effectiveDisplayCount = Math.max(displayCount, securitySnapshot?.displayCount ?? 1)
  const agent = securitySnapshot?.windowsAgent ?? null
  const isWindows = platform === 'win32'
  const windowsAgentMissing = isWindows && !agent && !scanningEnvironment

  const envIssues: string[] = []
  if (effectiveDisplayCount > 1 && !allowMultipleDisplays) {
    envIssues.push(`Đang kết nối ${effectiveDisplayCount} màn hình (yêu cầu chỉ dùng 1 màn hình).`)
  }
  if (windowsAgentMissing) {
    envIssues.push(
      'Không kết nối được tác nhân giám sát Windows (Oes.WindowsAgent). Không thể xác minh môi trường thi an toàn.',
    )
  }
  if (agent?.remoteControlDetected && agent.remoteControlProcesses.length > 0) {
    envIssues.push(`Đang chạy phần mềm điều khiển từ xa: ${agent.remoteControlProcesses.join(', ')}.`)
  }
  if (agent?.vmDetected && agent.vmIndicators.length > 0) {
    envIssues.push(`Phát hiện môi trường máy ảo: ${agent.vmIndicators.join(', ')}.`)
  }
  if (agent && agent.disallowedProcesses.length > 0) {
    envIssues.push(`Đang mở ứng dụng không được phép: ${agent.disallowedProcesses.join(', ')}.`)
  }
  if (agent?.keyboardLockdownRequested && !agent.keyboardLockdownActive) {
    envIssues.push(
      agent.keyboardLockdownError
        ? `Không thể bật khóa bàn phím an toàn: ${agent.keyboardLockdownError}.`
        : 'Không thể bật khóa bàn phím an toàn. Hãy báo Giám thị.',
    )
  }

  const enforceStrictEnv = isKioskMode && !altTabTestMode
  const blockedByEnvironment = enforceStrictEnv && (envIssues.length > 0 || (isWindows && !agent))

  return (
    <section className="card precheck-card" aria-labelledby="precheck-heading">
      <div className="screen-header">
        <h2 className="screen-title" id="precheck-heading">Kiểm tra microphone</h2>
      </div>

      {cameraCheckEnabled ? <div className="camera-check-panel" aria-labelledby="camera-check-title">
        <div className="camera-check-heading">
          <div>
            <h3 id="camera-check-title">Ảnh điểm danh</h3>
          </div>
          {photoAccepted ? <span className="camera-status is-ready">Đã xác nhận</span> : null}
        </div>

        <video
          ref={videoRef}
          className={`camera-preview${cameraActive ? '' : ' is-hidden'}`}
          muted
          playsInline
        />
        {previewUrl && !photoAccepted ? <img className="camera-preview" src={previewUrl} alt="Ảnh điểm danh của sinh viên" /> : null}

        {photoAccepted ? (
          <div className="camera-accepted-summary" role="status">
            <span aria-hidden="true">✓</span>
            <div>
              <strong>Đã xác nhận ảnh điểm danh</strong>
              <p>Ảnh đã được lưu để Giám thị đối chiếu.</p>
            </div>
          </div>
        ) : null}

        {cameraError ? (
          <p className="camera-error" role="alert">
            Không thể sử dụng camera. Hãy kiểm tra quyền camera hoặc báo Giám thị.
            <span className="camera-error-detail">{cameraError}</span>
          </p>
        ) : null}
        {photoUploadError ? (
          <p className="camera-error" role="alert">
            Chưa thể lưu ảnh. Hãy thử lại hoặc chụp lại.
            <span className="camera-error-detail">{photoUploadError}</span>
          </p>
        ) : null}
        {directVerificationError ? (
          <p className="camera-error" role="alert">
            Chưa thể gửi yêu cầu đối chiếu trực tiếp. Hãy thử lại hoặc báo Giám thị.
            <span className="camera-error-detail">{directVerificationError}</span>
          </p>
        ) : null}
        {directVerificationPending ? <p className="camera-fallback" role="status">Đang chờ Giám thị xác nhận đối chiếu trực tiếp…</p> : null}
        {directVerificationConfirmed ? <p className="camera-fallback" role="status">Giám thị đã xác nhận đối chiếu trực tiếp.</p> : null}

        <div className="camera-actions">
          {hasCheckInPhoto && !photoAccepted && !directVerificationConfirmed ? (
            <button className="btn btn-secondary" type="button" onClick={keepSavedPhoto} disabled={busy || cameraBusy}>
              Giữ ảnh đã lưu
            </button>
          ) : null}
          {!photoSealed && !directVerificationConfirmed && !cameraActive && !previewUrl ? (
            <button className="btn btn-secondary" type="button" onClick={startCamera} disabled={busy || cameraBusy}>
              {cameraBusy ? 'Đang mở camera…' : photoAccepted ? 'Chụp lại ảnh điểm danh' : 'Mở camera'}
            </button>
          ) : null}
          {!directVerificationConfirmed && cameraActive ? (
            <button className="btn btn-primary" type="button" onClick={capturePhoto} disabled={busy || cameraBusy}>
              Chụp ảnh
            </button>
          ) : null}
          {!directVerificationConfirmed && capturedPhoto && !photoAccepted ? (
            <button className="btn btn-primary" type="button" onClick={() => setShowPhotoConfirm(true)} disabled={busy || cameraBusy}>
              Dùng ảnh này
            </button>
          ) : null}
          {!directVerificationConfirmed && previewUrl && !photoAccepted ? (
            <button className="btn btn-secondary" type="button" onClick={startCamera} disabled={busy || cameraBusy}>
              Chụp lại
            </button>
          ) : null}
          {cameraError && checkInPhotoPolicy === 'REQUIRED_WITH_PROCTOR_FALLBACK' && !directVerificationPending ? (
            <button className="btn btn-secondary" type="button" onClick={requestDirectVerification} disabled={busy || cameraBusy}>
              Yêu cầu Giám thị đối chiếu
            </button>
          ) : null}
        </div>
      </div> : null}

      <DialogTransition>{showPhotoConfirm && capturedPhoto ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" aria-modal="true" aria-labelledby="photo-confirm-title">
            <p className="practice-buffer-eyebrow">Xác nhận ảnh điểm danh</p>
            <h2 id="photo-confirm-title">Sử dụng ảnh này?</h2>
            {previewUrl && <img className="photo-confirm-preview" src={previewUrl} alt="Ảnh điểm danh vừa chụp" />}
            <div className="section-modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={cameraBusy || busy}
                onClick={() => {
                  setShowPhotoConfirm(false)
                  void startCamera()
                }}
              >
                Chụp lại
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={cameraBusy || busy}
                onClick={() => void acceptPhoto()}
              >
                {cameraBusy ? 'Đang lưu…' : 'Xác nhận'}
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>

      <div className="mic-panel">
        <div className="field mic-device-field">
          <span className="field-label">Chọn microphone</span>
          <details className="mic-device-picker" id="audio-device">
            <summary
              className={`field-input ${busy || testingMic || audioDevices.length === 0 ? 'is-disabled' : ''}`}
              aria-disabled={busy || testingMic || audioDevices.length === 0}
            >
              {selectedMicrophoneName}
            </summary>
            {audioDevices.length > 0 ? (
              <div className="mic-device-options" role="listbox" aria-label="Chọn microphone">
                {audioDevices.map((device, index) => (
                  <button
                    key={device.deviceId || `default-${index}`}
                    className="mic-device-option"
                    type="button"
                    role="option"
                    aria-selected={device.deviceId === selectedAudioDeviceId}
                    disabled={busy || testingMic}
                    onClick={(event) => {
                      onSelectAudioDevice?.(device.deviceId)
                      event.currentTarget.closest('details')?.removeAttribute('open')
                    }}
                  >
                    {device.label || `Microphone ${index + 1}`}
                  </button>
                ))}
              </div>
            ) : null}
          </details>
        </div>

        <div className={`mic-check-status ${microphoneReady ? 'is-ready' : testingMic ? 'is-testing' : ''}`}>
          <div className="mic-check-copy">
            <div className="mic-check-title">
              <span className="mic-status-dot" aria-hidden="true" />
              <strong>{microphoneReady ? 'Micro đã sẵn sàng' : testingMic ? 'Đang kiểm tra tín hiệu' : 'Kiểm tra microphone'}</strong>
            </div>
            <p title={selectedMicrophoneName}>
              {microphoneReady
                ? `${selectedMicrophoneName} · Đã thu được giọng`
                : testingMic
                  ? 'Thời lượng nhận diện giọng nói khoảng 2 giây.'
                  : 'Chưa kiểm tra'}
            </p>
          </div>
          <button className="btn btn-secondary" type="button" onClick={onTest} disabled={busy || testingMic}>
            {testingMic ? 'Đang nghe…' : microphoneReady ? 'Kiểm tra lại' : 'Kiểm tra'}
          </button>
        </div>

        {testingMic ? (
          <div
            className="mic-level-bars"
            role="progressbar"
            aria-label="Mức âm thanh microphone"
            aria-valuenow={clampedDb}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            {Array.from({ length: MIC_LEVEL_BAR_COUNT }, (_, index) => {
              const barActive = clampedDb > (index / MIC_LEVEL_BAR_COUNT) * 100
              return <span key={index} className={barActive ? 'is-active' : ''} style={{ height: `${10 + index}px` }} />
            })}
          </div>
        ) : null}

      </div>

      {!recordingFormatSupported ? (
        <div className="env-alert" role="alert">
          <strong>Không thể ghi âm. Hãy báo Giám thị.</strong>
        </div>
      ) : null}

      {envIssues.length > 0 ? (
        <div className="env-alert" role="alert">
          <strong>
            {enforceStrictEnv
              ? 'Quay về đăng nhập và tắt các ứng dụng chạy nền.'
              : 'Môi trường thử nghiệm có cảnh báo.'}
          </strong>
          <ul>
            {envIssues.map((issue) => <li key={issue}>{issue}</li>)}
          </ul>
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy || scanningEnvironment}
            onClick={() => void onRefreshEnvironment()}
          >
            {scanningEnvironment ? 'Đang quét lại…' : 'Tôi đã đóng ứng dụng — kiểm tra lại'}
          </button>
        </div>
      ) : null}

      <div className="action-bar">
        {onReturnToSignIn ? (
          <button
            className="btn btn-secondary"
            type="button"
            disabled={busy}
            onClick={onReturnToSignIn}
          >
            Quay về đăng nhập
          </button>
        ) : null}
        <button
          className="btn btn-primary"
          type="button"
          disabled={
            !microphoneReady ||
            !recordingFormatSupported ||
            busy ||
            testingMic ||
            scanningEnvironment ||
            blockedByEnvironment ||
            (!photoAccepted && !directVerificationConfirmed)
          }
          onClick={onCheckIn}
        >
          Hoàn tất kiểm tra và vào phòng chờ →
        </button>
      </div>
    </section>
  )
}
