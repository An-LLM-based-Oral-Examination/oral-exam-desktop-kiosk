interface PreCheckScreenProps {
  microphoneReady: boolean
  recordingFormatSupported: boolean
  audioDevices?: Array<{ deviceId: string; label: string }>
  selectedAudioDeviceId?: string
  micTestSeconds: number
  micLevel: number
  displayCount: number
  isKioskMode: boolean
  altTabTestMode: boolean
  platform: string
  securitySnapshot: KioskSecuritySnapshot | null
  scanningEnvironment: boolean
  testingMic?: boolean
  busy: boolean
  onTest: () => Promise<void>
  onSelectAudioDevice?: (deviceId: string) => void
  onRescanEnvironment: () => Promise<void>
  onCheckIn: () => Promise<void>
  onReturnToSignIn?: () => void
}

const MIC_TEST_DURATION_SECONDS = 5
export function PreCheckScreen({
  microphoneReady,
  recordingFormatSupported,
  audioDevices = [],
  selectedAudioDeviceId = '',
  micTestSeconds,
  micLevel,
  displayCount,
  isKioskMode,
  altTabTestMode,
  platform,
  securitySnapshot,
  scanningEnvironment,
  testingMic = false,
  busy,
  onTest,
  onSelectAudioDevice,
  onRescanEnvironment,
  onCheckIn,
  onReturnToSignIn,
}: PreCheckScreenProps) {
  const clampedDb = Math.max(0, Math.min(100, micLevel))
  const timerPercent = Math.max(0, Math.min(100, Math.round((micTestSeconds / MIC_TEST_DURATION_SECONDS) * 100)))
  const isPassingLevel = clampedDb >= 60

  const effectiveDisplayCount = Math.max(displayCount, securitySnapshot?.displayCount ?? 1)
  const agent = securitySnapshot?.windowsAgent ?? null
  const isWindows = platform === 'win32'
  const windowsAgentMissing = isWindows && !agent && !scanningEnvironment

  const envIssues: string[] = []
  if (effectiveDisplayCount > 1) {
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

  const enforceStrictEnv = isKioskMode && !altTabTestMode
  const blockedByEnvironment = enforceStrictEnv && (envIssues.length > 0 || (isWindows && !agent))

  return (
    <section className="card precheck-card" aria-labelledby="precheck-heading">
      <div className="screen-header">
        <div>
          <span className="screen-eyebrow">KIỂM TRA TRƯỚC KHI VÀO THI</span>
          <h2 className="screen-title" id="precheck-heading">
            Kiểm tra thiết bị trước giờ thi
          </h2>
          <p className="screen-subtitle">
            Kiểm tra microphone và tai nghe trước khi điểm danh vào phòng thi.
          </p>
        </div>
        <span className={`badge ${microphoneReady ? 'badge-success' : 'badge-warning'}`}>
          {microphoneReady ? 'Micro đạt chuẩn' : 'Cần kiểm tra micro'}
        </span>
      </div>

      <div className="mic-panel">
        <div className="field mic-device-field">
          <span className="field-label">Microphone sử dụng trong toàn bộ bài thi</span>
          <details className="mic-device-picker" id="audio-device">
            <summary
              className={`field-input ${busy || testingMic || audioDevices.length === 0 ? 'is-disabled' : ''}`}
              aria-disabled={busy || testingMic || audioDevices.length === 0}
            >
              {audioDevices.find((device) => device.deviceId === selectedAudioDeviceId)?.label ??
                'Chưa phát hiện microphone'}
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
          <p className="field-hint">Microphone đã chọn sẽ được dùng cho bước kiểm tra và mọi lượt ghi âm.</p>
        </div>

        <div className="mic-header-row">
          <div className="mic-metric-group">
            <span className={`mic-db-value ${isPassingLevel ? 'is-passing' : ''}`}>{clampedDb}</span>
            <span className="mic-db-unit">dB (yêu cầu ≥ 60 dB)</span>
          </div>
          <button className="btn btn-secondary" type="button" onClick={onTest} disabled={busy || testingMic}>
            {testingMic ? `Đang đo (${micTestSeconds}/5s)…` : microphoneReady ? 'Kiểm tra lại micro' : 'Kiểm tra micro (5s)'}
          </button>
        </div>

        <div className="meter-block">
          <div className="meter-labels">
            <span>Cường độ âm thanh trực tiếp</span>
            <span>Mốc đạt: 60 dB</span>
          </div>
          <div className="meter-track" role="progressbar" aria-valuenow={clampedDb} aria-valuemin={0} aria-valuemax={100}>
            <div className={`meter-fill ${isPassingLevel ? 'is-passing' : ''}`} style={{ width: `${clampedDb}%` }} />
            <div className="meter-threshold" title="Ngưỡng tối thiểu 60 dB" />
          </div>
        </div>

        <div className="meter-block">
          <div className="meter-labels">
            <span>Tiến độ đo độ ổn định</span>
            <span>{micTestSeconds} / 5 giây</span>
          </div>
          <div className="meter-track" role="progressbar" aria-valuenow={micTestSeconds} aria-valuemin={0} aria-valuemax={5}>
            <div className="meter-fill is-timer" style={{ width: `${timerPercent}%` }} />
          </div>
        </div>

      </div>

      <div className="env-strip env-strip-compact" aria-label="Trạng thái môi trường thi">
        <span className="env-item">
          <span className={envIssues.length === 0 && !(isWindows && !agent) ? 'env-check' : 'env-warn'}>
            {envIssues.length === 0 && !(isWindows && !agent) ? '✓' : '!'}
          </span>
          {scanningEnvironment
            ? 'Đang kiểm tra môi trường thi…'
            : envIssues.length === 0 && !(isWindows && !agent)
              ? 'Môi trường thi sẵn sàng · tự động kiểm tra mỗi 10 giây'
              : 'Môi trường chưa đạt yêu cầu · Giám thị đã nhận cảnh báo'}
        </span>
      </div>

      {!recordingFormatSupported ? (
        <div className="env-alert" role="alert">
          <strong>Thiết bị không hỗ trợ ghi âm WebM bắt buộc. Vui lòng liên hệ Giám thị để đổi máy thi.</strong>
        </div>
      ) : null}

      {envIssues.length > 0 ? (
        <div className="env-alert" role="alert">
          <div className="env-alert-head">
            <strong>
              {enforceStrictEnv
                ? 'Môi trường thi chưa đạt yêu cầu. Vui lòng liên hệ Giám thị.'
                : 'Môi trường thử nghiệm có cảnh báo. Giám thị có thể xem chi tiết trên hệ thống giám sát.'}
            </strong>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={onRescanEnvironment}
              disabled={scanningEnvironment || busy || testingMic}
            >
              {scanningEnvironment ? 'Đang quét…' : 'Quét lại môi trường'}
            </button>
          </div>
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
            blockedByEnvironment
          }
          onClick={onCheckIn}
        >
          Điểm danh và vào phòng chờ →
        </button>
      </div>
    </section>
  )
}
