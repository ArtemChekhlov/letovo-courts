import assert from 'node:assert/strict';
import { assistantPublicReply, readAssistantCompletion } from '../worker/assistant-stream.mjs';
import { aiPlan } from '../worker/assistant-llm.mjs';

const encode=new TextEncoder();
const frame=delta=>'data: '+JSON.stringify({choices:[{index:0,delta}]})+'\r\n\r\n';
const end='data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
const publicReply='Привет, 🎾! Могу помочь выбрать время. «Корт» — это площадка.';
const raw=JSON.stringify({intent:'chat',date:null,reply:publicReply});
const bytes=encode.encode(': keepalive\r\n\r\n'+frame({role:'assistant',reasoning_content:'PRIVATE_REASONING_MARKER'})+
  [...raw].map(content=>frame({content})).join('')+end);
const response=new Response(new ReadableStream({start(controller){
  // Exercise splits inside UTF-8 characters, JSON escapes, lines and events.
  for(let index=0;index<bytes.length;index+=7)controller.enqueue(bytes.slice(index,index+7));
  controller.close();
}}),{headers:{'content-type':'text/event-stream'}});
const previews=[];
const result=await readAssistantCompletion(response,{onReply:text=>previews.push(text),validatePrefix:p=>p});
assert.equal(result,raw);assert.equal(previews.at(-1),publicReply);
assert.ok(previews.length>3);assert.ok(previews.every(text=>publicReply.startsWith(text)));
assert.ok(previews.every(text=>!/[\ud800-\udbff]$/.test(text)&&!text.includes('PRIVATE_REASONING_MARKER')));
assert.equal(assistantPublicReply('{"intent":"book","reply":"Уже забронировал',p=>p),null,'Never preview action promises');
assert.equal(assistantPublicReply('{"reply":"Привет',p=>p),null,'Require a previously parsed chat intent');
assert.equal(assistantPublicReply('{"intent":"chat","intent":"chat","reply":"Привет',p=>p),null,'Reject duplicate prefix keys');
assert.equal(assistantPublicReply('{"intent":"chat","reply":"Привет", "intent":"book"}',p=>p),null,'Reply must be last');
assert.equal(assistantPublicReply('{"intent":"chat","reply":"Привет\\uD83C',p=>p),'Привет','Do not preview half a Unicode escape');
assert.equal(assistantPublicReply('{"intent":"chat","reply":"Привет\\uD83C\\uDFBE',p=>p),'Привет🎾');
assert.equal(assistantPublicReply('{"intent":"chat","reply":"Привет',()=>{throw new Error();}),null,'Validate prefix before preview');
assert.equal(assistantPublicReply('{"intent":"chat","reply":"Нет\\nконтролей',p=>p),null,'Apply final reply control-character rules');

const realFetch=globalThis.fetch;
let controller,seenPreview;
const firstPreview=new Promise(resolve=>seenPreview=resolve);
globalThis.fetch=async(url,options)=>{
  const request=JSON.parse(options.body);
  assert.equal(request.stream,true);assert.equal(request.model,'deepseek-v4-flash');
  assert.equal(request.thinking.type,'disabled');
  return new Response(new ReadableStream({start(c){controller=c;c.enqueue(encode.encode(frame({content:'{"intent":"chat","date":null,"reply":"Привет, я'})));}}),
    {headers:{'content-type':'text/event-stream; charset=utf-8'}});
};
let settled=false;
const planPromise=aiPlan('Привет',{currentDate:'2026-11-22',venues:[]},[],{LETOVO_API_KEY:'fixture'},
  {onReply:reply=>seenPreview(reply)}).finally(()=>{settled=true;});
assert.equal(await firstPreview,'Привет, я');assert.equal(settled,false,'Display public content before generation completes');
controller.enqueue(encode.encode(frame({content:' тут"}'})+end));controller.close();
assert.equal((await planPromise).reply,'Привет, я тут');

async function completion(source){return new Response(source,{headers:{'content-type':'text/event-stream'}});}
const actionPreviews=[];
await readAssistantCompletion(await completion(frame({content:'{"intent":"book","date":"2026-11-23","reply":"Готово"}'})+end),
  {onReply:t=>actionPreviews.push(t),validatePrefix:p=>p});
assert.equal(actionPreviews.length,0);
await assert.rejects(()=>readAssistantCompletion(new Response(frame({content:'{"intent":"chat","reply":"Не закончил'}),{headers:{'content-type':'text/event-stream'}})),/оборвался/);
await assert.rejects(()=>readAssistantCompletion(new Response('data: {bad}\n\n',{headers:{'content-type':'text/event-stream'}})),/Некорректный/);
await assert.rejects(()=>readAssistantCompletion(new Response('data: {"error":{"message":"provider failed"}}\n\n',{headers:{'content-type':'text/event-stream'}})),/прервал/);
await assert.rejects(()=>readAssistantCompletion(new Response(frame({content:raw})+'data: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})),/не закончен/);
assert.equal(await readAssistantCompletion(await completion(frame({content:raw})+end),{onReply:()=>{throw new Error('preview unavailable');},validatePrefix:p=>p}),raw,'Preview failure is nonfatal');
assert.equal(await readAssistantCompletion(Response.json({choices:[{message:{content:raw}}]})),raw,'Accept gateways that return JSON');
globalThis.fetch=realFetch;
console.log('School SSE passed: real early public chat deltas, split UTF-8/events/escapes, hidden reasoning/action plans, prefix validation, broken streams and JSON fallback');
