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
  modelCalls++;const payload=JSON.parse(options.body);assert.equal(payload.model,'deepseek-v4-flash');assert.equal(payload.thinking?.type,'disabled');assert.ok(payload.max_tokens<=1200);assert.equal(options.headers.Authorization,'Bearer fixture-school-key');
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


const cb=(data,actor=42,chat=42)=>({id:'cb-'+sequence,from:{id:actor},data,message:{message_id:200,chat:{id:chat,type:chat<0?'supergroup':'private'}}});
const services=assistantServices(env);
const base={date:day,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'competitive',skillLevel:'beginner'};
const first=await services.book('42',{...base,venueId:'tennis-1',startMinute:600,endMinute:660});
const second=await services.book('42',{...base,venueId:'tennis-2',startMinute:720,endMinute:780});
const guestGame=await services.book('43',{...base,venueId:'volleyball',startMinute:900,endMinute:960});
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('workflow-guest',?,'42','accepted')").run(guestGame.id);
const past='00000000-0000-4000-8000-000000000555',pastDay=moveDate(current,-2);
sqlite.prepare(`INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id,max_participants,game_format,skill_level) VALUES(?,'tennis-1',?,600,660,?,?,'open','42',4,'competitive','beginner')`).run(past,pastDay,timeAt(pastDay,600),timeAt(pastDay,660));
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('old-guest',?,'44','accepted')").run(past);
const row=id=>sqlite.prepare('SELECT * FROM bookings WHERE id=?').get(id);
const choice=title=>messages.filter(m=>m.method==='sendMessage'&&m.body.text.startsWith(title)).at(-1);
const proposalCount=()=>sqlite.prepare('SELECT count(*) n FROM ai_proposals').get().n;
plan={intent:'list',reply:'Твои игры.'};
await update({message:message('Мои игры')});
assert.equal(sqlite.prepare('SELECT count(*) n FROM telegram_game_cards').get().n,3,'List includes accepted guest games');
assert.match(choice('Твои ближайшие игры').body.text,/Волейбольная/);
const target=moveDate(day,1);
plan={intent:'reschedule',bookingId:first.id,sport:'Теннис',date:target,startMinute:840,reply:'Выбери игру.'};
await update({message:message('Перенеси мой теннис на послезавтра в 14:00')});
let offer=choice('Перенести игру?');
let buttons=offer.body.reply_markup.inline_keyboard.filter(line=>line[0].callback_data);
assert.equal(buttons.length,2,'A model-picked ID must not hide the other matching tennis game');
assert.equal(row(first.id).revision,0,'A text request only creates a confirmation');
const old=buttons.find(line=>line[0].text.includes('корт 1'))[0].callback_data;
await update({callback_query:cb(old,43)});assert.equal(row(first.id).revision,0);
await update({callback_query:cb(old,42,-99)});assert.equal(row(first.id).revision,0);
await services.reschedule('42',{bookingId:first.id,revision:0,date:day,startMinute:660,endMinute:720});
await update({callback_query:cb(old)});assert.equal(row(first.id).revision,1,'A stale choice cannot move a changed booking');
await update({message:message('Перенеси мой теннис на послезавтра в 14:00')});
offer=choice('Перенести игру?');buttons=offer.body.reply_markup.inline_keyboard.filter(line=>line[0].callback_data);
const selected=buttons.find(line=>line[0].text.includes('корт 1'))[0].callback_data;
await Promise.all([update({callback_query:cb(selected)}),update({callback_query:cb(selected)})]);
assert.equal(row(first.id).date,target);assert.equal(row(first.id).start_minute,840);assert.equal(row(first.id).end_minute,900);assert.equal(row(first.id).revision,2);
let count=proposalCount();await update({message:message('Не переноси мою игру')});assert.equal(proposalCount(),count);
await update({message:message('Как перенести мою игру?')});assert.equal(proposalCount(),count);
plan={intent:'leave',sport:'Волейбол',sourceDate:day,reply:'Выбери игру.'};
transcript='Выйди из моей игры на волейбол завтра';
await update({message:{...message('',42),voice:{file_id:'voice',duration:8,file_size:120}}});assert.equal(voiceCalls,1);
offer=choice('Выйти из игры?');assert.ok(offer);
assert.equal(sqlite.prepare("SELECT count(*) n FROM join_requests WHERE booking_id=? AND user_id='42'").get(guestGame.id).n,1);
await update({callback_query:cb(offer.body.reply_markup.inline_keyboard[0][0].callback_data)});
assert.equal(sqlite.prepare("SELECT count(*) n FROM join_requests WHERE booking_id=? AND user_id='42'").get(guestGame.id).n,0);assert.ok(row(guestGame.id),'Leaving never cancels another hosts game');
plan={intent:'repeat',reply:'Уточни дату.'};
const bookingCount=sqlite.prepare('SELECT count(*) n FROM bookings').get().n;
await update({message:message('Повтори последнюю игру')});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,bookingCount);assert.ok(choice('На какую дату повторить игру?'));
plan={intent:'repeat',date:moveDate(day,2),reply:'Повтори игру.'};
await update({message:message('Повтори последнюю игру через три дня')});
offer=choice('Повторить игру?');assert.ok(offer);assert.match(offer.body.text,/возьму время исходной/);
await update({callback_query:cb(offer.body.reply_markup.inline_keyboard[0][0].callback_data)});
const copy=sqlite.prepare('SELECT * FROM bookings WHERE source_booking_id=?').get(past);
assert.ok(copy);assert.equal(copy.start_minute,600);assert.equal(copy.end_minute,660);assert.equal(copy.game_format,'competitive');assert.equal(copy.skill_level,'beginner');
assert.equal(sqlite.prepare('SELECT count(*) n FROM join_requests WHERE booking_id=?').get(copy.id).n,0,'Old participants receive invitations, not automatic membership');
assert.equal(sqlite.prepare('SELECT count(*) n FROM repeat_notices WHERE booking_id=?').get(copy.id).n,1);
// Production provides waitUntil; the webhook must still retain its own AI work.
const priorFetch=globalThis.fetch;let startModel,releaseModel;
const modelStarted=new Promise(resolve=>{startModel=resolve;});
const modelReleased=new Promise(resolve=>{releaseModel=resolve;});
globalThis.fetch=async(url,options)=>{if(String(url)==='https://llm.letovo.site/api/chat/completions'){startModel();await modelReleased;}return priorFetch(url,options);};
plan={intent:'chat',reply:'Повтор создаёт новую игру.'};
let settled=false;const background=[];
const pendingResponse=worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:sequence++,message:message('Как устроен повтор игры?')})}),env,{waitUntil:job=>background.push(job)}).then(result=>{settled=true;return result;});
await modelStarted;assert.equal(settled,false,'Do not detach the planner into a 30-second background task');
releaseModel();assert.equal((await pendingResponse).status,204);assert.equal(background.length,1,'The same job also survives a client disconnect');await background[0];globalThis.fetch=priorFetch;
Date.now=realNow;
console.log('Assistant workflow passed: move/repeat/leave/list through real planner/worker, voice, ambiguous model IDs, confirmation, stale/foreign callbacks, concurrent taps, preserved format and repeat invitations');
