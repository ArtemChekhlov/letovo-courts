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
const env={DB,TELEGRAM_BOT_TOKEN:token,TELEGRAM_WEBHOOK_SECRET:'local-fixture-webhook',REMINDERS_ENABLED:'1',WEATHER_ENABLED:'1'};
for(const id of ['42','43','44','45']) sqlite.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at,reminders) VALUES(?,?,?,?,?,?,1)').run(id,'','fixture_'+id,'Игрок','Тестовый',Math.floor(now/1000));
const messages=[];
globalThis.fetch=async(url,options)=>{messages.push({method:String(url).split('/').at(-1),body:JSON.parse(options.body)});return Response.json({ok:true,result:{message_id:messages.length}});};
function signed(id){const params=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:Number(id),username:'fixture_'+id})});params.sort();const key=createHmac('sha256','WebAppData').update(token).digest();params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));return params.toString();}
async function call(path,body={},id='42'){const response=await handleApi(new Request('https://fixture.invalid/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:current,initData:signed(id),...body})}),env);return {status:response.status,body:await response.json()};}
async function action(name,data,id='42'){return call('action',{action:name,data},id);}


env.LETOVO_API_KEY='fixture-school-key';
const day=moveDate(current,1);
let modelCalls=0,voiceCalls=0,plan={intent:'search',date:day,sport:'Теннис',startMinute:600,endMinute:720,duration:60,reply:'Нашёл варианты.'};
globalThis.fetch=async(url,options={})=>{
 url=String(url);
 if(url.startsWith('https://api.open-meteo.com/v1/forecast')){
  assert.equal(options.headers?.Authorization,undefined,'Weather receives no API key or user identifiers');
  const times=Array.from({length:384},(_,i)=>(timeAt(current,0)+(i+1)*3600000)/1000),fill=v=>times.map(()=>v);
  return Response.json({hourly_units:{time:'unixtime',wind_speed_10m:'m/s',wind_gusts_10m:'m/s'},hourly:{time:times,temperature_2m:fill(18),precipitation_probability:fill(80),precipitation:fill(1),snowfall:fill(0),weather_code:fill(61),wind_speed_10m:fill(3),wind_gusts_10m:fill(5)}});
 }
 if(url==='https://llm.letovo.site/api/chat/completions'){
  assert.equal(options.redirect,'manual','Workers supports manual redirects, never error/follow with a bearer key');
  modelCalls++;const payload=JSON.parse(options.body);assert.equal(payload.model,'deepseek-v4-flash');assert.equal(options.headers.Authorization,'Bearer fixture-school-key');
  assert.ok(!JSON.stringify(payload.messages).includes('fixture_43'),'No other player identifiers in model context');
  return Response.json({choices:[{message:{content:typeof plan==='string'?plan:JSON.stringify(plan)},finish_reason:'stop'}]});
 }
 if(url==='https://llm.letovo.site/api/v1/audio/transcriptions'){assert.equal(options.redirect,'manual');voiceCalls++;assert.ok(options.body instanceof FormData);return Response.json({text:'Найди теннис завтра на час'});}
 if(url.includes('/file/bot')){assert.equal(options.redirect,'manual');return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/ogg'}});}
 const method=url.split('/').at(-1),body=JSON.parse(options.body);messages.push({method,body});
 return Response.json({ok:true,result:method==='getFile'?{file_path:'voice/test.ogg'}:method==='getChatMember'?{status:body.user_id===42?'administrator':'member'}:{message_id:messages.length}});
};
const worker=makeWorker({});
let sequence=1;
async function update(payload){return worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:sequence++,...payload})}),env,{});}
const message=(text,chatId=42,from=42)=>({message_id:100+sequence,from:{id:from},chat:{id:chatId,type:chatId<0?'supergroup':'private'},text});
await update({message:message('/start')});
const welcome=messages.filter(m=>m.method==='sendMessage').at(-1).body;
assert.ok(welcome.text.length<250,'welcome should stay short and scannable');
assert.ok(welcome.reply_markup.inline_keyboard[0][0].url.includes('LetovoFitBot?startapp'));
assert.equal(modelCalls,0,'opening the bot does not require an LLM request');
let response=await update({message:message('Найди теннис завтра с 10:00 до 12:00 на час')});assert.equal(response.status,204);assert.equal(modelCalls,1);
let sent=messages.find(m=>m.method==='sendMessage'&&m.body.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('ai:'));
assert.ok(sent);assert.ok(sent.body.text.includes('Погода на время игры'));assert.ok(sent.body.text.includes('Возможен дождь'),'Warn before booking confirmation');let callback=sent.body.reply_markup.inline_keyboard[0][0].callback_data;
const cb=(data,actor=42,chat=42)=>({id:'cb-'+sequence,from:{id:actor},data,message:{message_id:200,chat:{id:chat,type:chat<0?'supergroup':'private'}}});
await update({callback_query:cb(callback,43)});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,0);
await update({callback_query:cb(callback,42,-10)});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,0);
await Promise.all([update({callback_query:cb(callback)}),update({callback_query:cb(callback)})]);assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,1,'Concurrent callback only books once');
await update({callback_query:cb(callback)});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,1);
const before=modelCalls;
const oldUpdate={update_id:888,message:message('Найди волейбол завтра')};
await worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify(oldUpdate)}),env,{});
await worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify(oldUpdate)}),env,{});assert.equal(modelCalls,before+1);
await update({message:message('обычный разговор',-99)});assert.equal(modelCalls,before+1,'Unaddressed group messages ignored');
await update({message:{...message('',42),voice:{file_id:'voice',duration:10,file_size:100}}});assert.equal(voiceCalls,1);
await update({message:{...message('',42),voice:{file_id:'voice',duration:121,file_size:100}}});assert.equal(voiceCalls,1,'Oversize voice never uploaded');
const countBefore=sqlite.prepare('SELECT count(*) n FROM bookings').get().n;
plan={intent:'book',date:day,venueId:'volleyball',startMinute:900,endMinute:960,duration:60,reply:'Создам бронь.'};
await update({message:message('Забронируй волейбол завтра с 15:00 до 16:00')});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,countBefore+1,'Explicit exact booking can complete without another button');
plan='not valid JSON';await update({message:message('Привет')});assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,countBefore+1,'Invalid model output cannot book');
await update({message:message('/suggest 18:00',-99,43)});assert.equal(sqlite.prepare('SELECT count(*) n FROM ai_groups').get().n,0);
await update({message:message('/suggest 18:00',-99,42)});assert.equal(sqlite.prepare('SELECT active FROM ai_groups WHERE chat_id=?').get('-99').active,1);
const groupSends=()=>messages.filter(m=>m.method==='sendMessage'&&String(m.body.chat_id)==='-99'&&m.body.text.startsWith('Есть свободное')).length;
const services=assistantServices(env);await runAiGroupSuggestions(env,services,timeAt(current,1080));await runAiGroupSuggestions(env,services,timeAt(current,1081));assert.equal(groupSends(),1,'Group suggestion sent once per local date');
await update({message:message('/suggest_off',-99,42)});assert.equal(sqlite.prepare('SELECT active FROM ai_groups WHERE chat_id=?').get('-99').active,0);
response=await worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':'wrong'},body:JSON.stringify({message:message('Забронируй')})}),env,{});assert.equal(response.status,403);
Date.now=realNow;
console.log('AI assistant passed: text/voice, authenticated webhook, private/group scoping, authoritative booking, callbacks, concurrency, invitations, model failure, admin scheduling and deduplication');
