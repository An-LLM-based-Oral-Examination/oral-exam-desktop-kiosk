import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { RecoveryArchive } from '../node_modules/.tmp/test-dist-electron/recovery-archive.js'
import { createFakeIndexedDb } from './helpers/fake-indexeddb.mjs'
import { recordAnswerReceipt, reconcileSubmission, pruneSubmissionReceipts } from '../node_modules/.tmp/test-dist/services/submission-receipts.js'
import { saveWritingDraft, loadWritingDraft, deleteWritingDraft, saveTurnDraft, loadTicketTurnDrafts } from '../node_modules/.tmp/test-dist/services/offline-draft.js'
import { readFinal, rememberFinal } from '../node_modules/.tmp/test-dist/services/section-journal.js'
import { setExamAttemptStorageScope } from '../node_modules/.tmp/test-dist/services/storage-scope.js'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const start = Date.parse('2026-12-26T13:08:24Z')
const expiry = start + 10 * 86400000
const text = 'Bài Writing đã chốt.\nSecond line.'
const audio = new Blob(['selected recording bytes'])
const ticket = 'ticket-01'
const dirName = 'ticket-01'
const studentId = 'student-01'
const status = {
  ticketId: ticket, status: 'SUBMITTED', submittedAt: new Date(start).toISOString(), totalSubmissions: 2,
  examConfigVersion: 'v1', requiredAnswers: [
    { questionId: 'essay', followUpIndex: 0, submissionId:'sub-1', state:'RECEIVED', sha256:hash(text), answerKind:'WRITING' },
    { questionId: 'role', questionItemId:'item', followUpIndex: 2, submissionId:'sub-2', state:'RECEIVED',
      sha256:hash('selected recording bytes'), answerKind:'AUDIO' },
  ],
}
const session = { studentId, getStatus: async () => status }
const reconcile = (now = start) => reconcileSubmission(ticket, now, false, 'v1', session.getStatus, studentId)
const draft = { ticketId:ticket, questionId:'essay', questionItemId:null, writtenAnswerText:text, draftVersion:1 }
const proof = { key:ticket + ':essay:root', hash:hash(text), submissionId:'sub-1' }
const save = { action:'save', ticket, proof, bytes:new TextEncoder().encode(text).buffer, kind:'WRITING' }

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'oes-archive-test-'))
  const original = { window:globalThis.window, indexedDB:globalThis.indexedDB }
  t.after(async () => {
    Object.assign(globalThis, original)
    await rm(root, {recursive:true,force:true})
  })
  globalThis.indexedDB = createFakeIndexedDb()
  // Only the platform key wrapper is simulated. All file, AES-GCM and hash operations are real.
  const protector = { isAsyncEncryptionAvailable:async()=>true, encryptStringAsync:async s=>Buffer.from(s), decryptStringAsync:async b=>({ result:b.toString() }) }
  const restart = () => {
    const instance = new RecoveryArchive(root, protector)
    globalThis.window = { kioskApi:{ recoveryArchive:async message => { await instance.request(message); return true } } }
    return instance
  }
  return { root, dir:path.join(root,dirName), archive:restart(), restart, protector }
}

test('a makeup reusing the ticket keeps original drafts and expires only its reconciled archive on another login', async t => {
  const { root, dir, archive, restart } = await fixture(t)
  t.after(() => setExamAttemptStorageScope(null))
  await saveWritingDraft(draft)
  await archive.request(save)
  const original = await readdir(dir)
  const namespace = 'a'.repeat(32)
  await assert.rejects(archive.request({ ...save, recoveryNamespace: '../other' }))
  setExamAttemptStorageScope(namespace)
  assert.equal(await loadWritingDraft(ticket, 'essay', null), null)
  await recordAnswerReceipt(ticket, proof.key, proof.hash, proof.submissionId, text)
  await recordAnswerReceipt(ticket, ticket + ':role:item:2', hash('selected recording bytes'), 'sub-2', audio)
  restart()
  assert.equal(await reconcile(), true)
  const makeup = path.join(root, ticket + '.' + namespace)
  assert.equal((await readdir(makeup)).length, 3)
  setExamAttemptStorageScope(null)
  assert.equal(await pruneSubmissionReceipts(expiry - 1, session), 0)
  assert.equal(await pruneSubmissionReceipts(expiry, session), 3)
  assert.deepEqual(await readdir(dir), original)
  assert.equal((await loadWritingDraft(ticket, 'essay', null)).writtenAnswerText, text)
  await assert.rejects(readdir(makeup), { code: 'ENOENT' })
})

test('late seals and a delayed final confirmation cannot migrate into a makeup using the same ticket', async t => {
  await fixture(t)
  t.after(() => setExamAttemptStorageScope(null))
  let complete
  const seal = new Promise(resolve => { complete = resolve })
  window.kioskApi.sealAnswer = () => seal
  const previous = { id: ticket, examStartedAt: new Date(start).toISOString(), activeSectionId: 'final' }
  const writing = saveWritingDraft(draft)
  const turn = saveTurnDraft({
    metadata: { ticketId: ticket, questionId: 'role', draftKey: ticket + ':role:root:0',
      sha256: hash('selected recording bytes'), stage: 'RECORDED', followUpIndex: 0 },
    audio,
  })
  const final = rememberFinal(previous, 'device', 'final')
  setExamAttemptStorageScope('b'.repeat(32))
  complete(undefined)
  await Promise.all([writing, turn, final])
  assert.equal(await loadWritingDraft(ticket, 'essay', null), null)
  assert.equal((await loadTicketTurnDrafts(ticket)).length, 0)
  assert.equal(await readFinal(previous, 'device'), undefined)
  setExamAttemptStorageScope(null)
  assert.equal((await loadWritingDraft(ticket, 'essay', null)).writtenAnswerText, text)
  assert.equal((await loadTicketTurnDrafts(ticket)).length, 1)
  assert.equal((await readFinal(previous, 'device')).sectionId, 'final')
})

test('V3 requires all seven Roleplay turn receipts even when grading returns one result', async t => {
  const { restart } = await fixture(t)
  const answers = Array.from({ length: 7 }, (_, index) => ({
    questionId: 'role', followUpIndex: index, submissionId: 'turn-' + index,
    state: 'RECEIVED', sha256: hash('speech-' + index), answerKind: 'AUDIO',
  }))
  const getStatus = async () => ({
    ...status, status: 'AUDITED', totalSubmissions: answers.length, gradedSubmissions: 1, requiredAnswers: answers,
  })
  const saveTurn = async row => recordAnswerReceipt(ticket, ticket + ':role:root:' + row.followUpIndex,
    row.sha256, row.submissionId, new Blob(['speech-' + row.followUpIndex]))
  for (const row of answers) await saveTurn(row)
  // The server must acknowledge every local recording, including the last one.
  // A replacement device can legitimately hold only a subset of the server's answers.
  const missingLast = async () => ({ ...await getStatus(), totalSubmissions: 6, requiredAnswers: answers.slice(0, 6) })
  assert.equal(await reconcileSubmission(ticket, start, false, 'v1', missingLast, studentId), false)
  restart()
  const wrongCount = async () => ({ ...await getStatus(), totalSubmissions: 1 })
  assert.equal(await reconcileSubmission(ticket, start, false, 'v1', wrongCount, studentId), false)
  assert.equal(await reconcileSubmission(ticket, start, false, 'v1', getStatus, studentId), true)
  assert.equal(await pruneSubmissionReceipts(expiry - 1, { studentId, getStatus }), 0)
  // Seven audio receipts and one ticket-level reconciliation record.
  assert.equal(await pruneSubmissionReceipts(expiry, { studentId, getStatus }), answers.length + 1)
  assert.equal(await pruneSubmissionReceipts(expiry, { studentId, getStatus }), 0)
})

test('archive keeps exactly the selected audio and final Writing through restart and confirmed ten-day expiry', async t => {
  const {dir,restart} = await fixture(t)
  await recordAnswerReceipt(ticket, proof.key, proof.hash, proof.submissionId, text)
  await recordAnswerReceipt(ticket, proof.key, proof.hash, proof.submissionId, text)
  await recordAnswerReceipt(ticket, ticket+':role:item:2', hash('selected recording bytes'), 'sub-2', audio)
  assert.equal(await reconcile(),true)
  restart()
  assert.equal(await reconcile(start+1000),true)
  const files = await readdir(dir)
  assert.equal(files.length,3)
  for (const file of files) {
    const bytes = await readFile(path.join(dir,file))
    for (const secret of [text, 'selected recording bytes', proof.key, 'sub-1']) assert.equal(bytes.includes(secret),false)
  }
  assert.equal(await pruneSubmissionReceipts(expiry-1,session),0)
  assert.equal(await pruneSubmissionReceipts(expiry,{ studentId:'other', getStatus:()=>assert.fail() }),0)
  assert.equal(await pruneSubmissionReceipts(expiry,{studentId,getStatus:async()=>{throw Error('offline')}}),0)
  assert.equal(await pruneSubmissionReceipts(expiry,{studentId,getStatus:async()=>({...status,requiredAnswers:null})}),0)
  const changed = { ...status, totalSubmissions:3, requiredAnswers: [...status.requiredAnswers,
    {...status.requiredAnswers[0], questionId:'additional', submissionId:'added'}] }
  assert.equal(await pruneSubmissionReceipts(expiry,{studentId,getStatus:async()=>changed}),0)
  assert.deepEqual(await readdir(dir),files)
  assert.equal(await pruneSubmissionReceipts(expiry-1,{studentId,getStatus:async()=>({...status,status:'LOCKED'})}),0)
  assert.equal(await pruneSubmissionReceipts(expiry,{studentId,getStatus:async()=>({...status,status:'AUDITED'})}),3)
  await assert.rejects(readdir(dir),{code:'ENOENT'})
  assert.equal(await pruneSubmissionReceipts(expiry+1,session),0)
})

test('server ACK before local commit: recover exact bytes only, protect later revisions and deferred submission', async t => {
  const {dir,protector,restart} = await fixture(t)
  await saveWritingDraft(draft)
  await saveTurnDraft({ metadata:{draftKey:ticket+':role:item:2',ticketId:ticket, questionId:'role',
    questionItemId:'item', followUpIndex:2, stage:'RECORDED',queued:true}, audio })
  protector.isAsyncEncryptionAvailable = async () => false
  await assert.rejects(reconcile())
  assert.equal((await loadTicketTurnDrafts(ticket)).length,1)
  assert.equal((await loadWritingDraft(ticket,'essay')).writtenAnswerText,text)
  protector.isAsyncEncryptionAvailable = async () => true
  restart()
  assert.equal(await reconcile(),true)
  assert.equal((await loadTicketTurnDrafts(ticket)).length,0)
  assert.equal(await loadWritingDraft(ticket,'essay'),null)
  await saveWritingDraft({...draft,writtenAnswerText:'newer',draftVersion:2})
  await assert.rejects(deleteWritingDraft(ticket,'essay',null,proof.hash),/VERSION_CONFLICT/)
  assert.equal(await reconcile(),false)
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  await deleteWritingDraft(ticket,'essay',null,hash('newer'))
  await rememberFinal({id:ticket,studentId,examStartedAt:new Date(start).toISOString(),activeSectionId:'part'},'device','part')
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  assert.equal((await readdir(dir)).length,3)
})

test('reject traversal, conflicting answers, cross-ticket substitution and corrupted ciphertext', async t => {
  const {dir,archive,root} = await fixture(t)
  await assert.rejects(archive.request({...save,ticket:'../escape'}))
  await assert.rejects(archive.request({...save,bytes:new ArrayBuffer(1)}))
  await Promise.all([archive.request(save), archive.request(save)])
  await assert.rejects(archive.request({...save,proof:{...proof,submissionId:'other'}}))
  const file = path.join(dir,hash(proof.key)+'.enc')
  const bytes = await readFile(file)
  const other = {...save,ticket:'second',proof:{...proof,key:'second:essay:root'}}
  await archive.request(other)
  await writeFile(path.join(root,'second',hash(other.proof.key)+'.enc'),bytes)
  await assert.rejects(archive.request(other))
  bytes[bytes.length-1] ^= 1
  await writeFile(file,bytes)
  await assert.rejects(archive.request(save))
  await assert.rejects(archive.request({action:'finalize', ticket, proofs:[proof], version:'v1', receivedAt:start, now:start}))
  assert.deepEqual(await readFile(file),bytes)
})

test('interrupted expiry resumes only with the matching encrypted manifest', async t => {
  const {dir,restart} = await fixture(t)
  await recordAnswerReceipt(ticket, proof.key, proof.hash, proof.submissionId, text)
  await recordAnswerReceipt(ticket, ticket+':role:item:2', hash('selected recording bytes'), 'sub-2', audio)
  assert.equal(await reconcile(),true)
  const moved = dir+'.expired'
  await rename(dir,moved)
  await unlink(path.join(moved,hash(proof.key)+'.enc'))
  const instance = restart()
  await assert.rejects(instance.request({
    ticket, action:'expire', proofs:[proof], receivedAt:start, now:expiry, version:'other',
  }))
  assert.equal((await readdir(moved)).length,2)
  assert.equal(await pruneSubmissionReceipts(expiry,session),3)
  await assert.rejects(readdir(moved),{code:'ENOENT'})
})

test('an absent archive alone cannot authorize deleting the associated receipts', async t => {
  const {dir} = await fixture(t)
  await recordAnswerReceipt(ticket,proof.key,proof.hash,proof.submissionId,text)
  assert.equal(await reconcile(),true)
  await rename(dir,dir+'.unavailable')
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  await rename(dir+'.unavailable',dir)
  assert.equal(await pruneSubmissionReceipts(expiry+1,session),2)
})

test('a restart between staging and receipt update rechecks the encrypted manifest', async t => {
  const {dir, restart} = await fixture(t)
  await recordAnswerReceipt(ticket,proof.key,proof.hash,proof.submissionId,text)
  assert.equal(await reconcile(),true)
  const invoke = window.kioskApi.recoveryArchive
  window.kioskApi.recoveryArchive = async message => {
    const success = await invoke(message)
    if (message.action === 'prepare-expiry') throw Error('quit after staging')
    return success
  }
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  assert.equal((await readdir(dir+'.expired')).length,2)
  restart()
  assert.equal(await pruneSubmissionReceipts(expiry+1,session),2)
  await assert.rejects(readdir(dir+'.expired'),{code:'ENOENT'})
})

test('lost IPC reply after file removal allows the same student to finish IndexedDB cleanup on restart', async t => {
  const {dir, restart} = await fixture(t)
  await recordAnswerReceipt(ticket,proof.key,proof.hash,proof.submissionId,text)
  assert.equal(await reconcile(),true)
  const invoke = window.kioskApi.recoveryArchive
  window.kioskApi.recoveryArchive = async message => {
    const success = await invoke(message)
    if (message.action === 'expire') throw Error('quit before IndexedDB cleanup')
    return success
  }
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  await assert.rejects(readdir(dir),{code:'ENOENT'})
  await assert.rejects(readdir(dir+'.expired'),{code:'ENOENT'})
  restart()
  assert.equal(await pruneSubmissionReceipts(expiry+1,{studentId,getStatus:async()=>{ throw Error('offline') }}),0)
  assert.equal(await pruneSubmissionReceipts(expiry+1,session),2)
  assert.equal(await pruneSubmissionReceipts(expiry+2,session),0)
})

test('retention clock cannot be started by an incident, malformed manifest or premature cleanup', async t => {
  const {dir,archive} = await fixture(t)
  await recordAnswerReceipt(ticket,proof.key,proof.hash,proof.submissionId,text)
  assert.equal(await reconcileSubmission(ticket,start,true,'v1',session.getStatus,studentId),false)
  assert.equal(await reconcileSubmission(ticket,start,false,'v1',async()=>({...status,requiredAnswers:[]}),studentId),false)
  assert.deepEqual(await readdir(dir),[hash(proof.key)+'.enc'])
  await assert.rejects(archive.request({ticket,action:'expire',proofs:[proof],version:'v1',receivedAt:start,now:expiry-1}))
  assert.equal(await pruneSubmissionReceipts(expiry,session),0)
  assert.equal(await reconcile(expiry),true)
  assert.equal(await pruneSubmissionReceipts(expiry+1,session),0)
})

test('server-issued ticket and shift select their own encrypted journals even after restart', async t => {
  const { root, restart } = await fixture(t)
  t.after(() => setExamAttemptStorageScope(null))
  const id = '11111111-1111-1111-1111-111111111111'
  const shiftId = '22222222-2222-2222-2222-222222222222'
  const storageNamespace = id + '_' + shiftId
  const { activateTicketStorage, currentAttemptScope } = await import('../node_modules/.tmp/test-dist/services/storage-scope.js')
  const load = () => activateTicketStorage({ id, shiftId, storageNamespace, examStartedAt: '2026-12-26T13:00:00Z' })
  await load()
  await saveWritingDraft({ ...draft, ticketId: id })
  setExamAttemptStorageScope(null)
  restart()
  await load()
  assert.equal(currentAttemptScope(), storageNamespace)
  assert.equal((await loadWritingDraft(id, 'essay', null)).writtenAnswerText, text)
  const answer = status.requiredAnswers[0]
  const remote = { ...status, storageNamespace, ticketId: id, totalSubmissions: 1, requiredAnswers: [answer,
    { questionId: 'empty', followUpIndex: 0, state: 'UNANSWERED' },
    { questionId: 'empty', followUpIndex: 1, state: 'UNANSWERED' }] }
  const verify = (changes = {}) => reconcileSubmission(id, start, false, 'v1', async () => ({ ...remote, ...changes }), studentId)
  assert.equal(await verify({ storageNamespace: id + '_' + id }), false)
  assert.equal(await verify({ requiredAnswers: [answer, { questionId: 'missing', followUpIndex: 0, state: 'MISSING_EVIDENCE' }] }), false)
  assert.ok(await loadWritingDraft(id, 'essay', null))
  assert.equal(await verify(), true)
  const folder = path.join(root, storageNamespace)
  assert.equal((await readdir(folder)).length, 2)
  setExamAttemptStorageScope(null)
  assert.equal(await pruneSubmissionReceipts(expiry, { studentId, getStatus: async () => ({ ...remote, storageNamespace: id + '_' + id }) }), 0)
  assert.equal(await pruneSubmissionReceipts(expiry, { studentId, getStatus: async () => remote }), 2)
  await assert.rejects(readdir(folder), { code: 'ENOENT' })
})

test('legacy V3 fallback only resumes an unambiguous existing ticket and keeps its encryption key', async t => {
  await fixture(t)
  t.after(() => setExamAttemptStorageScope(null))
  const id = '11111111-1111-1111-1111-111111111111'
  const shiftId = '22222222-2222-2222-2222-222222222222'
  const storageNamespace = id + '_' + shiftId
  const { activateTicketStorage, currentAttemptScope } = await import('../node_modules/.tmp/test-dist/services/storage-scope.js')
  const load = () => activateTicketStorage({ id, shiftId, storageNamespace, examStartedAt: '2026-12-26T13:00:00Z' })
  const legacy = 'a'.repeat(32)
  setExamAttemptStorageScope(legacy)
  await saveWritingDraft({ ...draft, ticketId: id })
  setExamAttemptStorageScope(null)
  await saveWritingDraft(draft)
  await load()
  assert.equal(currentAttemptScope(), legacy)
  assert.equal((await loadWritingDraft(id, 'essay', null)).writtenAnswerText, text)
  await activateTicketStorage({ id, shiftId, storageNamespace, examStartedAt: null })
  assert.equal(currentAttemptScope(), storageNamespace)
  setExamAttemptStorageScope(null)
  await saveWritingDraft({ ...draft, ticketId: id })
  await assert.rejects(load())
  assert.equal((await loadWritingDraft(id, 'essay', null)).writtenAnswerText, text)
})
