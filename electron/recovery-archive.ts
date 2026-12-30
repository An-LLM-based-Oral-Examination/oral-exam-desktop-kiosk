import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink } from 'node:fs/promises'
import type { Proof, ArchiveRequest } from './archive-contract'
import path from 'node:path'

interface Protector {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(secret: string): Promise<Buffer>
  decryptStringAsync(wrapped: Buffer): Promise<{result: string}>
}

const ttl = 10 * 86400000
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const fail = () => { throw new Error('Recovery archive verification failed') }
const filename = (proof: Proof) => digest(proof.key) + '.enc'
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

async function directory(dir: string, create: boolean) {
  if (create) await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory()) fail() // reject junctions and symlinks
}

function validate(ticket: string, proof: Proof) {
  if (!proof || typeof proof.key !== 'string' || !proof.key.startsWith(ticket + ':') ||
      !/^[a-z0-9._:-]{1,512}$/i.test(proof.key) || typeof proof.hash !== 'string' || !/^[a-f0-9]{64}$/.test(proof.hash) ||
      typeof proof.submissionId !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(proof.submissionId)) fail()
  return { key: proof.key, hash: proof.hash, submissionId: proof.submissionId }
}

// Each file has an independent random data key. Only the OS-protected key leaves memory.
// Bind ciphertext to its ticket and filename, so neither a copy nor a rename can substitute an answer.
async function seal(bytes: Buffer, aad: Buffer, protector: Protector) {
  const key = randomBytes(32)
  const wrapped = await protector.encryptStringAsync(key.toString('base64'))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(wrapped.length)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()])
  return Buffer.concat([size, wrapped, iv, cipher.getAuthTag(), ciphertext])
}

async function unseal(file: string, aad: Buffer, protector: Protector) {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.size > 28 * 1024 * 1024) fail()
  const data = await readFile(file)
  const end = 4 + data.readUInt32BE()
  if (end + 28 > data.length) fail()
  const key = Buffer.from((await protector.decryptStringAsync(data.subarray(4, end))).result, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(end, end + 12))
  cipher.setAAD(aad)
  cipher.setAuthTag(data.subarray(end + 12, end + 28))
  return Buffer.concat([cipher.update(data.subarray(end + 28)), cipher.final()])
}

async function writeAtomic(file: string, bytes: Buffer) {
  const tmp = file + '.' + randomUUID() + '.tmp'
  const handle = await open(tmp, 'wx', 0o600)
  try {
    try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
    await rename(tmp, file)
  } finally { await unlink(tmp).catch(() => undefined) }
}

/** Main process only. No IPC endpoint exposes plaintext, paths, keys or unrestricted removal. */
export class RecoveryArchive {
  private tail = Promise.resolve()
  constructor(private readonly root: string, private readonly protector: Protector) {}

  request(message: ArchiveRequest) {
    const task = this.tail.then(() => this.run(message))
    this.tail = task.then(() => undefined, () => undefined)
    return task
  }

  private async run(message: ArchiveRequest) {
    const { ticket, action } = message
    if (typeof ticket !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(ticket) ||
        !['save', 'finalize', 'prepare-expiry', 'expire'].includes(action) || !await this.protector.isAsyncEncryptionAvailable()) fail()
    // Proof keys and the trusted server timestamp always use the real ticket.
    // Only the directory and authenticated file identity vary by attempt.
    const scope = message.recoveryNamespace
    const legacy = typeof scope === 'string' && /^[a-f0-9]{32}$/.test(scope)
    if (scope !== undefined && !legacy) {
      const guid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
      if (typeof scope !== 'string' || !new RegExp('^' + guid + '(?:_' + guid + ')?$').test(scope) ||
          scope.split('_')[0] !== ticket.toLowerCase()) fail()
    }
    const folder = legacy ? ticket + '.' + scope : scope ?? ticket
    const dir = path.join(this.root, folder)
    const archivePath = (name: string) => path.join(dir, name)
    const aad = (name: string) => Buffer.from(JSON.stringify(['oes-recovery', 1, folder, name]))
    const read = (name: string) => unseal(archivePath(name), aad(name), this.protector)
    const write = async (name: string, data: Buffer) => {
      await writeAtomic(archivePath(name), await seal(data, aad(name), this.protector))
      if (!(await read(name)).equals(data)) fail()
    }
    await directory(this.root, true)
    const manifest = 'manifest.enc'
    const deleted = path.join(this.root, folder + '.expired')
    const names: string[] = await readdir(dir).catch(error => {
      if (missing(error)) return []
      throw error
    })
    if (names.length) await directory(dir, false)
    for (const name of names) {
      if (/^(?:[a-f0-9]{64}|manifest)\.enc\.[a-f0-9-]{36}\.tmp$/.test(name)) await unlink(archivePath(name))
    }
    if (action === 'save') {
      await directory(dir, true)
      const proof = validate(ticket, message.proof)
      if (!(message.bytes instanceof ArrayBuffer) || message.bytes.byteLength > 26 * 1024 * 1024 ||
          !['AUDIO','WRITING'].includes(message.kind) || (message.kind === 'AUDIO' && !message.bytes.byteLength)) fail()
      const body = Buffer.from(message.bytes)
      if (digest(body) !== proof.hash) fail()
      const name = filename(proof)
      const data = Buffer.concat([Buffer.from(JSON.stringify({ ...proof, kind: message.kind }) + '\n'), body])
      if (names.includes(name)) {
        if (!(await read(name)).equals(data)) fail()
        return
      }
      if (names.includes(manifest)) fail()
      return write(name, data)
    }

    if (!Array.isArray(message.proofs) || message.proofs.length > 10000 ||
        typeof message.version !== 'string' || !message.version || message.version.length > 512 ||
        !Number.isSafeInteger(message.receivedAt) || message.receivedAt <= 0) fail()
    const proofs = message.proofs.map(p => validate(ticket, p)).sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    const expected = new Set(proofs.map(filename))
    const summary = Buffer.from(JSON.stringify({ ticket, version: message.version, receivedAt: message.receivedAt, proofs }))
    if (action === 'prepare-expiry' || action === 'expire') {
      if (!Number.isSafeInteger(message.now) || message.now < message.receivedAt + ttl) fail()
      // Only prepare can move an active archive. A replay of the second step must
      // never delete a newly created folder, even after the original files are gone.
      if (action === 'expire') {
        if (names.length) fail()
        await this.removeStaged(deleted, summary, aad(manifest), expected, false)
        return
      }
      if (!names.length) {
        await this.removeStaged(deleted, summary, aad(manifest), expected, true)
        return
      }
    }
    await directory(dir, false)
    if (expected.size !== proofs.length || (await readdir(dir)).some(name => name !== manifest && !expected.has(name))) fail()
    for (const proof of proofs) {
      const data = await read(filename(proof))
      const split = data.indexOf(10)
      if (split < 0 || digest(data.subarray(split + 1)) !== proof.hash) fail()
      const meta = JSON.parse(data.subarray(0, split).toString())
      if (meta.key !== proof.key || meta.submissionId !== proof.submissionId || meta.hash !== proof.hash) fail()
    }
    if (action === 'finalize' && !names.includes(manifest)) return write(manifest, summary)
    if (!(await read(manifest)).equals(summary)) fail()
    if (action === 'prepare-expiry') await rename(dir, deleted)
  }

  private async removeStaged(dir: string, summary: Buffer, aad: Buffer, expected: Set<string>, verifyOnly: boolean) {
    try { await directory(dir, false) } catch (error) {
      // A missing directory is success only after IndexedDB durably recorded preparation.
      if (!verifyOnly && missing(error)) return
      throw error
    }
    const files = await readdir(dir)
    if (!files.length && verifyOnly) fail()
    if (files.length) {
      const marker = path.join(dir, 'manifest.enc')
      if (files.some(name => name !== 'manifest.enc' && !expected.has(name)) ||
          !(await unseal(marker, aad, this.protector)).equals(summary)) fail()
      if (verifyOnly) return
      for (const name of files) if (name !== 'manifest.enc') await unlink(path.join(dir, name))
      await unlink(marker)
    }
    await rmdir(dir)
  }
}
