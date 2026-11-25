const aiContextEncoder=new TextEncoder();
export function aiContextBytes(value) {return aiContextEncoder.encode(String(value)).byteLength;}
function aiContextPrefix(value,limit) {
  return String(value??'').slice(0,limit).replace(/[\ud800-\udbff]$/,'');
}
// JSON byte length is deliberately conservative for byte-fallback tokenizers;
// include role/framing overhead instead of assuming a fixed chars/token ratio.
export function aiMessageTokenUpperBound(message) {
  return aiContextBytes(JSON.stringify(message))+64;
}
function aiContextTurns(history) {
  const turns=[];
  for(const message of history) {
    if(message.role==='user')turns.push([message]);
    else if(message.role==='assistant'&&turns.length) {
      const turn=turns.at(-1);
      if(turn.length===1&&(!message.actorId||!turn[0].actorId||message.actorId===turn[0].actorId))turn.push(message);
    }
  }
  return turns;
}
function aiContextSuffix(turns,maxBytes,cost) {
  let used=0,start=turns.length;
  for(let index=turns.length-1;index>=0;index--) {
    const size=turns[index].reduce((total,message)=>total+cost(message),0);
    if(used+size>maxBytes)break;
    used+=size;start=index;
  }
  return turns.slice(start).flat();
}
export function trimAiHistory(history,maxBytes,contentLimit=4000) {
  const normalized=(Array.isArray(history)?history:[]).filter(item=>item&&typeof item.content==='string')
    .map(item=>({role:item.role==='assistant'?'assistant':'user',content:aiContextPrefix(item.content,contentLimit),
      ...(Number.isSafeInteger(item.createdAt)?{createdAt:item.createdAt}:{}),
      ...(item.actorId?{actorId:aiContextPrefix(item.actorId,32),authorName:aiContextPrefix(item.authorName,150)}:{})}));
  return aiContextSuffix(aiContextTurns(normalized),maxBytes,message=>aiMessageTokenUpperBound(message)+256);
}
export function packAiPrompt({system,context,text,history,inputTokenLimit,outputTokenLimit,reserveTokens=4096}) {
  const before=[{role:'system',content:system},{role:'system',content:`Context: ${context}`}];
  const current={role:'user',content:text};
  const limit=inputTokenLimit-outputTokenLimit-reserveTokens;
  const base=[...before,current].reduce((total,message)=>total+aiMessageTokenUpperBound(message),0);
  if(base>limit)throw new Error('Текущий запрос и данные превышают окно контекста школьного API.');
  const selected=aiContextSuffix(aiContextTurns(history),limit-base,aiMessageTokenUpperBound);
  return [...before,...selected,current];
}
