import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi } from '../worker/api.mjs';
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
const now=Date.now(), current=today(now), monday=weekStart(current);
for(const [id,first,last,username] of [['42','Артём','Чехлов','fixture_viewer'],['43','Алекс','Игрок','fixture_friend']]){
  sqlite.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)').run(id,id,username,first,last,Math.floor(now/1000));
}
sqlite.prepare("INSERT INTO friendships(user_a,user_b,requested_by,status) VALUES('42','43','42','accepted')").run();
const insert=sqlite.prepare('INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id,max_participants) VALUES(?,?,?,?,?,?,?,?,?,?)');
function game(id,venue,day,start,end,host='42',visibility='open',played=true){
 insert.run(id,venue,day,start,end,timeAt(day,start),timeAt(day,end),visibility,host,5);
 if(played)sqlite.prepare('INSERT INTO attendance(booking_id,user_id) VALUES(?,?)').run(id,'42');
}
game('g1','stadium',moveDate(monday,-21),600,660);
game('g2','tennis-1',moveDate(monday,-14),600,660);
game('g3','basketball-2',moveDate(monday,-7),600,660);
game('g4','volleyball',moveDate(monday,-6),600,660);
game('g5','workout-1',moveDate(monday,-5),600,660);
game('closed','tennis-2',moveDate(monday,-4),600,630,'42','closed');
game('unmarked','stadium',moveDate(monday,-3),600,660,'42','open',false);
game('future','stadium',moveDate(current,1),600,660,'42','open',false);
game('foreign','stadium',moveDate(monday,-2),600,660,'43','open',false);
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('friend1','g1','43','accepted')").run();
let networkCalls=0;
globalThis.fetch=async()=>{networkCalls++;throw new Error('Unexpected outgoing request in local regression');};
const token='100000000:local_fixture_key';
function signed(id='42'){
 const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:Number(id),username:id==='42'?'fixture_viewer':'fixture_friend'})});params.sort();
 const secret=createHmac('sha256','WebAppData').update(token).digest();
 const check=[...params].map(([k,v])=>k+'='+v).join('\n');
 params.set('hash',createHmac('sha256',secret).update(check).digest('hex'));return params.toString();
}
async function call(path,body={},id='42'){
 const request=new Request('https://fixture.invalid/api/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({date:current,initData:signed(id),...body})});
 const response=await handleApi(request,{DB,TELEGRAM_BOT_TOKEN:token});return {status:response.status,body:await response.json()};
}
let result=await call('state');assert.equal(result.status,200,JSON.stringify(result.body));
assert.equal(result.body.profile.name,'Артём Чехлов');
assert.equal(result.body.achievementStats.games,6);assert.equal(result.body.achievementStats.minutes,330);assert.equal(result.body.achievementStats.bestStreak,3);
assert.equal(result.body.achievementStats.friendGames,1);
assert.equal(result.body.sportsProgress.level,2);assert.equal(result.body.sportsProgress.totalMinutes,330);
assert.equal(result.body.sportsProgress.sports.find(s=>s.name==='Теннис').minutes,90);
const initialAwards=result.body.achievements.filter(a=>a.earnedAt);assert.equal(initialAwards.length,8);
const timestamps=new Map(initialAwards.map(a=>[a.id,a.earnedAt]));
result=await call('action',{action:'played',data:{bookingId:'g1'}});assert.equal(result.status,200);assert.equal(result.body.achievementStats.games,6);
assert.deepEqual(result.body.achievements.filter(a=>a.earnedAt).map(a=>[a.id,a.earnedAt]),[...timestamps]);
result=await call('action',{action:'played',data:{bookingId:'future'}});assert.equal(result.status,409);
result=await call('action',{action:'played',data:{bookingId:'foreign'}});assert.equal(result.status,409);
result=await call('action',{action:'played',data:{bookingId:'unmarked'}});assert.equal(result.status,200);assert.equal(result.body.achievementStats.games,7);
result=await call('profile',{userId:'42'},'43');assert.equal(result.status,200);assert.equal(result.body.profile.name,'Артём Чехлов');assert.equal(result.body.profile.username,'fixture_viewer');assert.equal(result.body.sportsProgress.totalMinutes,390);
assert.equal(result.body.bookings,undefined);assert.equal(result.body.attendance,undefined);assert.ok(!JSON.stringify(result.body).includes('closed'));
result=await call('action',{action:'settings',data:{showSportsProgress:false}});assert.equal(result.status,200);assert.equal(result.body.profile.showSportsProgress,false);
result=await call('profile',{userId:'42'},'43');assert.equal(result.status,200);assert.equal(result.body.profile.progressVisible,false);assert.equal(result.body.sportsProgress,null);assert.deepEqual(result.body.achievements,[]);
result=await call('profile',{userId:'42'},'42');assert.equal(result.body.sportsProgress.totalMinutes,390);
result=await call('action',{action:'removeFriend',data:{userId:'43'}});assert.equal(result.status,200);assert.ok(result.body.achievements.find(a=>a.id==='with-friends').earnedAt);
assert.equal(result.body.achievements.find(a=>a.id==='with-friends').earnedAt,timestamps.get('with-friends'));
result=await call('profile',{userId:'999'},'43');assert.equal(result.status,404);
result=await call('profile',{userId:"42' OR 1=1"},'43');assert.equal(result.status,400);
result=await call('profile',{userId:'42',initData:''},'43');assert.equal(result.status,401);
assert.equal(networkCalls,0);

// The quota covers owned, unfinished bookings across all days and venues.
const activeCount = () => Number(sqlite.prepare("SELECT count(*) AS n FROM bookings WHERE host_id='42' AND ends_at > ?").get(Date.now()).n);
async function book(offset, venueId='stadium', id='42') {
  return call('action', {date:moveDate(current,offset),action:'book',data:{venueId,startMinute:600,endMinute:660,visibility:'open',maxParticipants:5}},id);
}
assert.equal(activeCount(),1);
result=await book(2);assert.equal(result.status,200,JSON.stringify(result.body));
result=await book(3,'tennis-1');assert.equal(result.status,200);assert.equal(activeCount(),3);
result=await book(4,'basketball-2');assert.equal(result.status,409);assert.match(result.body.error,/трёх активных броней/);assert.equal(activeCount(),3);
// An identical network retry remains idempotent, even at the limit.
result=await book(3,'tennis-1');assert.equal(result.status,200);assert.equal(activeCount(),3);
// Another player can still create a game and accepted participation uses no quota.
result=await book(4,'basketball-2','43');assert.equal(result.status,200);
const friendGame=sqlite.prepare("SELECT id FROM bookings WHERE host_id='43' AND date=?").get(moveDate(current,4));
sqlite.prepare("INSERT INTO join_requests(id,booking_id,user_id,status) VALUES('quota-guest',?,'42','accepted')").run(friendGame.id);
assert.equal(activeCount(),3);
const ownSecond=sqlite.prepare("SELECT id FROM bookings WHERE host_id='42' AND date=?").get(moveDate(current,2));
result=await call('action',{action:'cancel',data:{bookingId:ownSecond.id}});assert.equal(result.status,200);assert.equal(activeCount(),2);
result=await book(5);assert.equal(result.status,200);assert.equal(activeCount(),3);
// Direct inserts cannot bypass the server quota; past records do not consume it.
assert.throws(()=>game('quota-bypass','volleyball',moveDate(current,6),600,660,'42','open',false),/booking_active_limit/);
game('quota-finished','volleyball',moveDate(current,-1),600,660,'42','open',false);assert.equal(activeCount(),3);
// Two simultaneous creation attempts for the last place result in only one success.
const one=sqlite.prepare("SELECT id FROM bookings WHERE host_id='42' AND date=?").get(moveDate(current,5));
await call('action',{action:'cancel',data:{bookingId:one.id}});
const raced=await Promise.all([book(6),book(7)]);
assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);assert.equal(activeCount(),3);
assert.equal(networkCalls,0);
console.log('API passed: migrations, achievements, sports profiles, visibility, authentication, active booking quota and concurrent creation');
