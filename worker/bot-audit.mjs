import { sharedHistoryScope, historyAuthor } from './assistant-history.mjs';

export const BOT_AUDIT_RETENTION_MS = 30 * 24 * 60 * 60_000;
const botAuditStatement = (env,sql,...values) => env.DB.prepare(sql).bind(...values);

export function redactBotAudit(value, depth=0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value
    .replace(/\b\d{6,}:[a-z0-9_-]{20,}/gi,'[telegram token removed]')
    .replace(/\b\d{6,}%3a[a-z0-9_%_-]{20,}/gi,'[telegram token removed]')
    .replace(/\bsk-[a-z0-9_-]{8,}/gi,'[api key removed]')
    .replace(/\bsk%2d[a-z0-9_%_-]{8,}/gi,'[api key removed]')
    .replace(/\bBearer\s+[^\s"',;]+/gi,'Bearer [removed]')
    .replace(/\bBearer%20[^\s"',;&]+/gi,'Bearer [removed]')
    .replace(/((?:tgWebAppData|initData|api[_-]?key|secret|token|password|authorization)\s*[=:]\s*)[^\s&#"']+/gi,'$1[removed]')
    .slice(0,4000);
  if (depth>=5) return '[details limited]';
  if (Array.isArray(value)) return value.slice(0,20).map(item=>redactBotAudit(item,depth+1));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0,40).map(([key,item])=>[
    key, /token|secret|password|authorization|cookie|initdata|api.?key|file_id|file_path|guest_query_id|inline_message_id/i.test(key)
      ? '[removed]' : redactBotAudit(item,depth+1),
  ]));
  return String(value).slice(0,100);
}

export async function recordBotAudit(env,phase,details={}) {
  const audit=env.BOT_AUDIT;
  if (!audit?.id || !env.DB) return;
  if (phase==='failure') {audit.outcome='failed';audit.failureStage=details.stage??'unknown';}
  if (phase==='duplicate' && !audit.outcome) audit.outcome='duplicate';
  if (phase==='rate_limited') audit.outcome='rate_limited';
  if (phase==='action_result' && details.ok===false && !audit.outcome) audit.outcome='rejected';
  if (phase==='delivery' && details.ok===false) {audit.outcome='delivery_error';audit.failureStage='telegram';}
  if (phase==='delivery' && details.ok===true) audit.replies++;
  try {
    const serialized=JSON.stringify(redactBotAudit(details));
    const bounded=serialized.length<=24000?serialized:JSON.stringify({limited:true,summary:serialized.slice(0,23000)});
    await botAuditStatement(env,'INSERT INTO bot_interaction_events(interaction_id,phase,details,created_at) VALUES(?,?,?,?)',
      audit.id,phase,bounded,Date.now()).run();
  } catch (error) {console.warn('Bot journal write failed',error?.name);}
}

export async function beginBotAudit(env,update) {
  if (!env.DB || !update || typeof update!=='object') return null;
  try {
    const callback=update.callback_query, message=update.guest_message??update.message;
    const kind=update.guest_message?'guest':callback?'callback':update.inline_query?'inline':update.message?'message':null;
    if (!kind) return null;
    if (message?.from?.is_bot) return null;
    if (kind==='message' && ['group','supergroup'].includes(message.chat?.type)
      && !/@LetovoFitBot\b|^\/(?:play|book|suggest|suggest_off|help)(?:\s|$)/i.test(message.text??message.caption??'')
      && message.reply_to_message?.from?.username?.toLowerCase()!=='letovofitbot') return null;
    const from=message?.from??callback?.from??update.inline_query?.from;
    let scope=null;
    if (message?.chat) {
      const framed=kind==='guest'?{...message,chat:{id:`guest:${message.chat.type}:${message.chat.id}:${message.message_thread_id??0}`,type:'supergroup'}}:message;
      scope=sharedHistoryScope(framed)??`bot:private:${message.chat.id}`;
    } else if (callback?.inline_message_id) {
      const row=await botAuditStatement(env,'SELECT actor_id,scope FROM ai_guest_messages WHERE inline_message_id=?',callback.inline_message_id).first();
      if (row) scope=sharedHistoryScope({from:{id:Number(row.actor_id)},guest_query_id:'audit',chat:{id:row.scope,type:'supergroup'}});
    } else if (callback?.message?.chat) {
      scope=sharedHistoryScope({from,chat:callback.message.chat,message_thread_id:callback.message.message_thread_id})??`bot:private:${callback.message.chat.id}`;
    }
    const button=callback?.message?.reply_markup?.inline_keyboard?.flat().find(item=>item.callback_data===callback.data);
    const input=message?.text??message?.caption??update.inline_query?.query??(callback?`[Кнопка] ${button?.text??String(callback.data??'').split(':').slice(0,2).join(':')}`:'');
    const now=Date.now(), updateId=Number.isSafeInteger(update.update_id)?update.update_id:null;
    const row=await botAuditStatement(env,`INSERT INTO bot_interactions(id,telegram_update_id,kind,scope,actor_id,actor_name,input_type,input_text,started_at,last_seen_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(telegram_update_id) DO UPDATE SET
      delivery_count=bot_interactions.delivery_count+1,last_seen_at=excluded.last_seen_at RETURNING id,delivery_count`,
      crypto.randomUUID(),updateId,kind,scope,from?.id==null?null:String(from.id),redactBotAudit(from?historyAuthor(from):''),
      message?.voice?'voice':callback?'button':'text',redactBotAudit(input),now,now).first();
    return {id:row.id,startedAt:now,duplicate:row.delivery_count>1,replies:0,outcome:null,failureStage:null};
  } catch (error) {console.warn('Bot journal start failed',error?.name);return null;}
}

export async function finishBotAudit(env,httpStatus) {
  const audit=env.BOT_AUDIT;
  if (!audit?.id || !env.DB) return;
  try {
    if (audit.duplicate) {await recordBotAudit(env,'retry',{httpStatus});return;}
    const outcome=httpStatus>=400?'failed':audit.outcome??(audit.replies?'completed':'no_reply');
    await botAuditStatement(env,`UPDATE bot_interactions SET outcome=?,failure_stage=?,http_status=?,finished_at=?,elapsed_ms=? WHERE id=?`,
      outcome,audit.failureStage,httpStatus,Date.now(),Math.max(0,Date.now()-audit.startedAt),audit.id).run();
    console.info('Bot interaction',JSON.stringify({id:audit.id,outcome,elapsedMs:Math.max(0,Date.now()-audit.startedAt)}));
  } catch (error) {console.warn('Bot journal finish failed',error?.name);}
}

export async function recordBotDelivery(env,method,input,result,error) {
  if (!env.BOT_AUDIT) return;
  const meaningful=['sendMessage','sendMessageDraft','editMessageText','answerGuestQuery','answerInlineQuery','answerCallbackQuery','sendPhoto','editMessageReplyMarkup'];
  if (!meaningful.includes(method)) return;
  const payload=method==='answerGuestQuery'?input.result:input;
  await recordBotAudit(env,env.BOT_AUDIT_PREVIEW?'preview_delivery':'delivery',{method,ok:!error&&result?.ok===true,code:result?.error_code,error:error?.name,
    description:result?.ok===false?result.description:undefined,recipient:input.chat_id,
    text:payload?.text??payload?.input_message_content?.message_text??payload?.caption,
    buttons:payload?.reply_markup?.inline_keyboard?.map(row=>row.map(button=>button.text))});
}

export function auditBotServices(env,services) {
  if (!env.BOT_AUDIT) return services;
  const wrapped={...services};
  for (const method of ['snapshot','search','availability','invitationAudience','invitationStatus','book','cancel','invite','reschedule','repeat','leave','card']) {
    if (typeof services[method]!=='function') continue;
    wrapped[method]=async (...args)=>{
      const startedAt=Date.now();
      await recordBotAudit(env,'tool_call',{method,args});
      try {
        const result=await services[method](...args);
        const details=method==='snapshot'?{currentDate:result.currentDate,profileComplete:result.profile?.profileComplete,
          preferences:result.profile?.bookingPreferences,mineCount:result.mine?.length,friendCount:result.friends?.length}
          :method==='card'?{ok:result?.ok}:result;
        await recordBotAudit(env,'tool_result',{method,result:details,elapsedMs:Math.max(0,Date.now()-startedAt)});
        return result;
      } catch (error) {
        await recordBotAudit(env,'tool_result',{method,ok:false,status:error?.status,error:error?.name,
          message:error?.status?error.message:undefined,elapsedMs:Math.max(0,Date.now()-startedAt)});
        throw error;
      }
    };
  }
  return wrapped;
}

export async function pruneBotAudit(env,now=Date.now()) {
  if (!env.DB) return;
  try {
    await botAuditStatement(env,"UPDATE bot_interactions SET outcome='interrupted',finished_at=? WHERE outcome='processing' AND started_at<?",now,now-5*60_000).run();
    await botAuditStatement(env,'DELETE FROM bot_interactions WHERE started_at<?',now-BOT_AUDIT_RETENTION_MS).run();
  } catch (error) {console.warn('Bot journal cleanup failed',error?.name);}
}
