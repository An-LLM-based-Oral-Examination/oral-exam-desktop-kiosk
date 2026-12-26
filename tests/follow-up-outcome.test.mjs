import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url)
const {parseFollowUpOutcome,followUpCompletionNotice}=require('../node_modules/.tmp/test-dist/utils/follow-up-status.js')
const {ApiClient}=require('../node_modules/.tmp/test-dist/services/api.js')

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
