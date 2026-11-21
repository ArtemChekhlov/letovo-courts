import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi, assistantServices, sendGameCard, refreshGameCards, handleGameCardCallback } from '../worker/api.mjs';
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
const messages=[]; let failEdit = null;
globalThis.fetch=async(url,options)=>{const method=String(url).split('/').at(-1),body=JSON.parse(options.body);messages.push({method,body});if(method==='editMessageText'&&failEdit){const failure=failEdit;failEdit=null;return Response.json(failure,{status:failure.error_code});}return Response.json({ok:true,result:{message_id:messages.length}});};
function signed(id){const params=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:Number(id),username:'fixture_'+id})});params.sort();const key=createHmac('sha256','WebAppData').update(token).digest();params.set('hash',createHmac('sha256',key).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));return params.toString();}
async function call(path,body={},id='42'){const response=await handleApi(new Request('https://fixture.invalid/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:current,initData:signed(id),...body})}),env);return {status:response.status,body:await response.json()};}
async function action(name,data,id='42'){return call('action',{action:name,data},id);}



const services=assistantServices(env),day=moveDate(current,1);
const base={venueId:'tennis-1',date:day,startMinute:600,endMinute:660,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'competitive',skillLevel:'beginner'};
let result=await action('settings',{sportsSkills:{'Теннис':'beginner','Футбол':'advanced'}});
assert.equal(result.status,200);assert.equal(result.body.profile.sportsSkills['Теннис'],'beginner');
result=await action('settings',{sportsSkills:{'Хоккей':'advanced'}});assert.equal(result.status,400);
result=await action('settings',{sportsSkills:{'Теннис':'expert'}});assert.equal(result.status,400);
result=await call('profile',{userId:'42'},'43');assert.equal(result.body.profile.sportsSkills['Теннис'],'beginner');
await action('settings',{showSportsProgress:false});
result=await call('profile',{userId:'42'},'43');assert.equal(result.body.profile.sportsSkills,undefined,'Skills respect profile privacy');
await action('settings',{showSportsProgress:true});
result=await action('book',{...base,gameFormat:'bad'});assert.equal(result.status,400);
const game=await services.book('42',base);
result=await call('booking',{bookingId:game.id});assert.equal(result.body.booking.gameFormat,'competitive');assert.equal(result.body.booking.skillLevel,'beginner');
const edited=()=>messages.filter(m=>m.method==='editMessageText');
const cards=()=>sqlite.prepare('SELECT * FROM telegram_game_cards ORDER BY chat_id').all();
await services.card('42',42,game.id);
const host=cards()[0];assert.ok(host.message_id);
const initialMessages=messages.filter(m=>m.method==='sendMessage').length;
await services.card('42',42,game.id);
assert.equal(messages.filter(m=>m.method==='sendMessage').length,initialMessages,'Repeated request reuses same tracked card');
assert.equal(cards().length,1);
assert.match(messages.find(m=>m.method==='sendMessage').body.text,/Новичкам можно/);
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('guest',?,'43','accepted')").run(game.id);
await refreshGameCards(env);assert.match(edited().at(-1).body.text,/Состав: 2\/4/);
await services.card('43',43,game.id);const guest=cards().find(c=>c.viewer_id==='43');
const sendCount=messages.filter(m=>m.method==='sendMessage').length;
const beforeConcurrent=edited().length;
sqlite.prepare("UPDATE users SET first_name='Новоеимя' WHERE id='43'").run();
await Promise.all([refreshGameCards(env),refreshGameCards(env)]);
assert.equal(edited().length,beforeConcurrent+2,'A lease prevents overlapping edits for the two dirty cards');
assert.equal(messages.filter(m=>m.method==='sendMessage').length,sendCount);
await assert.rejects(()=>services.reschedule('43',{bookingId:game.id,revision:0,date:day,startMinute:720,endMinute:780}),/только свою/);
const moved=await services.reschedule('42',{bookingId:game.id,revision:0,date:day,startMinute:720,endMinute:780});
assert.equal(moved.id,game.id);assert.match(edited().at(-1).body.text,/12:00/);
await assert.rejects(()=>services.leave('43',{bookingId:game.id,revision:0}),/изменилась/);
await services.leave('43',{bookingId:game.id,revision:1});
assert.match(edited().at(-1).body.text,/Состав: 1\/4/);
assert.equal(sqlite.prepare("SELECT count(*) n FROM join_requests WHERE booking_id=? AND user_id='43'").get(game.id).n,0);
const repeated=await services.repeat('42',{bookingId:game.id,revision:1,date:moveDate(day,1),startMinute:720,endMinute:780});
const copy=sqlite.prepare('SELECT * FROM bookings WHERE id=?').get(repeated.id);
assert.equal(copy.source_booking_id,game.id);assert.equal(copy.game_format,'competitive');assert.equal(copy.skill_level,'beginner');
await assert.rejects(()=>services.repeat('43',{bookingId:game.id,revision:1,date:moveDate(day,2),startMinute:720,endMinute:780}),/только свою/);
const source=await services.book('43',{...base,venueId:'volleyball',startMinute:900,endMinute:960});
const before=sqlite.prepare('SELECT date,start_minute,revision FROM bookings WHERE id=?').get(game.id);
// Conflict with another participant's commitment is rejected atomically.
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('again',?,'43','accepted')").run(game.id);
await assert.rejects(()=>services.reschedule('42',{bookingId:game.id,revision:1,date:day,startMinute:900,endMinute:960}),/пересекается/);
assert.deepEqual(sqlite.prepare('SELECT date,start_minute,revision FROM bookings WHERE id=?').get(game.id),before);
// A forged or forwarded callback cannot affect the original card.
const callback=(data,actor=42,messageId=host.message_id,chat=42)=>({id:'test-cb',from:{id:actor},data,message:{message_id:messageId,chat:{id:chat,type:chat<0?'supergroup':'private'}}});
await handleGameCardCallback(callback(`gc:xc:${host.id}:1`,43,777,43),env);assert.ok(sqlite.prepare('SELECT id FROM bookings WHERE id=?').get(game.id));
await handleGameCardCallback(callback(`gc:c:${host.id}:0`),env);assert.ok(sqlite.prepare('SELECT id FROM bookings WHERE id=?').get(game.id));
// A group card must never disclose a friends-only or closed roster.
await services.card('42',-99,game.id);
const group=cards().find(c=>c.chat_id==='-99');
sqlite.prepare("UPDATE bookings SET audience='friends' WHERE id=?").run(game.id);await refreshGameCards(env);
const groupEdit=edited().filter(m=>m.body.message_id===group.message_id).at(-1);
assert.ok(!groupEdit.body.text.includes('fixture_42'));assert.match(groupEdit.body.text,/Данные игры доступны/);
// Edits retry after an explicit 429, without posting replacement messages.
failEdit={ok:false,error_code:429,parameters:{retry_after:2}};
sqlite.prepare("UPDATE bookings SET audience='all' WHERE id=?").run(game.id);await refreshGameCards(env);
assert.ok(cards().some(c=>c.retry_at>now));
now+=3000;await refreshGameCards(env);assert.ok(cards().every(c=>c.retry_at===0));
// An uneditable card is not replaced until its owner explicitly requests it.
const beforeDeleted=messages.filter(m=>m.method==='sendMessage').length;
failEdit={ok:false,error_code:400,description:'Bad Request: message to edit not found'};
sqlite.prepare("UPDATE bookings SET skill_level='advanced' WHERE id=?").run(game.id);
await refreshGameCards(env,now,host.id);
assert.equal(sqlite.prepare('SELECT disabled FROM telegram_game_cards WHERE id=?').get(host.id).disabled,1);
await refreshGameCards(env,now);assert.equal(messages.filter(m=>m.method==='sendMessage').length,beforeDeleted);
await services.card('42',42,game.id);assert.equal(messages.filter(m=>m.method==='sendMessage').length,beforeDeleted+1);
const currentHost=cards().find(c=>c.id===host.id);
await handleGameCardCallback(callback(`gc:c:${host.id}:1`,42,currentHost.message_id),env);
assert.ok(sqlite.prepare('SELECT id FROM bookings WHERE id=?').get(game.id),'First tap only asks for confirmation');
const confirmation=messages.filter(m=>m.method==='sendMessage').at(-1);
const confirmData=confirmation.body.reply_markup.inline_keyboard[0][0].callback_data;
await handleGameCardCallback(callback(confirmData,42,messages.indexOf(confirmation)+1),env);
assert.equal(sqlite.prepare('SELECT id FROM bookings WHERE id=?').get(game.id),undefined);
const canceledCard=edited().filter(m=>m.body.message_id===currentHost.message_id).at(-1);
assert.match(canceledCard.body.text,/Игра отменена/);assert.deepEqual(canceledCard.body.reply_markup.inline_keyboard,[]);
// Callback bytes stay within Telegram's 64-byte limit.
for(const message of messages)for(const line of message.body.reply_markup?.inline_keyboard??[])for(const button of line)if(button.callback_data)assert.ok(Buffer.byteLength(button.callback_data)<=64);
Date.now=realNow;
console.log('Game management passed: formats, subjective skills/privacy, authoritative move/repeat/leave, conflicts, live cards, stale/forged actions, group redaction and retry without duplicate cards');
