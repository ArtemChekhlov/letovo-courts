import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi, runVenueWatches, sendReminders, respondAttendanceFromBot, reviewJoinFromBot, reviewWaitlistFromBot } from '../worker/api.mjs';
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
function reset(){sqlite.exec('DELETE FROM bookings; DELETE FROM booking_events; DELETE FROM venue_watches');messages.length=0;}
function friend(id='43'){sqlite.prepare("INSERT OR REPLACE INTO friendships(user_a,user_b,requested_by,status) VALUES('42',?,'42','accepted')").run(id);}
function game(id,venue,day,start,end,host='42',audience='all',minimum=1){sqlite.prepare('INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id,max_participants,audience,min_participants) VALUES(?,?,?,?,?,?,?,\'open\',?,5,?,?)').run(id,venue,day,start,end,timeAt(day,start),timeAt(day,end),host,audience,minimum);return id;}
function member(id,booking,user='43',status='accepted'){sqlite.prepare('INSERT INTO join_requests(id,booking_id,user_id,status) VALUES(?,?,?,?)').run(id,booking,user,status);}
const book=(venue,start,end,extra={})=>action('book',{venueId:venue,startMinute:start,endMinute:end,maxParticipants:5,visibility:'open',...extra});
const future=(venue,start,end,extra={})=>call('action',{date:moveDate(current,1),action:'book',data:{venueId:venue,startMinute:start,endMinute:end,maxParticipants:5,visibility:'open',...extra}});
let r;
const next=moveDate(current,1), later=moveDate(current,2);
let id=game(crypto.randomUUID(),'tennis-1',next,600,660);
member('cancel-member',id);member('cancel-pending',id,'44','pending');
sqlite.prepare('INSERT INTO booking_waitlist(id,booking_id,user_id) VALUES(?,?,?)').run(crypto.randomUUID(),id,'45');
r=await action('cancel',{bookingId:id});assert.equal(r.status,200,JSON.stringify(r));
assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings WHERE id=?').get(id).n,0);
let cancelled=messages.filter(m=>m.method==='sendMessage'&&m.body.text.includes('отменил игру'));
assert.equal(cancelled.length,3);assert.deepEqual(cancelled.map(m=>m.body.chat_id).sort(),['43','44','45']);
await action('cancel',{bookingId:id});assert.equal(messages.filter(m=>m.method==='sendMessage').length,3);
assert.equal(sqlite.prepare("SELECT count(*) n FROM booking_events WHERE kind='cancel' AND status='sent'").get().n,3);
reset();id=game(crypto.randomUUID(),'tennis-1',next,600,660);member('rollback-member',id);
sqlite.exec('BEGIN');sqlite.prepare('DELETE FROM bookings WHERE id=?').run(id);sqlite.exec('ROLLBACK');
assert.equal(sqlite.prepare('SELECT count(*) n FROM booking_events').get().n,0);assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings WHERE id=?').get(id).n,1);reset();
id=game(crypto.randomUUID(),'tennis-1',next,600,660);member('move-member',id);member('move-pending',id,'44','pending');
const oldOffer=crypto.randomUUID();sqlite.prepare('INSERT INTO booking_waitlist(id,booking_id,user_id,expires_at) VALUES(?,?,?,?)').run(oldOffer,id,'45',now+900000);
await action('confirmAttendance',{bookingId:id,attending:true});await action('confirmAttendance',{bookingId:id,attending:true},'43');
sqlite.prepare("INSERT INTO reminder_deliveries(booking_id,user_id,status) VALUES(?,'43','sent')").run(id);
messages.length=0;
const move={bookingId:id,date:later,startMinute:700,endMinute:760,revision:0};
r=await action('reschedule',move);assert.equal(r.status,200,JSON.stringify(r));
let moved=r.body.mine.find(b=>b.id===id);assert.equal(moved.date,later);assert.equal(moved.revision,1);assert.equal(moved.participantCount,2);assert.equal(moved.confirmedCount,0);
assert.equal(sqlite.prepare('SELECT count(*) n FROM game_confirmations WHERE booking_id=?').get(id).n,0);
assert.equal(sqlite.prepare('SELECT count(*) n FROM reminder_deliveries WHERE booking_id=?').get(id).n,0);
assert.equal(sqlite.prepare('SELECT count(*) n FROM booking_waitlist WHERE id=?').get(oldOffer).n,0);
assert.equal(messages.filter(m=>m.body.text?.includes('перенёс игру')).length,3);
let count=messages.length;r=await action('reschedule',move);assert.equal(r.status,200);assert.equal(messages.length,count);
r=await action('confirmAttendance',{bookingId:id,attending:true,revision:0},'43');assert.equal(r.status,409);
assert.equal((await respondAttendanceFromBot(env,'43',id,true)).ok,false);
assert.equal((await reviewWaitlistFromBot(env,'45',oldOffer,true)).ok,false);
assert.equal((await respondAttendanceFromBot(env,'43',id,true,undefined,1)).ok,true);
r=await action('confirmAttendance',{bookingId:id,attending:true,revision:1});assert.equal(r.status,200);assert.equal(r.body.mine.find(b=>b.id===id).confirmedCount,2);
r=await action('reschedule',{...move,revision:1});assert.equal(r.status,200);assert.equal(r.body.mine.find(b=>b.id===id).confirmedCount,2,'Unchanged time does not reset RSVP');
assert.throws(()=>sqlite.prepare('UPDATE bookings SET date=? WHERE id=?').run(next,id),/booking_interval_immutable/);
const collision=game(crypto.randomUUID(),'tennis-1',next,800,860,'44');
r=await action('reschedule',{bookingId:id,date:next,startMinute:810,endMinute:870,revision:1});assert.equal(r.status,409);
assert.equal(sqlite.prepare('SELECT revision FROM bookings WHERE id=?').get(id).revision,1);
game('guest-busy','stadium',next,950,1010,'43');
r=await action('reschedule',{bookingId:id,date:next,startMinute:960,endMinute:1020,revision:1});assert.equal(r.status,409);assert.match(r.body.error,/игрока/);
r=await action('reschedule',{bookingId:id,date:next,startMinute:900,endMinute:1081,revision:1});assert.equal(r.status,409);assert.match(r.body.error,/3 часа/);
r=await action('reschedule',{bookingId:id,date:next,startMinute:700,endMinute:760,revision:1},'44');assert.equal(r.status,409);
assert.equal(sqlite.prepare('SELECT count(*) n FROM game_confirmations WHERE booking_id=?').get(id).n,2);
reset();
// The same booking is excluded from the chain check when moving, while neighbors still count.
id=game(crypto.randomUUID(),'tennis-1',next,600,660);game('neighbor','tennis-1',later,600,780);
r=await action('reschedule',{bookingId:id,date:later,startMinute:795,endMinute:825,revision:0});assert.equal(r.status,409);assert.match(r.body.error,/Соседние/);
r=await action('reschedule',{bookingId:id,date:later,startMinute:796,endMinute:826,revision:0});assert.equal(r.status,200,JSON.stringify(r));reset();
const watchData={venueId:'tennis-1',date:next,startMinute:600,endMinute:780,minDuration:60};
game('busy-a','tennis-1',next,600,690,'44');game('busy-b','tennis-1',next,690,720,'45');
const bookingCount=sqlite.prepare('SELECT count(*) n FROM bookings').get().n;
r=await action('watchVenue',watchData);assert.equal(r.status,200,JSON.stringify(r));
let watch=r.body.watches[0];assert.equal(watch.status,'notified');assert.deepEqual(watch.offer,{startMinute:720,endMinute:780});
assert.equal(sqlite.prepare('SELECT count(*) n FROM bookings').get().n,bookingCount,'A subscription never creates a booking');
assert.equal(messages.filter(m=>m.body.text?.includes('Нашлось')).length,1);
await runVenueWatches(env,now+60000);assert.equal(messages.filter(m=>m.body.text?.includes('Нашлось')).length,1);
r=await call('watch',{watchId:watch.id},'43');assert.equal(r.status,404);
r=await call('watch',{watchId:watch.id});assert.equal(r.status,200);
// Someone else can take the suggested time; the eventual booking still gets checked.
game('new-occupant','tennis-1',next,720,780,'43');r=await future('tennis-1',720,780);assert.equal(r.status,409);reset();
game('busy-a','tennis-1',next,600,690,'44');game('busy-b','tennis-1',next,690,720,'45');
const personal=game('my-other-game','stadium',next,720,780,'43');member('me-guest',personal,'42');
r=await action('watchVenue',watchData);assert.equal(r.status,200);assert.equal(r.body.watches[0].status,'active');assert.equal(messages.filter(m=>m.body.text?.includes('Нашлось')).length,0);
r=await action('cancel',{bookingId:personal},'43');assert.equal(r.status,200);
now+=60001;await runVenueWatches(env,now);assert.equal(messages.filter(m=>m.body.text?.includes('Нашлось')).length,1);reset();
// Full personal quota suppresses offers until a booking is released.
for(let i=0;i<3;i++)game('quota-'+i,'stadium',moveDate(current,i+2),600,660);
r=await action('watchVenue',{...watchData,endMinute:660});assert.equal(r.status,200);assert.equal(r.body.watches[0].status,'active');
await action('cancel',{bookingId:'quota-0'});now+=60001;await runVenueWatches(env,now);assert.equal(messages.filter(m=>m.body.text?.includes('Нашлось')).length,1);reset();
game('blocked','tennis-1',next,600,690,'44');
for(let i=0;i<5;i++){r=await action('watchVenue',{...watchData,startMinute:600+i,endMinute:660+i});assert.equal(r.status,200,JSON.stringify(r));}
r=await action('watchVenue',{...watchData,endMinute:660});assert.equal(r.status,200,'Duplicate creation remains idempotent at quota');
r=await action('watchVenue',{...watchData,startMinute:605,endMinute:665});assert.equal(r.status,409);assert.match(r.body.error,/пяти/);
watch=sqlite.prepare('SELECT id FROM venue_watches LIMIT 1').get();
await action('removeWatch',{watchId:watch.id},'43');assert.equal(sqlite.prepare('SELECT count(*) n FROM venue_watches').get().n,5);
await action('removeWatch',{watchId:watch.id});assert.equal(sqlite.prepare('SELECT count(*) n FROM venue_watches').get().n,4);
// When Telegram delivery is disabled, a user's refresh can produce a local
// offer without touching another player's subscription or queuing a later send.
reset();
for (const id of ['42', '43']) {
  sqlite.prepare('INSERT INTO venue_watches(id,user_id,venue_id,date,start_minute,end_minute,min_duration) VALUES(?,?,?,?,?,?,?)')
    .run(crypto.randomUUID(), id, 'tennis-1', next, 600, 660, 47);
}
await runVenueWatches({ DB }, now, undefined, '42');
const offers = sqlite.prepare('SELECT user_id,status,offer_start_minute,offer_end_minute FROM venue_watches ORDER BY user_id').all();
assert.equal(offers[0].status, 'notified');
assert.equal(offers[0].offer_end_minute - offers[0].offer_start_minute, 47);
assert.equal(offers[1].status, 'active');
assert.equal(sqlite.prepare('SELECT count(*) n FROM booking_events').get().n, 0);
assert.equal(messages.length, 0);
// Successful bookings remember preferences, isolated per player.
reset();r=await future('tennis-2',800,845,{audience:'friends',minParticipants:2,maxParticipants:6});assert.equal(r.status,200);
assert.deepEqual(r.body.profile.bookingPreferences,{duration:45,maxParticipants:6,minParticipants:2,audience:'friends',visibility:'open',gameFormat:'casual',skillLevel:'any'});
r=await call('state',{},'43');assert.equal(r.body.profile.bookingPreferences.maxParticipants,4);
Date.now=realNow;
console.log('Moves/watches passed: durable cancellation, rollback, roster preservation, revisions, collision/chain guards, stale replies, watches, ownership, quota, deduplication and saved defaults');
