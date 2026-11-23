import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync,readdirSync } from 'node:fs';
import { makeWorker } from '../worker/index.mjs';
import { assistantServices,sendAiInvitations } from '../worker/api.mjs';
import { today,timeAt,moveDate } from '../public/domain.mjs';

const root=new URL('../',import.meta.url),db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for(const file of readdirSync(new URL('migrations/',root)).filter(name=>name.endsWith('.sql')).sort())db.exec(readFileSync(new URL('migrations/'+file,root),'utf8'));
class DialogueStatement {
  constructor(sql,values=[]){this.sql=sql;this.values=values;}
  bind(...values){return new DialogueStatement(this.sql,values);}
  async first(){return db.prepare(this.sql).get(...this.values)??null;}
  async all(){return {results:db.prepare(this.sql).all(...this.values)};}
  async run(){return {meta:db.prepare(this.sql).run(...this.values)};}
}
const env={DB:{prepare:sql=>new DialogueStatement(sql),batch:async statements=>Promise.all(statements.map(row=>row.all()))},
  LETOVO_API_KEY:'fixture-school-key',TELEGRAM_BOT_TOKEN:'100:fixture_dialogue',TELEGRAM_WEBHOOK_SECRET:'fixture-dialogue-hook'};
const realNow=Date.now,realFetch=globalThis.fetch,day=today(),tomorrow=moveDate(day,1),wednesday=moveDate(day,2);
let now=timeAt(day,10*60),sequence=1,nextPlan,contexts=[],messages=[],failDelivery=null,deferredModel=null;
Date.now=()=>now;db.function('unixepoch',()=>Math.floor(now/1000));
for(const [id,username,name,mode] of [['42','host_fixture','Организатор','all'],['43','danya_fixture','Данил','all'],['44','alex_fixture','Алекс','important'],['45','daniil_fixture','Даниил','all']])
  db.prepare('INSERT INTO users(id,name,username,first_name,last_name,telegram_auth_at,notification_mode) VALUES(?,?,?,?,?,?,?)').run(id,'',username,name,'Тестовый',Math.floor(now/1000),mode);
const friend=id=>db.prepare("INSERT OR IGNORE INTO friendships(user_a,user_b,requested_by,status) VALUES('42',?,'42','accepted')").run(id);
friend('43');friend('44');
globalThis.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);
  if(String(url)==='https://llm.letovo.site/api/chat/completions'){
    contexts.push(JSON.parse(body.messages.find(item=>item.content.startsWith('Context: ')).content.slice(9)));
    if(deferredModel){const deferred=deferredModel;deferredModel=null;deferred.entered();return deferred.response;}
    return Response.json({choices:[{message:{content:JSON.stringify(nextPlan)},finish_reason:'stop'}]});
  }
  const method=String(url).split('/').at(-1);messages.push({method,body});
  if(method==='sendMessage'&&String(body.chat_id)==='43'&&body.text.startsWith('Тебя приглашают')&&failDelivery){
    if(failDelivery==='network')throw new Error('fixture network failure');
    return Response.json({ok:false,error_code:429,parameters:{retry_after:1}});
  }
  return Response.json({ok:true,result:{message_id:messages.length}});
};
const worker=makeWorker({}),services=assistantServices(env);
const countBookings=()=>db.prepare('SELECT count(*) n FROM bookings').get().n;
const invitations=()=>messages.filter(item=>item.method==='sendMessage'&&item.body.text.startsWith('Тебя приглашают'));
const base={intent:'search',date:tomorrow,sport:'Теннис',startMinute:960,endMinute:1020,duration:60,reply:'Подберу время.'};
const send=payload=>worker.fetch(new Request('https://fixture.invalid/api/telegram',{method:'POST',headers:{'content-type':'application/json','X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({update_id:sequence++,...payload})}),env,{});
const msg=(text,actor=42,chat=42)=>({from:{id:actor},chat:{id:chat,type:chat<0?'supergroup':'private'},text});
async function ask(text,plan=base,actor=42,chat=42){now+=6*60_000;nextPlan=plan;await send({message:msg(text,actor,chat)});return messages.filter(item=>item.method==='sendMessage'&&String(item.body.chat_id)===String(chat)).at(-1)?.body;}
function callback(offer,actor=42,chat=42){return {id:'choice-'+sequence,from:{id:actor},data:offer.reply_markup.inline_keyboard[0][0].callback_data,message:{chat:{id:chat,type:chat<0?'supergroup':'private'},message_id:sequence}};}
const click=(offer,actor=42,chat=42)=>send({callback_query:callback(offer,actor,chat)});
function reset(){
  db.exec('DELETE FROM bookings; DELETE FROM ai_dialogue_tasks; DELETE FROM ai_history; DELETE FROM ai_chat_history; DELETE FROM ai_proposals; DELETE FROM ai_requests;');
  db.prepare("DELETE FROM friendships WHERE user_b='45'").run();contexts=[];messages=[];failDelivery=null;
}
try {
  // Inflected name and an implicit companion must survive without an invite verb.
  let offer=await ask('Забронируй нам с Даней теннис завтра в 16:00 на час',{...base,intent:'book',inviteeName:'Даней'});
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/@danya_fixture/);
  assert.equal(countBookings(),0);assert.equal(invitations().length,0);
  await click(offer);assert.equal(countBookings(),1);assert.equal(invitations().length,1);
  assert.match(messages.filter(item=>item.method==='editMessageText').at(-1).body.text,/Приглашение отправлено/);
  await ask('Приглашение отправил?',{intent:'chat',reply:'Да, приглашение отправлено.'});
  assert.equal(contexts.at(-1).pendingTask.invitationStatus.counts.sent,1,'Use current delivery state for status questions');
  assert.equal(invitations().length,1,'A status question must not resend');

  // Ambiguous people: keep the exact game while accepting a conversational username clarification.
  reset();friend('45');
  let question=await ask('Забронируй нам с Даней теннис завтра в 16:00 на час',{...base,inviteeName:'Даней'});
  assert.match(question.text,/@username/);assert.match(question.text,/параметры игры уже помню/);
  offer=await ask('@danya_fixture или что-то такое',{intent:'chat',reply:'Уточнение получено.'});
  assert.equal(contexts.at(-1).pendingTask.phase,'recipient');
  assert.equal(contexts.at(-1).pendingTask.criteria.startMinute,960);
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/16:00–17:00/);
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/@danya_fixture/);
  await click(offer);assert.equal(invitations().length,1);assert.equal(String(invitations()[0].body.chat_id),'43');

  // If booking succeeded but the recipient was not registered, clarify the
  // recipient against that booking rather than creating another reservation.
  reset();
  offer=await ask('Забронируй теннис завтра в 16:00 и пригласи @missing_fixture',{...base,inviteeUsername:'@missing_fixture'});
  await click(offer);assert.equal(countBookings(),1);assert.equal(invitations().length,0);
  offer=await ask('@danya_fixture или что-то такое',{intent:'chat',reply:'Понял уточнение.'});
  assert.equal(contexts.at(-1).pendingTask.phase,'recipient');
  assert.match(offer.text,/Пригласить @danya_fixture/);
  await click(offer);assert.equal(countBookings(),1);assert.equal(invitations().length,1);

  // Replace a recipient, including stale model username, and reject the old buttons.
  reset();
  const old=await ask('Забронируй с Алексом теннис завтра в 16:00 на час',{...base,inviteeName:'Алексом',inviteeUsername:'@alex_fixture'});
  offer=await ask('Ладно, давай не с Алексом, а с Даней',{intent:'invite',continueTask:true,inviteeName:'Даней',username:'@alex_fixture',reply:'Заменю получателя.'});
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/@danya_fixture/);
  await click(old);assert.equal(countBookings(),0,'Old recipient choices are invalid after correction');
  await click(offer);assert.equal(countBookings(),1);assert.equal(String(invitations()[0].body.chat_id),'43');

  // A partial plan for a duration correction may merge the remembered date/time.
  reset();await ask('Теннис завтра в 16:00 с Даней',{...base,inviteeName:'Даней'});
  offer=await ask('Лучше на полтора часа',{intent:'book',continueTask:true,duration:90,reply:'Увеличу длительность.'});
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/16:00–17:30/);
  assert.match(offer.reply_markup.inline_keyboard[0][0].text,/@danya_fixture/);

  // A new independent game does not inherit the previous invitation.
  reset();await ask('Теннис с Алексом завтра в 16:00',{...base,inviteeName:'Алексом',inviteeUsername:'@alex_fixture'});
  offer=await ask('Лучше найди волейбол в среду в 17:30 на час',{...base,date:wednesday,sport:'Волейбол',startMinute:1050,endMinute:1110});
  assert.ok(!offer.reply_markup.inline_keyboard[0][0].text.includes('@alex_fixture'));
  await click(offer);assert.equal(invitations().length,0);

  // Invite all accepted friends while creating the requested game, never an unrelated old game.
  reset();
  await services.book('42',{venueId:'tennis-1',date:tomorrow,startMinute:960,endMinute:1020,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'casual',skillLevel:'any'});
  const bulk={intent:'invite',inviteAllFriends:true,date:wednesday,sport:'Турники',startMinute:1050,reply:'Предложу игру и приглашения.'};
  offer=await ask('Пригласи всех моих друзей на турники в среду с 17:30',bulk);
  assert.match(offer.text,/всех друзей \(2\)/);assert.match(offer.reply_markup.inline_keyboard[0][0].text,/17:30/);
  assert.equal(invitations().length,0);await click(offer);
  assert.equal(countBookings(),2);assert.equal(invitations().length,1,'Important-only recipients do not receive optional invitations');
  assert.match(messages.filter(item=>item.method==='editMessageText').at(-1).body.text,/отправлено 1, пропущено 1/);
  assert.equal(db.prepare('SELECT count(*) n FROM join_requests').get().n,0,'An invitation is not automatic participation');
  await click(offer);assert.equal(invitations().length,1,'Repeated confirmation cannot repeat delivery');
  const game=db.prepare("SELECT id FROM bookings WHERE venue_id LIKE 'workout%' AND date=?").get(wednesday);
  const audience=await services.invitationAudience('42');
  await services.invite('42',{bookingId:game.id,allFriends:true,friendSetHash:audience.friendSetHash});
  assert.equal(invitations().length,1,'A new request for the same game also deduplicates recipients');

  reset();offer=await ask('Пригласи всех друзей на турники в среду',bulk);friend('45');
  await click(offer);assert.equal(countBookings(),0,'Changed friend list needs fresh confirmation before creating a game');
  assert.match(messages.filter(item=>item.method==='answerCallbackQuery').at(-1).body.text,/Список друзей изменился/);

  // Shared history is not shared authorization or pending-task ownership.
  reset();friend('45');
  await ask('@LetovoFitBot забронируй с Даней теннис завтра в 16:00',{...base,inviteeName:'Даней'},42,-99);
  await ask('@LetovoFitBot @danya_fixture или что-то такое',{intent:'chat',reply:'Что именно нужно сделать?'},44,-99);
  assert.equal(contexts.at(-1).pendingTask,null);assert.equal(countBookings(),0);
  await ask('@danya_fixture или что-то такое',{intent:'chat',reply:'Что именно нужно сделать?'},42,42);
  assert.equal(contexts.at(-1).pendingTask,null,'Another chat does not inherit the unfinished request');
  now+=25*60*60_000;
  await ask('@LetovoFitBot @danya_fixture',{intent:'chat',reply:'Что именно нужно сделать?'},42,-99);
  assert.equal(contexts.at(-1).pendingTask,null,'Unfinished tasks expire after a day');

  // Definite Telegram rejection may retry; ambiguous network delivery never auto-repeats.
  reset();now=timeAt(day,12*60);
  const booked=await services.book('42',{venueId:'tennis-1',date:tomorrow,startMinute:960,endMinute:1020,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'casual',skillLevel:'any'});
  failDelivery='rate';const queued=await services.invite('42',{bookingId:booked.id,username:'@danya_fixture'});
  assert.equal(queued.queued,1);assert.equal(queued.sent,false);
  failDelivery=null;now+=61_000;await sendAiInvitations(env,now);
  assert.equal(db.prepare('SELECT status FROM bot_game_invitations').get().status,'sent');
  reset();const uncertain=await services.book('42',{venueId:'tennis-1',date:tomorrow,startMinute:960,endMinute:1020,maxParticipants:4,minParticipants:2,visibility:'open',audience:'all',gameFormat:'casual',skillLevel:'any'});
  failDelivery='network';await services.invite('42',{bookingId:uncertain.id,username:'@danya_fixture'});
  assert.equal(db.prepare('SELECT status FROM bot_game_invitations').get().status,'uncertain');
  const attempts=invitations().length;failDelivery=null;now+=10*60_000;await sendAiInvitations(env,now);
  assert.equal(invitations().length,attempts);

  // A slower earlier response cannot overwrite or execute after a newer request.
  reset();let entered,release;
  const ready=new Promise(resolve=>entered=resolve),response=new Promise(resolve=>release=resolve);
  deferredModel={entered,response};
  const slow=ask('Забронируй стадион завтра с 16:00 до 17:00',{...base,intent:'book',venueId:'stadium',sport:'Футбол'});
  await ready;
  await ask('Теперь теннис завтра в 18:00',{...base,startMinute:1080,endMinute:1140});
  release(Response.json({choices:[{message:{content:JSON.stringify({...base,intent:'book',venueId:'stadium',sport:'Футбол'})},finish_reason:'stop'}]}));
  await slow;assert.equal(countBookings(),0);
  assert.equal(JSON.parse(db.prepare("SELECT task FROM ai_dialogue_tasks WHERE actor_id='42' AND scope='bot:private:42'").get().task).criteria.startMinute,1080);
} finally {globalThis.fetch=realFetch;Date.now=realNow;db.close();}
console.log('Dialogue/invitations passed: implicit companion, inflected/ambiguous names, conversational follow-up, recipient replacement, stale buttons, group/PM/TTL isolation, all-friend confirmation, delivery preferences/dedup/retry and slow-response races');
