import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync,readFileSync } from 'node:fs';
import { makeWorker } from '../worker/index.mjs';
import { redactBotAudit,beginBotAudit,recordBotAudit,finishBotAudit,auditBotServices,pruneBotAudit,BOT_AUDIT_RETENTION_MS } from '../worker/bot-audit.mjs';
import { today,moveDate,timeAt } from '../public/domain.mjs';

const root=new URL('../',import.meta.url),db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for(const name of readdirSync(new URL('migrations/',root)).filter(name=>name.endsWith('.sql')).sort())db.exec(readFileSync(new URL(`migrations/${name}`,root),'utf8'));
let failEvents=false;
class AuditStatement {
  constructor(sql,values=[]) {this.sql=sql;this.values=values;}
  bind(...values){return new AuditStatement(this.sql,values);}
  async first(){return db.prepare(this.sql).get(...this.values)??null;}
  async all(){return {results:db.prepare(this.sql).all(...this.values)};}
  async run(){return {meta:db.prepare(this.sql).run(...this.values)};}
}
const DB={prepare:sql=>{if(failEvents&&sql.includes('INSERT INTO bot_interaction_events'))throw new Error('Fixture journal unavailable');return new AuditStatement(sql);},batch:async rows=>{const result=[];for(const row of rows)result.push(await row.all());return result;}};
const realNow=Date.now,realFetch=globalThis.fetch;let now=timeAt(today(),15*60);
Date.now=()=>now;db.function('unixepoch',()=>Math.floor(now/1000));
const token='100000000:'+('a'.repeat(30)),key='sk-'+('b'.repeat(25));
const env={DB,TELEGRAM_BOT_TOKEN:token,TELEGRAM_WEBHOOK_SECRET:'fixture-hook-secret',LETOVO_API_KEY:key};
db.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)').run('42','','audit_fixture','Игрок','Тестовый',Math.floor(now/1000));
const outgoing=[];let modelCalls=0,modelFails=false;
globalThis.fetch=async(url,options)=>{
  if(String(url)==='https://llm.letovo.site/api/chat/completions'){
    modelCalls++;if(modelFails)throw new Error('Fixture model failure');
    return Response.json({choices:[{message:{content:JSON.stringify({intent:'search',sport:'Теннис',date:moveDate(today(now),1),duration:60,reply:'Подберу варианты.'})},finish_reason:'stop'}]});
  }
  const method=String(url).split('/').at(-1),body=JSON.parse(options.body);outgoing.push({method,body});
  return Response.json({ok:true,result:{message_id:outgoing.length}});
};
const worker=makeWorker({});
async function update(id,text){return worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:id,message:{from:{id:42,username:'audit_fixture'},chat:{id:42,type:'private'},text}})}),env,{});}
const allRows=()=>db.prepare('SELECT * FROM bot_interactions').all();
const allEvents=()=>db.prepare('SELECT * FROM bot_interaction_events').all();
try {
  const input=`Найди теннис завтра. Случайно вставленный ключ ${key} и токен ${token}`;
  await Promise.all([update(100,input),update(100,input)]);
  assert.equal(modelCalls,1,'Retry must not duplicate model/tool processing');
  let row=allRows()[0];assert.equal(row.delivery_count,2);assert.equal(row.outcome,'completed');
  const events=allEvents().filter(event=>event.interaction_id===row.id);
  assert.ok(events.some(event=>event.phase==='plan'));
  assert.ok(events.some(event=>event.phase==='tool_result'&&JSON.parse(event.details).method==='availability'));
  assert.ok(events.some(event=>event.phase==='delivery'&&JSON.parse(event.details).method==='sendMessage'));
  const serialized=JSON.stringify({rows:allRows(),events:allEvents()});
  assert.ok(!serialized.includes(key));assert.ok(!serialized.includes(token));assert.ok(!serialized.includes(env.TELEGRAM_WEBHOOK_SECRET));
  const redacted=JSON.stringify(redactBotAudit({nested:{authorization:'Bearer fixture-secret',file_path:'voice/private.ogg'},text:`${encodeURIComponent(token)} ${encodeURIComponent(key)} Bearer%20secret-value`,initData:'private-auth'}));
  assert.ok(!redacted.includes('fixture-secret'));assert.ok(!redacted.includes('voice/private.ogg'));assert.ok(!redacted.includes(encodeURIComponent(token)));assert.ok(!redacted.includes(encodeURIComponent(key)));assert.ok(!redacted.includes('secret-value'));

  const trace=await beginBotAudit(env,{update_id:101,message:{from:{id:42},chat:{id:42,type:'private'},text:'Диагностика'}});
  const traced={...env,BOT_AUDIT:trace};
  const wrapped=auditBotServices(traced,{snapshot:async()=>({currentDate:today(now),friends:[{username:'FRIEND_LIST_NOT_TO_LOG'}],mine:[{id:'PRIVATE_BOOKING_NOT_TO_LOG'}],profile:{profileComplete:true}})});
  assert.equal((await wrapped.snapshot('42')).friends.length,1);
  await recordBotAudit(traced,'large',{data:Array.from({length:20},()=>({text:'x'.repeat(4000)}))});
  assert.doesNotThrow(()=>allEvents().forEach(event=>JSON.parse(event.details)),'Bounded event JSON stays valid');
  assert.ok(!JSON.stringify(allEvents()).includes('FRIEND_LIST_NOT_TO_LOG'));assert.ok(!JSON.stringify(allEvents()).includes('PRIVATE_BOOKING_NOT_TO_LOG'));
  await finishBotAudit(traced,204);

  failEvents=true;now+=6*60_000;
  const before=outgoing.length;await update(102,'/start');
  assert.ok(outgoing.length>before,'Journal failure must not stop replies');failEvents=false;
  modelFails=true;await update(103,'Найди игру завтра');
  assert.equal(db.prepare('SELECT outcome,failure_stage FROM bot_interactions WHERE telegram_update_id=103').get().failure_stage,'model');

  db.prepare("INSERT INTO bot_interactions(id,kind,input_type,started_at,last_seen_at,outcome) VALUES('expired','message','text',?,?,'completed')").run(now-BOT_AUDIT_RETENTION_MS-1,now);
  db.prepare("INSERT INTO bot_interaction_events(interaction_id,phase,details,created_at) VALUES('expired','input','{}',?)").run(now);
  await pruneBotAudit(env,now);
  assert.equal(db.prepare("SELECT id FROM bot_interactions WHERE id='expired'").get(),undefined);
  assert.equal(db.prepare("SELECT id FROM bot_interaction_events WHERE interaction_id='expired'").get(),undefined,'Retention cascades to events');
  assert.ok(db.prepare('SELECT id FROM bot_interactions WHERE telegram_update_id=100').get(),'Keep recent interactions');
} finally {Date.now=realNow;globalThis.fetch=realFetch;db.close();}
console.log('Bot journal passed: linked input/plan/tools/reply, retry deduplication, secret redaction, bounded JSON, minimal snapshots, fail-open writes, errors and 30-day cleanup');
