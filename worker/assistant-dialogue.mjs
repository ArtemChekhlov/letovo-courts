const dialogueStatement=(env,sql,...values)=>env.DB.prepare(sql).bind(...values);
const dialogueTtl=24*60*60_000;
const dialogueFields=['date','sport','venueId','startMinute','endMinute','duration','maxParticipants','minParticipants','visibility','audience','gameFormat','skillLevel'];
export function dialogueCriteria(plan) {
  return Object.fromEntries(dialogueFields.filter(key=>plan[key]!=null).map(key=>[key,plan[key]]));
}

export async function beginAiDialogue(env,actorId,scope,now=Date.now()) {
  const turnId=crypto.randomUUID();
  const row=await dialogueStatement(env,`INSERT INTO ai_dialogue_tasks(actor_id,scope,turn_id,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(actor_id,scope) DO UPDATE SET turn_id=excluded.turn_id,
      task=CASE WHEN ai_dialogue_tasks.updated_at<? THEN NULL ELSE ai_dialogue_tasks.task END,
      version=ai_dialogue_tasks.version+CASE WHEN ai_dialogue_tasks.updated_at<? THEN 1 ELSE 0 END,
      updated_at=excluded.updated_at RETURNING task,version`,actorId,scope,turnId,now,now-dialogueTtl,now-dialogueTtl).first();
  let task=null;try{task=JSON.parse(row.task);}catch{/* No unfinished task. */}
  return {actorId,scope,turnId,version:row.version,task};
}
export async function currentAiDialogue(env,dialogue) {
  return Boolean(await dialogueStatement(env,'SELECT 1 FROM ai_dialogue_tasks WHERE actor_id=? AND scope=? AND turn_id=?',
    dialogue.actorId,dialogue.scope,dialogue.turnId).first());
}
export async function saveAiDialogue(env,dialogue,task) {
  const row=await dialogueStatement(env,`UPDATE ai_dialogue_tasks SET task=?,version=version+1,updated_at=?
    WHERE actor_id=? AND scope=? AND turn_id=? RETURNING version`,JSON.stringify(task),Date.now(),dialogue.actorId,dialogue.scope,dialogue.turnId).first();
  if(!row)return null;
  dialogue.task=task;dialogue.version=row.version;
  return {dialogueScope:dialogue.scope,dialogueVersion:row.version};
}
export async function validAiDialogueChoice(env,actorId,option) {
  if(!option.dialogueScope)return true;
  return Boolean(await dialogueStatement(env,`SELECT 1 FROM ai_dialogue_tasks
    WHERE actor_id=? AND scope=? AND version=? AND updated_at>?`,actorId,option.dialogueScope,option.dialogueVersion,Date.now()-dialogueTtl).first());
}
export async function completeAiDialogue(env,actorId,option,bookingId,result) {
  if(!option.dialogueScope)return;
  const failed=result?.failed===true||(!result?.sent&&!result?.queued&&result?.failed>0);
  const task={kind:'invite',phase:failed?'recipient':'completed',bookingId,invitation:result??null,
    criteria:dialogueCriteria(option),inviteAllFriends:option.inviteAllFriends===true,
    inviteeName:option.inviteeName??null,inviteeUsername:option.inviteUsername??option.username??null};
  await dialogueStatement(env,`UPDATE ai_dialogue_tasks SET task=?,version=version+1,updated_at=?
    WHERE actor_id=? AND scope=? AND version=?`,JSON.stringify(task),Date.now(),actorId,option.dialogueScope,option.dialogueVersion).run();
}

export function reconcileAiDialogue(plan,pending,text) {
  const mentions=[...new Set((text.match(/@[a-z0-9_]{5,32}\b/ig)??[]).map(value=>value.toLowerCase()))];
  const unfinished=pending&&['recipient','choice'].includes(pending.phase);
  const usernameFollowup=unfinished&&pending.phase==='recipient'&&mentions.length===1;
  const continuing=unfinished&&(plan.continueTask===true||usernameFollowup);
  const next={...plan};
  const carriesUpdate=dialogueFields.some(key=>plan[key]!=null)||plan.inviteeName||plan.inviteeUsername||plan.username||plan.inviteAllFriends||plan.clearInvitation;
  if(plan.intent==='chat'&&!carriesUpdate&&!usernameFollowup)return next;
  if(continuing&&['chat','invite','search','book'].includes(plan.intent)) {
    next.continueTask=true;
    const criteria=pending.criteria??{};
    Object.assign(next,criteria,dialogueCriteria(plan));
    if(plan.sport&&criteria.sport&&plan.sport!==criteria.sport&&!plan.venueId)next.venueId=null;
    if(plan.startMinute!=null&&plan.endMinute==null)next.endMinute=plan.duration?plan.startMinute+plan.duration:null;
    if(plan.duration!=null&&plan.endMinute==null&&plan.startMinute==null&&criteria.startMinute!=null
      &&criteria.endMinute===criteria.startMinute+criteria.duration)next.endMinute=criteria.startMinute+plan.duration;
    const changedName=plan.inviteeName&&plan.inviteeName!==pending.inviteeName;
    next.inviteeName=plan.inviteeName??pending.inviteeName;
    next.inviteeUsername=plan.inviteeUsername??plan.username??(!changedName?pending.inviteeUsername:null);
    next.inviteAllFriends=plan.inviteAllFriends===true||(!changedName&&!next.inviteeUsername&&pending.inviteAllFriends===true);
    if(usernameFollowup){next.inviteeUsername=mentions[0];next.username=mentions[0];next.inviteAllFriends=false;}
    next.inviteeVerified=Boolean(next.inviteeUsername&&next.inviteeUsername===pending.inviteeUsername&&!changedName);
    next.intent=pending.kind==='booking'?'search':'invite';
    next.bookingId=pending.kind==='invite'?(plan.bookingId??pending.bookingId):null;
    next.bookingVerified=Boolean(pending.kind==='invite'&&pending.bookingId&&next.bookingId===pending.bookingId);
  }
  if(next.clearInvitation) {next.inviteeName=null;next.inviteeUsername=null;next.username=null;next.inviteAllFriends=false;}
  return next;
}

const dialogueName=value=>String(value??'').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^a-zа-я\s]/g,' ').trim();
export function aiInviteeCandidates(value,context) {
  const name=dialogueName(value);
  if(!name)return [];
  const tokens=name.replace(/^(?:с|со)\s+/u,'').split(/\s+/);
  return (context.friends??[]).filter(item=>item.username&&tokens.every(token=>{
    const stem=token.replace(/(?:ей|ом|ем|ой|ам|ям|а|я|ю|у|е|и|ы|ь)$/u,'');
    return dialogueName(item.name).split(/\s+/).some(word=>word===token||(stem.length>=3&&word.startsWith(stem)));
  }));
}
export function resolveAiInvitee(plan,context,text) {
  if(plan.inviteAllFriends)return {allFriends:true};
  const username=String(plan.inviteeUsername??plan.username??'').replace(/^@/,'');
  const friend=context.friends?.find(item=>item.username?.toLowerCase()===username.toLowerCase());
  const explicit=/^[a-z0-9_]{5,32}$/i.test(username)&&new RegExp(`@${username}\\b`,'i').test(text);
  const continuing=plan.continueTask===true;
  if(explicit||plan.inviteeVerified)return {username,explicit};
  const name=dialogueName(plan.inviteeName);
  if(!name)return friend&&continuing?{username,explicit:false}:null;
  const matches=aiInviteeCandidates(plan.inviteeName,context);
  return matches.length===1?{username:matches[0].username.replace(/^@/,''),explicit:false}:null;
}
