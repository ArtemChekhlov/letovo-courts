import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { trimAiHistory,packAiPrompt,aiContextBytes,aiMessageTokenUpperBound } from '../worker/assistant-context.mjs';
import { AI_INPUT_TOKEN_LIMIT,AI_MAX_OUTPUT_TOKENS,AI_HISTORY_STORAGE_BYTES } from '../worker/assistant-llm.mjs';
import { beginSharedHistory,finishSharedHistory,loadSharedHistory } from '../worker/assistant-history.mjs';

assert.equal(AI_INPUT_TOKEN_LIMIT,262144,'Use the school gateway cap rather than the upstream 1M advertisement');
const history=Array.from({length:200},(_,index)=>[
  {role:'user',content:`Вопрос ${index}: `+'Я😀\\"'.repeat(450),createdAt:index*2},
  {role:'assistant',content:`Ответ ${index}: `+'Ответ. '.repeat(200),createdAt:index*2+1},
]).flat();
const stored=trimAiHistory(history,AI_HISTORY_STORAGE_BYTES);
assert.ok(stored.length>40,'Increase usable memory beyond forty messages');
assert.ok(stored.length<history.length,'Storage remains bounded');
assert.equal(stored.length%2,0);assert.equal(stored[0].role,'user');
assert.equal(stored.at(-1).content,history.at(-1).content);
assert.ok(aiContextBytes(JSON.stringify(stored))<AI_HISTORY_STORAGE_BYTES,'Private JSON fits the conservative storage budget');
const options={system:'Инструкции. '.repeat(800),context:JSON.stringify({pendingTask:'Актуальные условия. '.repeat(300)}),text:'Текущий запрос',history:stored,
  inputTokenLimit:AI_INPUT_TOKEN_LIMIT,outputTokenLimit:AI_MAX_OUTPUT_TOKENS};
const packed=packAiPrompt(options);
assert.equal(packed[0].content,options.system);assert.equal(packed[1].content,'Context: '+options.context);
assert.equal(packed.at(-1).content,options.text);
assert.ok(packed.reduce((sum,message)=>sum+aiMessageTokenUpperBound(message),0)+AI_MAX_OUTPUT_TOKENS+4096<=AI_INPUT_TOKEN_LIMIT);
assert.equal(packed.slice(2,-1).length%2,0,'Trim whole turns, never leave an orphan answer');
assert.ok(packed.some(message=>message.content===stored.at(-1).content),'Newest turn survives prompt overhead');

// Exact boundary, including instructions, current query, response and framing.
const tiny={system:'S',context:'{}',text:'U',history:[{role:'user',content:'Q'},{role:'assistant',content:'A'}],outputTokenLimit:7,reserveTokens:9};
const exact=[{role:'system',content:'S'},{role:'system',content:'Context: {}'},...tiny.history,{role:'user',content:'U'}]
  .reduce((sum,message)=>sum+aiMessageTokenUpperBound(message),0)+16;
assert.equal(packAiPrompt({...tiny,inputTokenLimit:exact}).length,5);
assert.equal(packAiPrompt({...tiny,inputTokenLimit:exact-1}).length,3,'One byte over drops the full oldest turn');
assert.throws(()=>packAiPrompt({...tiny,system:'x'.repeat(AI_INPUT_TOKEN_LIMIT),inputTokenLimit:AI_INPUT_TOKEN_LIMIT}),/превышают/);
assert.equal(trimAiHistory([{role:'assistant',content:'orphan'},...tiny.history],10000).length,2);
const clipped=trimAiHistory([{role:'user',content:'a'.repeat(3999)+'😀'}],100000);
assert.ok(!/[\ud800-\udbff]$/.test(clipped[0].content),'Do not split a Unicode surrogate at the message limit');
const waiting=trimAiHistory([{role:'user',content:'Друг ждёт',actorId:'1'},{role:'user',content:'Мой вопрос',actorId:'2'},
  {role:'assistant',content:'Мой ответ',actorId:'2'}],10000);
assert.equal(waiting.length,3,'Keep another participant’s in-flight question');

// Shared SQLite pruning uses actual UTF-8 bytes and preserves entire rows.
const db=new DatabaseSync(':memory:'),root=new URL('../',import.meta.url);
for(const file of readdirSync(new URL('migrations/',root)).filter(name=>name.endsWith('.sql')).sort())db.exec(readFileSync(new URL('migrations/'+file,root),'utf8'));
class ContextStatement {
  constructor(sql,values=[]){this.sql=sql;this.values=values;}
  bind(...values){return new ContextStatement(this.sql,values);}
  async first(){return db.prepare(this.sql).get(...this.values)??null;}
  async all(){return {results:db.prepare(this.sql).all(...this.values)};}
  async run(){return {meta:db.prepare(this.sql).run(...this.values)};}
}
const env={DB:{prepare:sql=>new ContextStatement(sql)}},scope='chat:group:context-fixture:0',now=Date.now();
for(let index=0;index<120;index++)db.prepare('INSERT INTO ai_chat_history(scope,actor_id,author_name,user_text,user_text_full,assistant_text,requested_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
  .run(scope,'42','Тестовый участник',`old-${index} `+'Я'.repeat(1900),`old-${index} `+'Я'.repeat(3900),'А'.repeat(3900),now+index,now+index);
const id=await beginSharedHistory(env,scope,{id:42,first_name:'Тест'},'newest-user',now+121);
await finishSharedHistory(env,id,['newest-answer'],now+122);
const cost=db.prepare(`SELECT sum(length(CAST(coalesce(user_text_full,user_text) AS BLOB))+length(CAST(coalesce(assistant_text,'') AS BLOB))
  +2*length(CAST(author_name AS BLOB))+512) cost FROM ai_chat_history WHERE scope=?`).get(scope).cost;
assert.ok(cost<=AI_HISTORY_STORAGE_BYTES);
const shared=await loadSharedHistory(env,scope,-1);
assert.equal(shared.length%2,0);assert.equal(shared.at(-2).content,'newest-user');assert.equal(shared.at(-1).content,'newest-answer');
assert.ok(!shared.some(message=>message.content.startsWith('old-0 ')),'Trim the oldest rows first');
assert.ok(db.prepare('SELECT count(*) n FROM ai_chat_history WHERE scope=?').get(scope).n<120);
db.close();
console.log('Context budget passed: school 256K cap, complete newest turns, UTF-8/framing/output reserves, bounded private JSON and shared SQL pruning');
