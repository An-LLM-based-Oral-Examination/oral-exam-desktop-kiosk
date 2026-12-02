export interface SpeechTranscriptionResult {
  text: string
  rawText?: string | null
  provider?: string | null
  timestampsJson?: string | null
  confidenceScore?: number | null
}
