// Only the public reply of a chat plan may be previewed. Action plans stay
// hidden until the full plan and authoritative action results are checked.
function assistantStreamString(source,start) {
  if(source[start]!== '"')return null;
  let end=start+1;
  while(end<source.length) {
    if(source[end]==='"') {
      try{return {value:JSON.parse(source.slice(start,end+1)).replace(/[\ud800-\udbff]$/,''),end:end+1,complete:true};}catch{return null;}
    }
    if(source[end]==='\\') {
      if(end+1>=source.length)break;
      if(source[end+1]==='u') {
        if(end+6>source.length)break;
        if(!/^[0-9a-f]{4}$/i.test(source.slice(end+2,end+6)))return null;
        end+=6;continue;
      }
      if(!/["\\/bfnrt]/.test(source[end+1]))return null;
      end+=2;continue;
    }
    if(source.charCodeAt(end)<32)return null;
    end++;
  }
  try {
    const value=JSON.parse(source.slice(start,end)+'"').replace(/[\ud800-\udbff]$/,'');
    return {value,end,complete:false};
  } catch{return null;}
}

export function assistantPublicReply(source,validatePrefix) {
  let index=0;
  const whitespace=()=>{while(index<source.length&&/\s/.test(source[index]))index++;};
  whitespace();if(source[index++]!=='{')return null;
  const fields=Object.create(null);
  while(index<source.length) {
    whitespace();const key=assistantStreamString(source,index);
    if(!key?.complete||Object.hasOwn(fields,key.value))return null;
    index=key.end;whitespace();if(source[index++]!==':')return null;
    whitespace();
    if(key.value==='reply') {
      if(fields.intent!=='chat')return null;
      const reply=assistantStreamString(source,index);
      if(!reply||!reply.value||reply.value.length>1200||/[\u0000-\u001f]/.test(reply.value))return null;
      try{if(validatePrefix?.({...fields,reply:reply.value})?.intent!=='chat')return null;}catch{return null;}
      if(reply.complete&&!/^\s*}?\s*$/.test(source.slice(reply.end)))return null;
      return reply.value;
    }
    let end=index;
    if(source[index]==='"') {
      const value=assistantStreamString(source,index);if(!value?.complete)return null;
      fields[key.value]=value.value;end=value.end;
    } else {
      while(end<source.length&&source[end]!==','&&source[end]!=='}')end++;
      if(end===source.length)return null;
      try{fields[key.value]=JSON.parse(source.slice(index,end));}catch{return null;}
      if(fields[key.value]!==null&&typeof fields[key.value]!=='number'&&typeof fields[key.value]!=='boolean')return null;
    }
    index=end;whitespace();if(source[index++]!==',')return null;
  }
  return null;
}

export async function readAssistantCompletion(response,{onReply,validatePrefix}={}) {
  if(!response.headers.get('content-type')?.includes('text/event-stream')) {
    const data=await response.json().catch(()=>null);
    return data?.choices?.[0]?.message?.content;
  }
  if(!response.body)throw new Error('Школьный API вернул пустой поток.');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer='',dataLines=[],raw='',done=false,finishReason=null,lastReply='',bytes=0;
  async function event() {
    if(!dataLines.length)return;
    const data=dataLines.join('\n');dataLines=[];
    if(!data.trim())return;
    if(data.trim()==='[DONE]'){done=true;return;}
    let parsed;try{parsed=JSON.parse(data);}catch{throw new Error('Некорректный поток школьного API.');}
    if(parsed.error)throw new Error('Школьный API прервал поток.');
    const choice=parsed.choices?.find(item=>item.index==null||item.index===0);
    if(choice?.finish_reason)finishReason=choice.finish_reason;
    const delta=choice?.delta?.content;
    // Never display or log reasoning_content or tool-call deltas.
    if(typeof delta!=='string')return;
    raw+=delta;if(raw.length>24000)throw new Error('Ответ модели слишком большой.');
    if(typeof onReply==='function') {
      const reply=assistantPublicReply(raw,validatePrefix);
      if(reply&&reply!==lastReply) {
        lastReply=reply;
        try{await onReply(reply);}catch{/* Preview errors must not abort the plan. */}
      }
    }
  }
  async function line(value) {
    if(!value){await event();return;}
    if(value.startsWith('data:'))dataLines.push(value.slice(5).replace(/^ /,''));
  }
  try {
    while(!done) {
      const chunk=await reader.read();
      if(chunk.done){buffer+=decoder.decode();break;}
      bytes+=chunk.value.byteLength;
      if(bytes>2_000_000)throw new Error('Поток модели слишком большой.');
      buffer+=decoder.decode(chunk.value,{stream:true});
      let split;
      while(!done&&(split=buffer.indexOf('\n'))>=0) {
        const value=buffer.slice(0,split).replace(/\r$/,'');buffer=buffer.slice(split+1);
        await line(value);
      }
      if(buffer.length>64000)throw new Error('Некорректный поток школьного API.');
    }
    if(!done){if(buffer)await line(buffer.replace(/\r$/,''));await event();}
    if(!done&&finishReason!=='stop')throw new Error('Поток школьного API оборвался.');
    if(finishReason&&finishReason!=='stop')throw new Error('Ответ модели не закончен.');
    return raw;
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
