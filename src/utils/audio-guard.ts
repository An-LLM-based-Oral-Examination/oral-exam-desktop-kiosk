import { normalizeTranscript } from './transcript-diff'

export const MIN_ANSWER_AUDIO_MS = 1_500
export const MIN_WORD_AUDIO_MS = 300
export const MIN_ANSWER_PEAK_LEVEL = 20

export type AudioGuardFailure = 'TOO_SHORT' | 'SILENT' | 'PROMPT_ECHO'

export function evaluateAudioCapture(durationMs: number, peakLevel: number | null, singleWord = false): AudioGuardFailure | null {
  if (!Number.isFinite(durationMs) || durationMs < (singleWord ? MIN_WORD_AUDIO_MS : MIN_ANSWER_AUDIO_MS)) return 'TOO_SHORT'
  if (peakLevel !== null && peakLevel < MIN_ANSWER_PEAK_LEVEL) return 'SILENT'
  return null
}

export function isPromptEcho(transcript: string | null | undefined, prompt: string): boolean {
  const answer = normalizeTranscript(transcript)
  const normalizedPrompt = normalizeTranscript(prompt)
  return answer.length >= 12 && normalizedPrompt.length >= 12 && answer === normalizedPrompt
}

export function describeAudioGuardFailure(failure: AudioGuardFailure, singleWord = false, english = false): string {
  if (failure === 'TOO_SHORT' && english) return singleWord
    ? 'Record the word for at least 0.3 seconds.'
    : 'Record your response for at least 1.5 seconds.'
  if (failure === 'SILENT' && english) return 'No clear voice detected. Check your microphone and record again.'
  if (failure === 'TOO_SHORT' && singleWord) return 'Bản ghi từ phải dài ít nhất 0,3 giây. Vui lòng ghi âm lại.'
  if (failure === 'TOO_SHORT') return 'Câu trả lời phải có thời lượng tối thiểu 1,5 giây. Vui lòng ghi âm lại.'
  if (failure === 'SILENT') return 'Bản ghi không phát hiện giọng nói rõ ràng. Vui lòng kiểm tra micro và ghi âm lại.'
  return 'Bản ghi chỉ lặp lại nguyên văn câu hỏi. Vui lòng trình bày câu trả lời của bạn.'
}
