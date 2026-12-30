export interface Proof { key: string; hash: string; submissionId: string }
export type ArchiveRequest = { recoveryNamespace?: string } & (
  | { action: 'save'; ticket: string; proof: Proof; bytes: ArrayBuffer; kind: 'WRITING' | 'AUDIO' }
  | { action: 'finalize' | 'prepare-expiry' | 'expire'; ticket: string; proofs: Proof[]; version: string; receivedAt: number; now: number }
)
