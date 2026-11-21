import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi, runVenueWatches, assistantServices, sendReminders, respondAttendanceFromBot, reviewJoinFromBot, reviewWaitlistFromBot } from '../worker/api.mjs';
import { handleAiUpdate, runAiGroupSuggestions } from '../worker/assistant.mjs';
import { aiPlan } from '../worker/assistant-llm.mjs';
import { makeWorker } from '../worker/index.mjs';
import { moveDate, today, timeAt, weekStart } from '../public/domain.mjs';
const root = new URL('../', import.meta.url).pathname;
const sqlite=new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys = ON');
for(const name of readdirSync(root+'/migrations').filter(x=>x.endsWith('.sql')).sort()) sqlite.exec(readFileSync(root+'/migrations/'+name,'utf8'));
class Statement {
  constructor(sql,params=[]){this.sql=sql;this.params=params;}
  bind(...params){return new Statement(this.sql,params);}
  async all(){return {results:sqlite.prepare(this.sql).all(...this.params),success:true};}
  async first(){return sqlite.prepare(this.sql).get(...this.params)??null;}
  async run(){return {results:[],meta:sqlite.prepare(this.sql).run(...this.params),success:true};}
}
const DB={prepare:sql=>new Statement(sql),batch:async statements=>{sqlite.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.all());sqlite.exec('COMMIT');return results;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};

let now=Date.parse(today()+'T15:00:00+03:00');
const realNow=Date.now;
Date.now=()=>now;
sqlite.function('unixepoch',()=>Math.floor(now/1000));
const current=today(now);
const token='100000000:local_fixture_key';
const env={DB,TELEGRAM_BOT_TOKEN:token,TELEGRAM_WEBHOOK_SECRET:'local-fixture-webhook',REMINDERS_ENABLED:'1'};
for(const id of ['42','43','44','45']) sqlite.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at,reminders) VALUES(?,?,?,?,?,?,1)').run(id,'','fixture_'+id,'Игрок','Тестовый',Math.floor(now/1000));
const messages=[];
globalThis.fetch=async(url,options)=>{messages.push({method:String(url).split('/').at(-1),body:JSON.parse(options.body)});return Response.json({ok:true,result:{message_id:messages.length}});};
function signed(id){const params=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:Number(id),username:'fixture_'+id})});params.sort();const key=createHmac('sha256','WebAppData').update(token).digest();params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));return params.toString();}
async function call(path,body={},id='42'){const response=await handleApi(new Request('https://fixture.invalid/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:current,initData:signed(id),...body})}),env);return {status:response.status,body:await response.json()};}
async function action(name,data,id='42'){return call('action',{action:name,data},id);}


env.LETOVO_API_KEY='fixture-school-key';
const day=moveDate(current,1);
let modelCalls=0,voiceCalls=0,plan={intent:'search',date:day,sport:'Теннис',startMinute:600,endMinute:720,duration:60,reply:'Нашёл варианты.'};
let transcript='Отмени мою бронь на теннис завтра в 11:00';
globalThis.fetch=async(url,options={})=>{
 url=String(url);
 if(url==='https://llm.letovo.site/api/chat/completions'){
  assert.equal(options.redirect,'manual','Workers supports manual redirects, never error/follow with a bearer key');
  modelCalls++;const payload=JSON.parse(options.body);assert.equal(payload.model,'deepseek-v4-flash');assert.equal(options.headers.Authorization,'Bearer fixture-school-key');
  assert.ok(!JSON.stringify(payload.messages).includes('fixture_43'),'No other player identifiers in model context');
  return Response.json({choices:[{message:{content:typeof plan==='string'?plan:JSON.stringify(plan)},finish_reason:'stop'}]});
 }
 if(url==='https://llm.letovo.site/api/v1/audio/transcriptions'){assert.equal(options.redirect,'manual');voiceCalls++;assert.ok(options.body instanceof FormData);return Response.json({text:transcript});}
 if(url.includes('/file/bot')){assert.equal(options.redirect,'manual');return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/ogg'}});}
 const method=url.split('/').at(-1),body=JSON.parse(options.body);messages.push({method,body});
 return Response.json({ok:true,result:method==='getFile'?{file_path:'voice/test.ogg'}:method==='getChatMember'?{status:body.user_id===42?'administrator':'member'}:{message_id:messages.length}});
};
const worker=makeWorker({});
let sequence=1;
async function update(payload){return worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:sequence++,...payload})}),env,{});}
const message=(text,chatId=42,from=42)=>({message_id:100+sequence,from:{id:from},chat:{id:chatId,type:chatId<0?'supergroup':'private'},text});

const services=assistantServices(env);
const base={date:day,maxParticipants:6,minParticipants:2,visibility:'open',audience:'all'};
const first=await services.book('42',{...base,venueId:'tennis-1',startMinute:600,endMinute:660});
const second=await services.book('42',{...base,venueId:'volleyball',startMinute:900,endMinute:960});
const foreign=await services.book('43',{...base,venueId:'multi',startMinute:1080,endMinute:1140});
for(const [id,user,status] of [['participant','44','accepted'],['pending','45','pending']])sqlite.prepare('INSERT INTO join_requests(id,booking_id,user_id,status) VALUES(?,?,?,?)').run(id,second.id,user,status);
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('foreign-member',?,'42','accepted')").run(foreign.id);
const live='00000000-0000-4000-8000-000000000111';
sqlite.prepare(`INSERT INTO bookings(id,host_id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,max_participants) VALUES(?,'42','stadium',?,870,930,?,?,'closed',4)`).run(live,current,timeAt(current,870),timeAt(current,930));
const exists=id=>Boolean(sqlite.prepare('SELECT id FROM bookings WHERE id=?').get(id));
const cb=(data,actor=42,chat=42)=>({id:'cb-'+sequence,from:{id:actor},data,message:{message_id:200,chat:{id:chat,type:chat<0?'supergroup':'private'}}});
const choose=()=>messages.filter(m=>m.method==='sendMessage'&&m.body.text.startsWith('Какую бронь отменить?')).at(-1);
plan={intent:'cancel',reply:'Уточни время.'};
await update({message:message('Отмени мою бронь на теннис 1 января 2027 в 06:00')});
assert.ok(exists(first.id)&&exists(second.id),'Missing parsed constraints cannot turn a precise request into cancellation of an arbitrary booking');
plan={intent:'cancel',bookingId:first.id,date:day,venueId:'tennis-1',startMinute:600,endMinute:660,reply:'Отменю бронь.'};
await update({message:message('Отмени бронь')});
assert.ok(exists(first.id)&&exists(second.id)&&exists(live));
assert.equal(choose().body.reply_markup.inline_keyboard.filter(row=>row[0].callback_data).length,2,'Vague request must offer all owned future bookings even if model picked an arbitrary ID');
const stale=choose().body.reply_markup.inline_keyboard[0][0].callback_data;
await update({callback_query:cb(stale,43)});assert.ok(exists(first.id),'Foreign user cannot use cancellation choice');
await update({callback_query:cb(stale,42,-99)});assert.ok(exists(first.id),'Cancellation choice belongs to its original chat');
let result=await action('reschedule',{bookingId:first.id,date:day,startMinute:660,endMinute:720,revision:0});assert.equal(result.status,200);
await update({callback_query:cb(stale)});assert.ok(exists(first.id),'Old cancel button cannot delete rescheduled booking');
await update({message:message('Не отменяй мою бронь')});assert.ok(exists(first.id)&&exists(second.id),'Negation must never cancel even with incorrect model intent');
await update({message:message('Как отменить мою бронь?')});assert.ok(exists(first.id)&&exists(second.id),'A how-to question is not a cancellation request');
await update({message:message('Отмени мою бронь')});
const options=choose().body.reply_markup.inline_keyboard;
const cancelSecond=options.find(row=>row[0].text.includes('Волейбольная')).at(0).callback_data;
await Promise.all([update({callback_query:cb(cancelSecond)}),update({callback_query:cb(cancelSecond)})]);
assert.equal(exists(second.id),false);assert.ok(exists(first.id)&&exists(foreign.id)&&exists(live));
assert.equal(messages.filter(m=>m.body.text?.includes('Организатор отменил игру.')).length,2,'Accepted participant and pending applicant each receive exactly one cancellation notice');
assert.equal(sqlite.prepare("SELECT count(*) n FROM booking_events WHERE booking_id=? AND kind='cancel'").get(second.id).n,2);
await update({callback_query:cb(cancelSecond)});assert.equal(sqlite.prepare("SELECT count(*) n FROM booking_events WHERE booking_id=? AND kind='cancel'").get(second.id).n,2);
// Cancellation remains available even when a legacy profile has no full name.
sqlite.prepare("UPDATE users SET first_name=NULL WHERE id='42'").run();
plan={intent:'cancel',date:day,sport:'Теннис',venueId:'tennis-1',startMinute:660,endMinute:720,reply:'Отменю бронь.'};
await update({message:{...message(''),voice:{file_id:'voice',duration:10,file_size:100}}});
assert.equal(voiceCalls,1);assert.equal(exists(first.id),false,'Voice cancellation reaches the same owner/revision validation');
assert.ok(exists(foreign.id)&&exists(live));
await assert.rejects(()=>services.cancel('42',{bookingId:foreign.id,revision:0}),/только свою/);
await assert.rejects(()=>services.cancel('42',{bookingId:live,revision:0}),/началась/);
assert.equal((await services.cancel('42',{bookingId:first.id,revision:0})).canceled,false,'Already-canceled retries are harmless');
Date.now=realNow;
console.log('AI cancellations passed: text/voice, ambiguity, model guesses, negations, questions, ownership, chat binding, revisions, concurrent taps, live games, incomplete profiles and participant notices');
