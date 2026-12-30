import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url)
const {parseFollowUpOutcome,followUpCompletionNotice}=require('../node_modules/.tmp/test-dist/utils/follow-up-status.js')
const {ApiClient}=require('../node_modules/.tmp/test-dist/services/api.js')

test('roleplay retries keep the same submission, idempotent ordinal and server attempt count', async () => {
  const original = globalThis.fetch
  const urls = []
  try {
    const api = new ApiClient({ baseUrl: 'http://localhost/api/v1' })
    for (const attempt of [undefined, 1, 1, 2]) {
      globalThis.fetch = async (url, init) => {
        assert.equal(init.method, 'POST')
        assert.equal(init.body, undefined)
        urls.push(String(url).split('/submissions/')[1])
        return Response.json({ outcome: 'SYSTEM_ERROR', parentSubmissionId: 's', questionId: 'q', retryAttempts: attempt ?? 0 })
      }
      const result = await api.requestNextFollowUp('t', 's', undefined, attempt)
      assert.equal(result.retryAttempts, attempt ?? 0)
    }
    assert.deepEqual(urls, ['s/next-followup', 's/next-followup?retryAttempt=1', 's/next-followup?retryAttempt=1', 's/next-followup?retryAttempt=2'])
  } finally { globalThis.fetch = original }
})

test('an incomplete retry counter is unknown until reconciled, never an extra retry', async () => {
  const original = globalThis.fetch
  try {
    const api = new ApiClient({ baseUrl: 'http://localhost/api/v1' })
    for (const retryAttempts of [undefined, null, -1, 3, '0']) {
      globalThis.fetch = async () => Response.json({
        outcome: 'SYSTEM_ERROR', parentSubmissionId: 's', questionId: 'q', retryAttempts,
      })
      const result = await api.requestNextFollowUp('t', 's')
      assert.equal(result.retryAttempts, undefined)
    }
  } finally { globalThis.fetch = original }
})

test('follow-up outcome keeps system error separate from not-required and legacy unknown',()=>{
 assert.match(followUpCompletionNotice('SYSTEM_ERROR'),/sự cố hệ thống/)
 assert.doesNotMatch(followUpCompletionNotice('SYSTEM_ERROR'),/đã hoàn thành Bài/)
 assert.match(followUpCompletionNotice('NOT_REQUIRED'),/Không có câu hỏi phụ cho câu trả lời này/)
 assert.match(followUpCompletionNotice('TIME_EXPIRED'),/Không còn đủ thời gian/)
 assert.match(followUpCompletionNotice('GENERATED'),/sự cố hệ thống/)
 assert.doesNotMatch(followUpCompletionNotice(null),/đã hoàn thành Bài|sự cố/)
 for (const outcome of ['SYSTEM_ERROR','TIME_EXPIRED','NOT_REQUIRED',null]) {
   assert.doesNotMatch(followUpCompletionNotice(outcome), /đã được lưu/)
 }
 assert.equal(parseFollowUpOutcome('UNKNOWN'),null)
 assert.equal(parseFollowUpOutcome({message:'API key'}),null)
})

test('API retains terminal follow-up outcomes and handles an older backend response',async()=>{
 const original=globalThis.fetch
 try{
  const api=new ApiClient({baseUrl:'http://localhost/api/v1'})
  for(const outcome of ['SYSTEM_ERROR','NOT_REQUIRED','GENERATED','TIME_EXPIRED','PROCESSING',undefined]){
   globalThis.fetch=async()=>new Response(JSON.stringify({hasMoreFollowUp:outcome==='GENERATED',isProcessing:outcome==='PROCESSING',outcome,followUpIndex:0,maxFollowUpQuestions:1,parentSubmissionId:'s',questionId:'q',followUpPrompt:outcome==='GENERATED'?'Explain why?':null}),{status:200,headers:{'Content-Type':'application/json'}})
   const result=await api.requestNextFollowUp('ticket','s')
   assert.equal(result.outcome,outcome??null)
   assert.equal(result.hasMoreFollowUp,outcome==='GENERATED')
  }
 }finally{globalThis.fetch=original}
})
