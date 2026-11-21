import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { handleApi } from '../worker/api.mjs';
import { pairStreak, moveDate, today, timeAt, weekStart } from '../public/domain.mjs';
const fixed = Date.parse('2026-01-05T20:00:00+03:00');
const played = (id,date) => ({id,date,venueId:'stadium',startMinute:600,endMinute:660});
assert.deepEqual(pairStreak([],fixed),{current:0,best:0,games:0,playedThisWeek:false});
const history=[played('a','2025-12-22'),played('b','2025-12-29'),played('b','2025-12-29'),played('c','2026-01-05'),played('future','2026-01-12'),{...played('bad','2026-01-05'),venueId:'invalid'}];
assert.deepEqual(pairStreak(history,fixed),{current:3,best:3,games:3,playedThisWeek:true});
assert.deepEqual(pairStreak(history,fixed+7*86400000),{current:4,best:4,games:4,playedThisWeek:true});
assert.deepEqual(pairStreak(history,fixed+21*86400000),{current:0,best:4,games:4,playedThisWeek:false});
assert.equal(pairStreak([played('x','2026-01-04')],Date.parse('2026-01-04T21:30:00Z')).playedThisWeek,false,'Moscow Monday starts at Sunday 21:00 UTC');
const root=new URL('../',import.meta.url).pathname,sqlite=new DatabaseSync(':memory:');
sqlite.exec('PRAGMA foreign_keys=ON');
for(const f of readdirSync(root+'/migrations').filter(x=>x.endsWith('.sql')).sort())sqlite.exec(readFileSync(root+'/migrations/'+f,'utf8'));
class Statement{constructor(sql,params=[]){this.sql=sql;this.params=params}bind(...p){return new Statement(this.sql,p)}async all(){return {results:sqlite.prepare(this.sql).all(...this.params),success:true}}async first(){return sqlite.prepare(this.sql).get(...this.params)??null}async run(){return {meta:sqlite.prepare(this.sql).run(...this.params),success:true}}}
const DB={prepare:sql=>new Statement(sql),batch:async ss=>Promise.all(ss.map(s=>s.all()))};
const now=Date.now(),current=today(now),monday=weekStart(current),token='123:pair_fixture';
for(const id of ['42','43','44','45'])sqlite.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)').run(id,'','fixture_'+id,'Игрок','Тестовый',Math.floor(now/1000));
sqlite.exec("INSERT INTO friendships(user_a,user_b,requested_by,status) VALUES('42','43','42','accepted'),('42','44','42','pending')");
function game(id,date,host='42',marked=['42','43']){
 sqlite.prepare('INSERT INTO bookings(id,venue_id,date,start_minute,end_minute,starts_at,ends_at,visibility,host_id,max_participants) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,'stadium',date,600,660,timeAt(date,600),timeAt(date,660),'open',host,5);
 for(const user of marked){if(user!==host)sqlite.prepare('INSERT INTO join_requests(id,booking_id,user_id,status) VALUES(?,?,?,?)').run(id+user,id,user,'accepted');sqlite.prepare('INSERT INTO attendance(booking_id,user_id) VALUES(?,?)').run(id,user);}
}
game('host-viewer',moveDate(monday,-14));game('host-friend',moveDate(monday,-7),'43');game('guest-guest',moveDate(monday,-6),'45');
game('one-mark',moveDate(monday,-5),'42',['42']);game('future',moveDate(current,1));game('outsider',moveDate(monday,-4),'45',['42','45']);game('pending-friend',moveDate(monday,-3),'42',['42','44']);
function signed(id){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:Number(id),username:'fixture_'+id})});p.sort();const key=createHmac('sha256','WebAppData').update(token).digest();p.set('hash',createHmac('sha256',key).update([...p].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));return p.toString()}
async function state(id='42'){const r=await handleApi(new Request('https://example.test/api/state',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({initData:signed(id),date:current})}),{DB,TELEGRAM_BOT_TOKEN:token});assert.equal(r.status,200);return r.json()}
let s=await state();assert.deepEqual(s.friends.find(f=>f.id==='43').pairStreak,{current:2,best:2,games:3,playedThisWeek:false});assert.equal('pairStreak' in s.friends.find(f=>f.id==='44'),false);
assert.equal(s.friends.some(f=>f.id==='45'),false);assert.deepEqual((await state('43')).friends.find(f=>f.id==='42').pairStreak,s.friends.find(f=>f.id==='43').pairStreak);
sqlite.prepare('DELETE FROM bookings WHERE id=?').run('host-viewer');s=await state();assert.equal(s.friends.find(f=>f.id==='43').pairStreak.current,1);
sqlite.exec("DELETE FROM friendships WHERE user_a='42' AND user_b='43'");assert.equal((await state()).friends.some(f=>f.id==='43'),false);
// Browser-local demo uses the same completed-attendance criteria.
const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
const {demoRequest}=await import('../public/demo.mjs');demoRequest();const key='letovo-courts-demo-v1',db=JSON.parse(storage.get(key));
db.bookings=[{id:'demo-pair',venueId:'stadium',date:moveDate(monday,-7),startMinute:600,endMinute:660,visibility:'open',hostId:'100',maxParticipants:5,minParticipants:1,audience:'all',revision:0,confirmations:[],requests:[{id:'joined',userId:'101',status:'accepted'}],waitlist:[],playedBy:['100','101']}];storage.set(key,JSON.stringify(db));
assert.equal(demoRequest().friends.find(f=>f.id==='101').pairStreak.current,1);
db.bookings[0].playedBy=['100'];storage.set(key,JSON.stringify(db));assert.equal(demoRequest().friends.find(f=>f.id==='101').pairStreak.current,0);
console.log('Pair streaks passed: Moscow weeks/year, dedup, future exclusion, both attendance, host/guest and guest/guest, symmetry, pending/outsider privacy, deletion and demo parity');
