import { useExamText, useExamMessage } from '../i18n/exam'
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
  attendanceOpen?: boolean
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
  attendanceOpen = true,
  hasCheckInPhoto,
  checkInPhotoPolicy = 'DISABLED',
  directCheckInVerificationStatus = 'NONE',
  onUploadCheckInPhoto,
  onCameraUnavailable,
  onReturnToSignIn,
}: PreCheckScreenProps) {
  const t = useExamText()
  const localize = useExamMessage()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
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
    setPreviewUrl('')
    setCapturedPhoto(null)
  }, [])

  useEffect(() => {
    setPhotoAccepted(Boolean(hasCheckInPhoto) || !cameraCheckEnabled)
  }, [cameraCheckEnabled, hasCheckInPhoto])

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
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
      if (!videoRef.current) throw new Error(t('Không thể mở khung xem camera.', 'The camera preview could not open.'))
      videoRef.current.srcObject = stream
      await videoRef.current.play()
      setCameraActive(true)
    } catch (error) {
      stopCamera()
      const detail = error instanceof Error ? error.message : t('Không thể sử dụng camera.', 'Camera unavailable.')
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
      // DialogTransition remounts the preview during exit. Keep the small preview
      // valid until the last image unmounts, independently of the upload Blob.
      const localUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.onabort = () => reject(new Error('Photo preview cancelled'))
        reader.readAsDataURL(photo)
      })
      setCapturedPhoto(photo)
      setPreviewUrl(localUrl)
      setPhotoAccepted(false)
      stopCamera()
    } catch (error) {
      stopCamera()
      setCameraError(error instanceof Error ? error.message : t('Không thể chụp ảnh.', 'Could not take a photo.'))
    } finally {
      setCameraBusy(false)
    }
  }

  async function acceptPhoto(): Promise<void> {
    if (!capturedPhoto || cameraBusy) return
    setCameraBusy(true)
    setPhotoUploadError('')
    try {
      if (!onUploadCheckInPhoto) throw new Error(t('Chức năng lưu ảnh chưa sẵn sàng.', 'Photo upload is unavailable.'))
      await onUploadCheckInPhoto(capturedPhoto)
      setPhotoAccepted(true)
      setPreviewUrl('')
      setShowPhotoConfirm(false)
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
      if (!onCameraUnavailable) throw new Error(t('Không thể ghi nhận trạng thái camera.', 'Could not report the camera status.'))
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
    t('Chưa phát hiện microphone', 'No microphone detected')

  const effectiveDisplayCount = Math.max(displayCount, securitySnapshot?.displayCount ?? 1)
  const agent = securitySnapshot?.windowsAgent ?? null
  const isWindows = platform === 'win32'
  const windowsAgentMissing = isWindows && !agent && !scanningEnvironment

  const envIssues: string[] = []
  if (effectiveDisplayCount > 1 && !allowMultipleDisplays) {
    envIssues.push(t(`Đang kết nối ${effectiveDisplayCount} màn hình (yêu cầu chỉ dùng 1 màn hình).`, `${effectiveDisplayCount} displays connected. Only one display is allowed.`))
  }
  if (windowsAgentMissing) {
    envIssues.push(
      t('Không kết nối được tác nhân giám sát Windows (Oes.WindowsAgent). Không thể xác minh môi trường thi an toàn.', 'Cannot connect to Oes.WindowsAgent. The exam environment could not be verified.'),
    )
  }
  if (agent?.remoteControlDetected && agent.remoteControlProcesses.length > 0) {
    envIssues.push(t(`Đang chạy phần mềm điều khiển từ xa: ${agent.remoteControlProcesses.join(', ')}.`, `Remote control software detected: ${agent.remoteControlProcesses.join(', ')}.`))
  }
  if (agent?.vmDetected && agent.vmIndicators.length > 0) {
    envIssues.push(t(`Phát hiện môi trường máy ảo: ${agent.vmIndicators.join(', ')}.`, `Virtual machine detected: ${agent.vmIndicators.join(', ')}.`))
  }
  if (agent && agent.disallowedProcesses.length > 0) {
    envIssues.push(t(`Đang mở ứng dụng không được phép: ${agent.disallowedProcesses.join(', ')}.`, `Disallowed applications are running: ${agent.disallowedProcesses.join(', ')}.`))
  }
  if (agent?.keyboardLockdownRequested && !agent.keyboardLockdownActive) {
    envIssues.push(
      agent.keyboardLockdownError
        ? t(`Không thể bật khóa bàn phím an toàn: ${agent.keyboardLockdownError}.`, `Could not lock the keyboard: ${agent.keyboardLockdownError}.`)
        : t('Không thể bật khóa bàn phím an toàn. Hãy báo Giám thị.', 'Could not lock the keyboard. Contact your proctor.'),
    )
  }

  const enforceStrictEnv = isKioskMode && !altTabTestMode
  const blockedByEnvironment = enforceStrictEnv && (envIssues.length > 0 || (isWindows && !agent))

  return (
    <section className="card precheck-card" aria-labelledby="precheck-heading">
      <div className="screen-header">
        <h2 className="screen-title" id="precheck-heading">{t('Kiểm tra microphone', 'Microphone check')}</h2>
      </div>

      {!attendanceOpen ? <p className="rules-note" role="status">{t(
        'Điểm danh mở trước giờ thi 15 phút. Bạn có thể kiểm tra mic trong lúc chờ.',
        'Check-in opens 15 minutes before the exam. You can test your microphone while you wait.',
      )}</p> : cameraCheckEnabled ? <div className="camera-check-panel" aria-labelledby="camera-check-title">
        <div className="camera-check-heading">
          <div>
            <h3 id="camera-check-title">{t('Ảnh điểm danh', 'Check-in photo')}</h3>
          </div>
          {photoAccepted ? <span className="camera-status is-ready">{t('Đã xác nhận', 'Confirmed')}</span> : null}
        </div>

        <video
          ref={videoRef}
          className={`camera-preview${cameraActive ? '' : ' is-hidden'}`}
          muted
          playsInline
        />
        {previewUrl && !photoAccepted ? <img className="camera-preview" src={previewUrl} alt={t('Ảnh điểm danh của sinh viên', 'Student check-in photo')} /> : null}

        {photoAccepted ? (
          <div className="camera-accepted-summary" role="status">
            <span aria-hidden="true">✓</span>
            <div>
              <strong>{t('Đã xác nhận ảnh điểm danh', 'Check-in photo confirmed')}</strong>
              <p>{t('Ảnh đã được lưu để Giám thị đối chiếu.', 'Your photo has been saved for the proctor to verify.')}</p>
            </div>
          </div>
        ) : null}

        {cameraError ? (
          <p className="camera-error" role="alert">
            {t('Không thể sử dụng camera. Hãy kiểm tra quyền camera hoặc báo Giám thị.', 'Camera unavailable. Check camera permissions or contact your proctor.')}
            <span className="camera-error-detail">{localize(cameraError)}</span>
          </p>
        ) : null}
        {photoUploadError ? (
          <p className="camera-error" role="alert">
            {t('Chưa thể lưu ảnh. Hãy thử lại hoặc chụp lại.', 'Could not save the photo. Try again or take another photo.')}
            <span className="camera-error-detail">{localize(photoUploadError)}</span>
          </p>
        ) : null}
        {directVerificationError ? (
          <p className="camera-error" role="alert">
            {t('Chưa thể gửi yêu cầu đối chiếu trực tiếp. Hãy thử lại hoặc báo Giám thị.', 'Could not request in-person verification. Try again or contact your proctor.')}
            <span className="camera-error-detail">{localize(directVerificationError)}</span>
          </p>
        ) : null}
        {directVerificationPending ? <p className="camera-fallback" role="status">{t('Đang chờ Giám thị xác nhận đối chiếu trực tiếp…', 'Waiting for your proctor to verify your identity…')}</p> : null}
        {directVerificationConfirmed ? <p className="camera-fallback" role="status">{t('Giám thị đã xác nhận đối chiếu trực tiếp.', 'Your proctor has verified your identity.')}</p> : null}

        <div className="camera-actions">
          {hasCheckInPhoto && !photoAccepted && !directVerificationConfirmed ? (
            <button className="btn btn-secondary" type="button" onClick={keepSavedPhoto} disabled={busy || cameraBusy}>
              {t('Giữ ảnh đã lưu', 'Keep saved photo')}
            </button>
          ) : null}
          {!photoSealed && !directVerificationConfirmed && !cameraActive && !previewUrl ? (
            <button className="btn btn-secondary" type="button" onClick={startCamera} disabled={busy || cameraBusy}>
              {cameraBusy ? t('Đang mở camera…', 'Opening camera…') : photoAccepted ? t('Chụp lại ảnh điểm danh', 'Retake check-in photo') : t('Mở camera', 'Open camera')}
            </button>
          ) : null}
          {!directVerificationConfirmed && cameraActive ? (
            <button className="btn btn-primary" type="button" onClick={capturePhoto} disabled={busy || cameraBusy}>
              {t('Chụp ảnh', 'Take photo')}
            </button>
          ) : null}
          {!directVerificationConfirmed && capturedPhoto && !photoAccepted ? (
            <button className="btn btn-primary" type="button" onClick={() => setShowPhotoConfirm(true)} disabled={busy || cameraBusy}>
              {t('Dùng ảnh này', 'Use this photo')}
            </button>
          ) : null}
          {!directVerificationConfirmed && previewUrl && !photoAccepted ? (
            <button className="btn btn-secondary" type="button" onClick={startCamera} disabled={busy || cameraBusy}>
              {t('Chụp lại', 'Retake')}
            </button>
          ) : null}
          {cameraError && checkInPhotoPolicy === 'REQUIRED_WITH_PROCTOR_FALLBACK' && !directVerificationPending ? (
            <button className="btn btn-secondary" type="button" onClick={requestDirectVerification} disabled={busy || cameraBusy}>
              {t('Yêu cầu Giám thị đối chiếu', 'Request in-person verification')}
            </button>
          ) : null}
        </div>
      </div> : null}

      <DialogTransition>{showPhotoConfirm && capturedPhoto ? (
        <div className="section-modal-backdrop" role="presentation">
          <div className="section-modal" role="dialog" aria-modal="true" aria-labelledby="photo-confirm-title">
            <p className="practice-buffer-eyebrow">{t('Xác nhận ảnh điểm danh', 'Confirm check-in photo')}</p>
            <h2 id="photo-confirm-title">{t('Sử dụng ảnh này?', 'Use this photo?')}</h2>
            {previewUrl && <img className="photo-confirm-preview" src={previewUrl} alt={t('Ảnh điểm danh vừa chụp', 'New check-in photo')} />}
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
                {t('Chụp lại', 'Retake')}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={cameraBusy || busy}
                onClick={() => void acceptPhoto()}
              >
                {cameraBusy ? t('Đang lưu…', 'Saving…') : t('Xác nhận', 'Confirm')}
              </button>
            </div>
          </div>
        </div>
      ) : null}</DialogTransition>

      <div className="mic-panel">
        <div className="field mic-device-field">
          <span className="field-label">{t('Chọn microphone', 'Choose a microphone')}</span>
          <details className="mic-device-picker" id="audio-device">
            <summary
              className={`field-input ${busy || testingMic || audioDevices.length === 0 ? 'is-disabled' : ''}`}
              aria-disabled={busy || testingMic || audioDevices.length === 0}
            >
              {selectedMicrophoneName}
            </summary>
            {audioDevices.length > 0 ? (
              <div className="mic-device-options" role="listbox" aria-label={t('Chọn microphone', 'Choose a microphone')}>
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
              <strong>{microphoneReady ? t('Micro đã sẵn sàng', 'Microphone ready') : testingMic ? t('Đang kiểm tra tín hiệu', 'Checking signal') : t('Kiểm tra microphone', 'Microphone check')}</strong>
            </div>
            <p title={selectedMicrophoneName}>
              {microphoneReady
                ? t(`${selectedMicrophoneName} · Đã thu được giọng`, `${selectedMicrophoneName} · Voice detected`)
                : testingMic
                  ? t('Thời lượng nhận diện giọng nói khoảng 2 giây.', 'Voice detection takes about two seconds.')
                  : t('Chưa kiểm tra', 'Not tested')}
            </p>
          </div>
          <button className="btn btn-secondary" type="button" onClick={onTest} disabled={busy || testingMic}>
            {testingMic ? t('Đang nghe…', 'Listening…') : microphoneReady ? t('Kiểm tra lại', 'Test again') : t('Kiểm tra', 'Test')}
          </button>
        </div>

        {testingMic ? (
          <div
            className="mic-level-bars"
            role="progressbar"
            aria-label={t('Mức âm thanh microphone', 'Microphone level')}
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
          <strong>{t('Không thể ghi âm. Hãy báo Giám thị.', 'Unable to record. Contact your proctor.')}</strong>
        </div>
      ) : null}

      {envIssues.length > 0 ? (
        <div className="env-alert" role="alert">
          <strong>
            {enforceStrictEnv
              ? t('Quay về đăng nhập và tắt các ứng dụng chạy nền.', 'Return to sign-in and close background applications.')
              : t('Môi trường thử nghiệm có cảnh báo.', 'Test environment warnings')}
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
            {scanningEnvironment ? t('Đang quét lại…', 'Scanning…') : t('Tôi đã đóng ứng dụng — kiểm tra lại', 'I have closed the applications. Check again')}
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
            {t('Quay về đăng nhập', 'Back to sign-in')}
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
            !attendanceOpen ||
            (!photoAccepted && !directVerificationConfirmed)
          }
          onClick={onCheckIn}
        >
          {t('Hoàn tất kiểm tra và vào phòng chờ →', 'Enter waiting room →')}
        </button>
      </div>
    </section>
  )
}
