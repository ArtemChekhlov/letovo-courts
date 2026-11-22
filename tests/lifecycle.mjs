import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi, sendReminders, respondAttendanceFromBot, reviewJoinFromBot } from '../worker/api.mjs';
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
function reset(){sqlite.exec('DELETE FROM bookings');messages.length=0;}
function friend(id='43'){sqlite.prepare("INSERT OR REPLACE INTO friendships(user_a,user_b,requested_by,status) VALUES('42',?,'42','accepted')").run(id);}
function game(id,venue,day,start,end,host='42',audience='all',minimum=1){sqlite.prepare('INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id,max_participants,audience,min_participants) VALUES(?,?,?,?,?,?,?,\'open\',?,5,?,?)').run(id,venue,day,start,end,timeAt(day,start),timeAt(day,end),host,audience,minimum);return id;}
function member(id,booking,user='43',status='accepted'){sqlite.prepare('INSERT INTO join_requests(id,booking_id,user_id,status) VALUES(?,?,?,?)').run(id,booking,user,status);}
const book=(venue,start,end,extra={})=>action('book',{venueId:venue,startMinute:start,endMinute:end,maxParticipants:5,visibility:'open',...extra});
const future=(venue,start,end,extra={})=>call('action',{date:moveDate(current,1),action:'book',data:{venueId:venue,startMinute:start,endMinute:end,maxParticipants:5,visibility:'open',...extra}});
let r=await future('tennis-1',600,781);assert.equal(r.status,400);
assert.throws(()=>game('raw-too-long','tennis-2',moveDate(current,1),600,781),/booking_duration_limit/);
r=await future('tennis-1',600,600);assert.equal(r.status,400,'zero-duration bookings are rejected');
r=await future('stadium',600,780);assert.equal(r.status,200,JSON.stringify(r));reset();
r=await future('tennis-1',600,780);assert.equal(r.status,200);
r=await future('tennis-1',795,825);assert.equal(r.status,409);assert.match(r.body.error,/Соседние/);
r=await future('tennis-1',796,826);assert.equal(r.status,200);reset();
friend();friend('45');
const privateId=game(crypto.randomUUID(),'tennis-1',moveDate(current,1),600,660,'42','friends',2);
r=await call('booking',{bookingId:privateId},'43');assert.equal(r.status,200);assert.equal(r.body.booking.audience,'friends');
r=await call('booking',{bookingId:privateId},'44');assert.equal(r.status,404);
r=await call('state',{date:moveDate(current,1)},'44');const masked=r.body.bookings.find(b=>b.id===privateId);assert.equal(masked.visibility,'closed');for(const field of ['host','participants','audience','minParticipants','confirmedCount','maxParticipants'])assert.equal(masked[field],undefined);
r=await action('join',{bookingId:privateId},'44');assert.equal(r.status,409);
assert.throws(()=>member('bypass',privateId,'44'),/booking_friends_only/);
member('member',privateId);member('pending',privateId,'45','pending');
sqlite.prepare('UPDATE bookings SET max_participants=2 WHERE id=?').run(privateId);
friend('44');r=await action('joinWaitlist',{bookingId:privateId},'44');assert.equal(r.status,200,JSON.stringify(r));
assert.equal(sqlite.prepare('SELECT count(*) n FROM booking_waitlist WHERE user_id=\'44\'').get().n,1);
sqlite.prepare("DELETE FROM friendships WHERE user_b='44'").run();
r=await call('state',{},'44');assert.equal(r.status,200);assert.equal(sqlite.prepare('SELECT count(*) n FROM booking_waitlist WHERE user_id=\'44\'').get().n,0);

sqlite.prepare("DELETE FROM friendships WHERE user_b='45'").run();
const review=await reviewJoinFromBot(env,'42','pending',true);assert.equal(review.ok,false);assert.match(review.text,/друзей/);
sqlite.prepare("DELETE FROM friendships WHERE user_b='43'").run();
r=await call('booking',{bookingId:privateId},'43');assert.equal(r.status,200,'Accepted participants retain their game after friendship removal');
r=await action('confirmAttendance',{bookingId:privateId,attending:true});assert.equal(r.status,200);
r=await action('confirmAttendance',{bookingId:privateId,attending:true},'43');assert.equal(r.status,200);assert.equal(r.body.mine.find(b=>b.id===privateId).confirmedCount,2);
r=await action('confirmAttendance',{bookingId:privateId,attending:true},'43');assert.equal(r.status,200);assert.equal(r.body.mine.find(b=>b.id===privateId).confirmedCount,2);
r=await action('confirmAttendance',{bookingId:privateId,attending:true},'44');assert.equal(r.status,409);
r=await action('confirmAttendance',{bookingId:privateId,attending:false});assert.equal(r.status,409);
r=await action('confirmAttendance',{bookingId:privateId,attending:false},'43');assert.equal(r.status,200);
assert.equal(sqlite.prepare('SELECT count(*) n FROM join_requests WHERE booking_id=? AND user_id=\'43\'').get(privateId).n,0);
assert.ok(messages.some(m=>m.method==='sendMessage'&&m.body.chat_id==='42'&&m.body.text.includes('не сможет')));
const noticeCount=messages.length;await action('confirmAttendance',{bookingId:privateId,attending:false},'43');assert.equal(messages.length,noticeCount);
friend('43');member('joined-again',privateId,'43');
r=await action('confirmAttendance',{bookingId:privateId,attending:false},'43');assert.equal(r.status,200);assert.equal(messages.length,noticeCount+1,'A new accepted participation can notify a new withdrawal');
r=await action('confirmAttendance',{bookingId:privateId,attending:'true'});assert.equal(r.status,400);
reset();
const live=game(crypto.randomUUID(),'tennis-1',current,870,930);member('live-member',live);
r=await action('finish',{bookingId:live},'44');assert.equal(r.status,409);
r=await action('finish',{bookingId:live});assert.equal(r.status,200,JSON.stringify(r));const finished=r.body.mine.find(b=>b.id===live);assert.equal(finished.endMinute,900);assert.equal(finished.originalEndMinute,930);assert.equal(finished.finishedAt,now);assert.equal(r.body.achievementStats.minutes,30);
const earned=r.body.achievements.filter(a=>a.earnedAt);await action('finish',{bookingId:live});r=await call('state');assert.equal(r.body.achievementStats.minutes,30);assert.deepEqual(r.body.achievements.filter(a=>a.earnedAt),earned);
r=await action('played',{bookingId:live},'43');assert.equal(r.status,200);assert.equal(r.body.achievementStats.minutes,30);
r=await book('tennis-1',901,931);assert.equal(r.status,200,JSON.stringify(r));assert.ok(messages.some(m=>m.body.text?.includes('завершилась раньше')));reset();
const extending=game(crypto.randomUUID(),'tennis-1',current,850,910);member('extension-member',extending);
r=await action('extend',{bookingId:extending});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.mine[0].endMinute,940);await action('extend',{bookingId:extending});assert.equal(sqlite.prepare('SELECT end_minute FROM bookings WHERE id=?').get(extending).end_minute,940);
r=await action('book',{venueId:'tennis-1',startMinute:920,endMinute:950,maxParticipants:5,visibility:'open'},'44');assert.equal(r.status,409);
assert.throws(()=>sqlite.prepare('UPDATE bookings SET end_minute=950, ends_at=? WHERE id=?').run(timeAt(current,950),extending),/booking_lifecycle_invalid/);reset();
const blocked=game(crypto.randomUUID(),'tennis-1',current,850,910);member('busy-member',blocked);game('guest-next','stadium',current,920,950,'43');
r=await action('extend',{bookingId:blocked});assert.equal(r.status,409);assert.match(r.body.error,/игрока/);reset();
const reminderGame=game(crypto.randomUUID(),'tennis-1',current,920,980,'42','all',2);member('reminder-guest',reminderGame);
let counts=await sendReminders(env,now);assert.equal(counts.sent,2);const reminders=messages.filter(m=>m.method==='sendMessage');assert.equal(reminders.length,2);assert.ok(reminders.some(m=>m.body.reply_markup.inline_keyboard[0].some(b=>b.callback_data==='rsvp:n:'+reminderGame+':0')));
await sendReminders(env,now);assert.equal(messages.filter(m=>m.method==='sendMessage').length,2);
now+=6*60000;await sendReminders(env,now);assert.equal(messages.filter(m=>m.method==='sendMessage').length,3);await sendReminders(env,now);assert.equal(messages.filter(m=>m.method==='sendMessage').length,3);
const worker=makeWorker({});
async function callback(sender){return worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({callback_query:{id:crypto.randomUUID(),from:{id:Number(sender)},data:'rsvp:y:'+reminderGame}})}),env);}
assert.equal((await callback('44')).status,204);assert.equal(sqlite.prepare('SELECT count(*) n FROM game_confirmations WHERE user_id=\'44\'').get().n,0);
assert.equal((await callback('43')).status,204);assert.equal(sqlite.prepare('SELECT count(*) n FROM game_confirmations WHERE user_id=\'43\' AND booking_id=?').get(reminderGame).n,1);
assert.equal((await respondAttendanceFromBot(env,'43',reminderGame,true)).ok,true);
Date.now=realNow;
console.log('Lifecycle passed: privacy, limits and chaining, early finish/awards, extension collisions, RSVP authorization, reminder deduplication, roster warnings and bot callbacks');
