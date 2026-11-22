import assert from 'node:assert/strict';
import { createReplyStream } from '../worker/reply-stream.mjs';

let now=0;
const calls=[],telegram=async(method,body)=>{calls.push({method,body,at:now});return {ok:true};};
const pause=async ms=>{now+=ms;};
const inline=createReplyStream({telegram,inlineMessageId:'fixture-inline',now:()=>now,pause});
await inline.progress('Разбираю запрос…');
assert.equal(calls.length,0,'Do not immediately edit the just-created guest acknowledgement');
now=2000;
await inline.progress('Проверяю свободное время…');
assert.equal(calls.at(-1).body.text,'Проверяю свободное время…');
const full='🎾 Проверил площадки. '.repeat(80);
await inline.finish(full,{reply_markup:{inline_keyboard:[[{text:'Подтвердить',callback_data:'fixture'}]]}});
assert.equal(calls.at(-1).body.text,full);
assert.equal(calls.at(-1).body.inline_message_id,'fixture-inline');
assert.equal(calls.at(-1).body.reply_markup.inline_keyboard[0][0].text,'Подтвердить');
assert.ok(calls.slice(0,-1).every(call=>call.body.reply_markup.inline_keyboard.length===0),'No action buttons in partial replies');
for(let index=1;index<calls.length;index++)assert.ok(calls[index].at-calls[index-1].at>=1100,'Rate-limited edits');
assert.ok(calls.every(call=>!/[\ud800-\udbff]$/.test(call.body.text)),'No split Unicode surrogates');
const finished=calls.length;await inline.progress('Поздний статус');assert.equal(calls.length,finished,'No stale progress after final answer');

calls.length=0;now=0;
const realStream=createReplyStream({telegram,inlineMessageId:'stream-inline',now:()=>now,pause});
now=2000;await realStream.partial('Привет, я');
now=3300;await realStream.partial('Привет, я тут.');
await realStream.progress('Готовлю ответ…');
assert.equal(calls.at(-1).body.text,'Привет, я тут.','A status must not overwrite streamed public content');
await realStream.finish('Привет, я тут.');
assert.equal(calls.length,3,'Already streamed replies do not replay a decorative reveal');

calls.length=0;now=0;
const privateStream=createReplyStream({telegram,chatId:42,now:()=>now,pause});
await privateStream.progress('Разбираю запрос…');
assert.equal(calls[0].method,'sendMessageDraft');
now=4000;
await privateStream.finish(full);
assert.equal(calls.at(-1).method,'sendMessage');
assert.equal(calls.at(-1).body.text,full,'Drafts must be persisted by a final message');
const draftIds=calls.filter(call=>call.method==='sendMessageDraft').map(call=>call.body.draft_id);
assert.equal(new Set(draftIds).size,1,'Reuse one animated draft');

calls.length=0;now=0;
const unsupported=async(method,body)=>{calls.push({method,body});return {ok:method!=='sendMessageDraft',error_code:400};};
const fallback=createReplyStream({telegram:unsupported,chatId:42,now:()=>now,pause});
await fallback.progress('Готовлю ответ…');now=4000;await fallback.finish(full);
assert.equal(calls.at(-1).method,'sendMessage','Unsupported draft mode still delivers the final response');

let retries=0;calls.length=0;now=0;
const limited=createReplyStream({inlineMessageId:'rate-fixture',now:()=>now,pause,telegram:async(method,body)=>{
  calls.push({method,body});return ++retries===1?{ok:false,error_code:429,parameters:{retry_after:2}}:{ok:true};
}});
await limited.finish('Короткий итог');
assert.equal(retries,2);assert.ok(now>=2000,'Respect Telegram retry_after on final delivery');
console.log('Reply stream passed: staged edits/drafts, throttling, complete Unicode, final-only buttons, persistence, draft fallback and final retry');
