import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi, runVenueWatches, assistantServices, sendReminders, respondAttendanceFromBot, reviewJoinFromBot, reviewWaitlistFromBot } from '../worker/api.mjs';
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

const day=moveDate(current,1);
const original='00000000-0000-4000-8000-000000000001';
sqlite.prepare(`INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,host_id,visibility,max_participants) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(original,'tennis-1',moveDate(current,-1),600,660,timeAt(moveDate(current,-1),600),timeAt(moveDate(current,-1),660),'42','open',6);
for(const [id,status] of [['43','accepted'],['44','accepted'],['45','pending']])sqlite.prepare('INSERT INTO join_requests(id,booking_id,user_id,status) VALUES(?,?,?,?)').run('request-'+id,original,id,status);
await action('settings',{notificationMode:'important'},'44');
const repeat={venueId:'tennis-1',startMinute:600,endMinute:660,maxParticipants:6,minParticipants:2,visibility:'open',audience:'all',sourceBookingId:original};
let result=await call('action',{date:day,action:'book',data:repeat});
assert.equal(result.status,200,JSON.stringify(result.body));
assert.equal(messages.filter(m=>m.body.text?.includes('повторил')).length,1);
assert.equal(String(messages.find(m=>m.body.text?.includes('повторил')).body.chat_id),'43');
assert.equal(sqlite.prepare('SELECT count(*) n FROM repeat_notices').get().n,2);
const created=sqlite.prepare('SELECT id FROM bookings WHERE source_booking_id=?').get(original);
assert.equal(sqlite.prepare('SELECT count(*) n FROM join_requests WHERE booking_id=?').get(created.id).n,0);
await call('action',{date:day,action:'book',data:repeat});
assert.equal(messages.filter(m=>m.body.text?.includes('повторил')).length,1,'Retry must not resend repeat invitations');
result=await call('action',{date:moveDate(day,1),action:'book',data:repeat},'43');
assert.equal(result.status,403,'A participant cannot repeat another organizers game');
result=await action('settings',{notificationMode:'none'},'43');assert.equal(result.body.profile.notificationMode,'none');assert.equal(result.body.profile.reminders,false);
result=await action('settings',{notificationMode:'invalid'},'43');assert.equal(result.status,400);
messages.length=0;
await action('cancel',{bookingId:created.id});
assert.equal(messages.filter(m=>String(m.body.chat_id)==='43').length,0,'None suppresses even cancellation delivery');
await action('settings',{notificationMode:'important'},'43');
const app=assistantServices(env);
const options=await app.search('42',{date:day,sport:'Теннис',startMinute:600,endMinute:720,duration:60});
assert.ok(options.length>=2);
assert.ok(options.every(o=>o.venueId.startsWith('tennis-')));
const reserved=await app.book('42',options[0]);assert.ok(reserved.id);
await assert.rejects(()=>app.book('43',options[0]),/занят|забронирован|UNIQUE|booking_/i);
const rejected=await app.invite('42',{bookingId:reserved.id,username:'fixture_43'});assert.equal(rejected.sent,false,'Important excludes optional invitations');
await action('settings',{notificationMode:'all'},'43');
const sent=await app.invite('42',{bookingId:reserved.id,username:'fixture_43'});assert.equal(sent.sent,true);
await assert.rejects(()=>app.invite('44',{bookingId:reserved.id,username:'fixture_43'}),/свою/);
Date.now=realNow;
console.log('Delivery modes/repeats passed: durable idempotent invitations, recipients, opt-out, important-only, authorization and assistant booking validation');
