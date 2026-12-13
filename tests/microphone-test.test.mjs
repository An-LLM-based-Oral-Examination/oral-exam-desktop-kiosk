import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import test from 'node:test'
const require=createRequire(import.meta.url)
const {createMicrophoneSignalTracker}=require('../node_modules/.tmp/test-dist/utils/microphone-test.js')

test('microphone requires two seconds of sampled sound before passing',()=>{
 const observe=createMicrophoneSignalTracker()
 for(let t=0;t<2000;t+=20)assert.equal(observe(65,t),false)
 assert.equal(observe(65,2000),true)
})
test('silence and a brief noise do not pass; separate sound intervals accumulate',()=>{
 const observe=createMicrophoneSignalTracker()
 for(let t=0;t<=1000;t+=20)assert.equal(observe(65,t),false)
 for(let t=1020;t<=2000;t+=20)assert.equal(observe(50,t),false)
 for(let t=2020;t<3020;t+=20)assert.equal(observe(65,t),false)
 assert.equal(observe(65,3020),true)
 const brief=createMicrophoneSignalTracker()
 assert.equal(brief(65,0),false)
 for(let t=20;t<=5000;t+=20)assert.equal(brief(0,t),false)
})
test('a background delay cannot count as two seconds of microphone input',()=>{
 const observe=createMicrophoneSignalTracker()
 assert.equal(observe(65,0),false)
 assert.equal(observe(65,5000),false)
})
