export const REQUIRED_RECORDING_MIME_TYPE = 'audio/webm'

export function supportsRequiredRecordingFormat(
  mediaRecorder: typeof MediaRecorder | undefined = globalThis.MediaRecorder,
): boolean {
  return Boolean(
    mediaRecorder &&
      typeof mediaRecorder.isTypeSupported === 'function' &&
      mediaRecorder.isTypeSupported(REQUIRED_RECORDING_MIME_TYPE),
  )
}
