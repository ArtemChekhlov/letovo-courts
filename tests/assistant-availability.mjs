import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { assistantServices } from '../worker/api.mjs';
import { makeWorker } from '../worker/index.mjs';
import { aiPlan } from '../worker/assistant-llm.mjs';
import { today, timeAt } from '../public/domain.mjs';

const root = new URL('../', import.meta.url), db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const name of readdirSync(new URL('migrations/',root)).filter(name=>name.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(`migrations/${name}`,root),'utf8'));
class AvailabilityStatement {
  constructor(sql,values=[]) { this.sql=sql;this.values=values; }
  bind(...values) { return new AvailabilityStatement(this.sql,values); }
  async first() { return db.prepare(this.sql).get(...this.values)??null; }
  async all() { return {results:db.prepare(this.sql).all(...this.values)}; }
  async run() { return {meta:db.prepare(this.sql).run(...this.values)}; }
}
const env={DB:{prepare:sql=>new AvailabilityStatement(sql),batch:async rows=>{const result=[];for(const row of rows)result.push(await row.all());return result;}}};
const realNow=Date.now,day=today();
const realFetch=globalThis.fetch;
let now=timeAt(day,17*60+33);
Date.now=()=>now;
db.function('unixepoch',()=>Math.floor(now/1000));
db.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)').run('42','','availability_fixture','Игрок','Тестовый',Math.floor(now/1000));
db.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at) VALUES(?,?,?,?,?,?)').run('43','','danya_fixture','Даня','Тестовый',Math.floor(now/1000));
env.TELEGRAM_BOT_TOKEN='100:availability_fixture';
env.TELEGRAM_WEBHOOK_SECRET='availability-hook';
env.LETOVO_API_KEY='school-fixture';
let plan={intent:'search',sport:'Теннис',date:day,duration:60,reply:'Подберу варианты.',inviteeName:'Даню'};
const messages=[];
globalThis.fetch=async(url,options)=>{
  if(String(url)==='https://llm.letovo.site/api/chat/completions') return Response.json({choices:[{message:{content:JSON.stringify(plan)},finish_reason:'stop'}]});
  const method=String(url).split('/').at(-1),body=JSON.parse(options.body);
  messages.push({method,body});return Response.json({ok:true,result:{message_id:messages.length}});
};
const worker=makeWorker({});let sequence=1;
async function update(data){return worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:sequence++,...data})}),env,{});}
const message=text=>({from:{id:42},chat:{id:42,type:'private'},text});
const services=assistantServices(env);
const base={date:day,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'casual',skillLevel:'any'};
try {
  await services.book('42',{...base,venueId:'workout-1',startMinute:1063,endMinute:1123});
  await services.book('42',{...base,venueId:'stadium',startMinute:1140,endMinute:1200});
  const options=await services.search('42',{date:day,sport:'Теннис',duration:60});
  assert.deepEqual(options.map(option=>[option.venueId,option.startMinute,option.endMinute]),[
    ['tennis-1',1200,1260],['tennis-2',1200,1260],
  ],'Free 20:00–21:00 must not disappear because now is 17:33');
  const conflict=await services.availability('42',{date:day,sport:'Теннис',duration:60,startMinute:1054,endMinute:1140});
  assert.equal(conflict.reason,'personal_conflict');assert.equal(conflict.options.length,0);
  assert.equal((await services.availability('42',{date:day,sport:'Теннис',duration:60,startMinute:1140,endMinute:1160})).reason,'window_too_short');
  await assert.rejects(()=>services.availability('42',{date:day,sport:'Теннис',venueId:'workout-1'}),/не означает, что она занята/);
  const context=await services.snapshot('42');
  plan={...plan,venueId:'workout-1'};
  assert.equal((await aiPlan('Забронь теннис на сегодня',context,[],env)).venueId,null,'A stale workout ID cannot silently eliminate all tennis courts');
  await update({message:message('Забронь теннис на сегодня и пригласи Даню')});
  let offer=messages.filter(item=>item.method==='sendMessage').at(-1).body;
  assert.match(offer.text,/Площадки доступны/);assert.match(offer.text,/20:00–21:00/);
  assert.match(offer.text,/Даню/);assert.match(offer.text,/@username/);
  assert.ok(!offer.text.includes('свободных площадок нет'));
  plan={intent:'search',sport:'Теннис',date:day,duration:60,startMinute:1054,endMinute:1140,reply:'Проверю ещё раз.'};
  await update({message:message('В смысле нет тенниса на сегодня?')});
  offer=messages.filter(item=>item.method==='sendMessage').at(-1).body;
  assert.match(offer.text,/Площадки свободны/);assert.match(offer.text,/твоими играми/);
  assert.match(offer.text,/В этот же день есть другое время/);
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/20:00–21:00/);
  db.prepare("INSERT INTO friendships(user_a,user_b,requested_by,status) VALUES('42','43','42','accepted')").run();
  plan={intent:'search',sport:'Теннис',date:day,duration:60,reply:'Подберу игру.',inviteeName:'Даню',inviteeUsername:'@danya_fixture'};
  await update({message:message('Забронь теннис на сегодня и пригласи Даню')});
  offer=messages.filter(item=>item.method==='sendMessage').at(-1).body;
  assert.match(offer.text,/бронь, и приглашение/);
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/@danya_fixture/);
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get().n,2,'Compound request waits for confirmation');
  const cb={id:'compound-confirmation',from:{id:42},data:offer.reply_markup.inline_keyboard[0][0].callback_data,message:{chat:{id:42,type:'private'},message_id:100}};
  await update({callback_query:cb});
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get().n,3);
  const invitations=()=>messages.filter(item=>item.method==='sendMessage'&&String(item.body.chat_id)==='43'&&/приглашают/.test(item.body.text));
  assert.equal(invitations().length,1,'Invite sent only after a successful booking confirmation');
  await update({callback_query:cb});
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get().n,3);assert.equal(invitations().length,1);
  const created=db.prepare("SELECT id,revision FROM bookings WHERE venue_id LIKE 'tennis-%' AND host_id='42' AND date=?").get(day);
  await services.cancel('42',{bookingId:created.id,revision:created.revision});
  plan={...plan,inviteeName:null,inviteeUsername:'@missing_fixture'};
  await update({message:message('Забронь теннис на сегодня и пригласи @missing_fixture')});
  offer=messages.filter(item=>item.method==='sendMessage').at(-1).body;
  const failedInvite={...cb,id:'missing-recipient',data:offer.reply_markup.inline_keyboard[0][0].callback_data};
  await update({callback_query:failedInvite});
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get().n,3,'Invite failure must preserve successful booking');
  assert.match(messages.filter(item=>item.method==='editMessageText').at(-1).body.text,/Бронь создана, но приглашение не отправлено/);
  await update({callback_query:failedInvite});
  assert.equal(db.prepare('SELECT count(*) n FROM bookings').get().n,3,'Retry must not repeat booking after invite failure');
} finally {Date.now=realNow;globalThis.fetch=realFetch;db.close();}
console.log('Assistant availability/conversation passed: exact free boundaries, personal/venue constraints, stale filter recovery, concrete explanations, preserving invite request and confirmed/deduplicated book+invite');
