import type { ActiveFollowUpState } from '../types/kiosk.types'
import type { WorkstationExamQuestion, WorkstationFollowUpItem } from '../types/official-exam.types'

export const WAIT_FOR_REPLY_MS = 15_000
export const END_SILENCE_MS = 3_000

// Consecutive voiced frames suppress short clicks. Keep the noise estimate below
// quiet speech and never learn the student's own voice as background.
export class VoiceGate {
  private onset?: number
  private lastSpeech?: number
  private noise: number
  private ended = false

  constructor(noise = 0.003) {
    this.noise = Math.min(0.012, Math.max(0.001, noise))
  }

  sample(rms: number, now: number) {
    if (this.ended) return { start: false, stop: false, silence: 1 }
    const voiced = rms >= Math.max(0.008, this.noise * 2.8)
    let start = false
    if (voiced) {
      this.onset ??= now
      if (this.lastSpeech !== undefined || now - this.onset >= 80) {
        start = this.lastSpeech === undefined
        this.lastSpeech = now
      }
    } else {
      this.onset = undefined
      if (this.lastSpeech === undefined) this.noise = Math.min(0.012, this.noise * 0.97 + rms * 0.03)
    }
    const silence = this.lastSpeech === undefined ? 0 : Math.min(1, (now - this.lastSpeech) / END_SILENCE_MS)
    this.ended = silence >= 1
    return { start, stop: this.ended, silence }
  }
}

export function captionAt(text: string, progress: number) {
  if (progress >= 1) return text
  const words = text.match(/\S+\s*/gu) ?? []
  const weights = words.map(word => Math.max(3, word.length) + (/[.!?,:;]\s*$/u.test(word) ? 3 : 0))
  let remaining = weights.reduce((sum, weight) => sum + weight, 0) * progress
  let count = 0
  while (remaining > 0 && count < words.length) remaining -= weights[count++]
  return words.slice(0, count).join('')
}

export function restoredReply(question: WorkstationExamQuestion, latest: WorkstationFollowUpItem): ActiveFollowUpState | undefined {
  if (question.roleplayFinished || latest.followUpGenerationStatus !== 'GENERATED') return
  const prompt = question.roleplayResponseMode === 'AUDIO_ONLY' ? '' : latest.generatedFollowUpPrompt
  if (prompt == null) return
  return {
    questionId: question.questionId, parentSubmissionId: latest.submissionId,
    followUpIndex: latest.followUpIndex + 1, maxFollowUpQuestions: 0, prompt,
    roleplayPlaybackState: latest.roleplayPlaybackState,
  }
}
