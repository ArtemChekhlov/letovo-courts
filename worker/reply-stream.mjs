const replyPause = ms => new Promise(resolve => setTimeout(resolve,ms));

// Partial previews contain only a public chat reply; action results enter after
// validation. Planner JSON/reasoning never enter this shared message/draft.
export function createReplyStream({telegram,previewTelegram=telegram,inlineMessageId,chatId,threadId,now=Date.now,pause=replyPause,minIntervalMs=1100}) {
  const startedAt=now(),draftId=Math.floor(Math.random()*2_000_000_000)+1;
  let lastAt=inlineMessageId?startedAt:-Infinity,lastText='',lastStatus='',closed=false,draftSupported=true,heartbeat=null,publicStarted=false;
  let queue=Promise.resolve();
  const target=inlineMessageId?{inline_message_id:inlineMessageId}:{chat_id:chatId,...(threadId?{message_thread_id:threadId}:{})};
  function enqueue(job) { const next=queue.then(job);queue=next.catch(()=>{});return next; }
  async function emit(text,{keyboard,final=false}={}) {
    const wait=lastAt+minIntervalMs-now();
    if(wait>0)await pause(wait);
    lastAt=now();
    if(inlineMessageId) {
      if(text===lastText&&!final)return {ok:true};
      const result=await (final?telegram:previewTelegram)('editMessageText',{...target,text,reply_markup:{inline_keyboard:final?keyboard??[]:[]}});
      if(result?.ok)lastText=text;
      if(result?.ok===false&&result.error_code===429&&final) {
        const retry=Math.min(5000,Math.max(1000,Number(result.parameters?.retry_after??1)*1000));
        await pause(retry);
        return telegram('editMessageText',{...target,text,reply_markup:{inline_keyboard:keyboard??[]}});
      }
      return result;
    }
    if(!draftSupported)return {ok:true};
    const result=await previewTelegram('sendMessageDraft',{...target,draft_id:draftId,text,can_stop:false});
    if(result?.ok===false)draftSupported=false;
    return result;
  }
  function stop() {closed=true;if(heartbeat!==null)clearTimeout(heartbeat);heartbeat=null;}
  function refresh() {
    if(closed||inlineMessageId||!draftSupported)return;
    heartbeat=setTimeout(()=>{
      if(closed)return;
      enqueue(()=>closed?undefined:emit(lastStatus)).catch(()=>{}).finally(refresh);
    },8000);
  }
  async function progress(text) {
    if(closed||publicStarted)return;
    lastStatus=String(text).slice(0,4000);
    if(now()-lastAt<minIntervalMs)return;
    if(!inlineMessageId&&heartbeat===null)refresh();
    await enqueue(()=>closed?undefined:emit(lastStatus)).catch(()=>{});
  }
  async function partial(text) {
    if(closed||!text)return;
    publicStarted=true;
    lastStatus=String(text).slice(0,1200);
    if(now()-lastAt<minIntervalMs)return;
    if(!inlineMessageId&&heartbeat===null)refresh();
    await enqueue(()=>closed?undefined:emit(lastStatus)).catch(()=>{});
  }
  async function finish(text,options={}) {
    if(closed)return {ok:false};
    stop();
    return enqueue(async()=>{
      const complete=String(text).slice(0,4000),chars=Array.from(complete);
      // Fast responses are delivered immediately. Slow, longer responses are
      // revealed in a few bounded frames, without splitting Unicode symbols.
      if(!publicStarted&&now()-startedAt>=1500&&chars.length>180) {
        for(const ratio of chars.length>900?[0.4,0.75]:[0.55]) {
          const prefix=chars.slice(0,Math.floor(chars.length*ratio)).join('');
          try {const result=await emit(prefix);if(result?.ok===false)break;} catch {break;}
        }
      }
      if(inlineMessageId)return emit(complete,{keyboard:options.reply_markup?.inline_keyboard,final:true});
      // Drafts are ephemeral: persist the final message using sendMessage.
      return telegram('sendMessage',{...options,...target,text:complete});
    });
  }
  return {progress,partial,finish,close:stop};
}

export function withPrivateReplyStream(services,message) {
  if(message?.chat?.type!=='private')return services;
  const stream=createReplyStream({telegram:services.telegram,previewTelegram:services.preview,chatId:message.chat.id,threadId:message.message_thread_id});
  let finalSent=false;
  return {
    ...services,
    progress:text=>stream.progress(text),
    partial:text=>stream.partial(text),
    send:async(chatId,text,options={})=>{
      if(String(chatId)!==String(message.chat.id)||finalSent)return services.send(chatId,text,options);
      finalSent=true;
      return stream.finish(text,options);
    },
    closeStream:()=>stream.close(),
  };
}
