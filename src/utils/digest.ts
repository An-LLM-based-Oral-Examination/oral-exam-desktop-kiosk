export interface Sha256DigestPair {
  hex: string
  base64: string
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

export async function sha256HexAndBase64(blob: Blob): Promise<Sha256DigestPair> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  const bytes = new Uint8Array(digest)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  const base64 = bytesToBase64(bytes)
  return { hex, base64 }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const { hex } = await sha256HexAndBase64(blob)
  return hex
}
