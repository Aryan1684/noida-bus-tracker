import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../frontend/community.html',import.meta.url),'utf8');
const script=readFileSync(new URL('../frontend/community-status.js',import.meta.url),'utf8');
const ref='a'.repeat(32);
test('tracking-only page retains form and rejection reason',()=>{
  assert.match(html,/How feedback is handled/);
  assert.match(html,/>Track now<\/button>/);
  assert.match(html,/id="receipt-reason" hidden/);
  assert.doesNotMatch(html,/Release information|Share your feedback|published-release/);
});
test('linked reference prefills, loads once, and exposes rejection reason as text',async()=>{
  const nodes={};
  for(const id of ['receipt','receipt-status','receipt-reason','receipt-reason-text'])nodes[id]={value:'',textContent:'',hidden:true,classList:{add(){},remove(){}}};
  const button={disabled:false,textContent:'Track now'};
  nodes['receipt-form']={querySelector:()=>button,reportValidity:()=>nodes.receipt.value===ref};
  const calls=[];
  vm.runInNewContext(script,{
    document:{getElementById:id=>nodes[id]},location:{hash:'#'+ref},
    window:{NoidaApiConfig:{baseUrl:'https://example.test'}},AbortSignal,
    fetch:async url=>{calls.push(url);return {ok:true,json:async()=>({status:'rejected',updated_at:100,rejection_reason:'Not currently feasible.'})}}
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes.receipt.value,ref);
  assert.deepEqual(calls,['https://example.test/api/feedback-status?reference='+ref]);
  assert.match(nodes['receipt-status'].textContent,/Rejected/);
  assert.equal(nodes['receipt-reason'].hidden,false);
  assert.equal(nodes['receipt-reason-text'].textContent,'Not currently feasible.');
  assert.equal(button.textContent,'Track now');
  assert.equal(button.disabled,false);
});
