// Motion stays decorative: no delayed actions, focus changes or blocked input.
const running=new WeakMap();
export const reducedMotion=()=>Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
export function playMotion(element,key,frames,options={}){
  if(!element?.animate||reducedMotion())return null;
  let group=running.get(element);if(!group){group=new Map();running.set(element,group);}
  group.get(key)?.cancel();
  try{
    const animation=element.animate(frames,{duration:200,easing:'cubic-bezier(.22,.75,.25,1)',...options});
    group.set(key,animation);
    animation.finished?.catch(()=>{}).then(()=>{if(group.get(key)===animation)group.delete(key);});
    return animation;
  }catch{return null;}
}
export function animateDialog(dialog,content,{sheet=false,alreadyOpen=false}={}){
  if(alreadyOpen)return playMotion(content,'content',[{opacity:.55,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:150});
  return playMotion(dialog,'entrance',sheet
    ?[{opacity:.8,transform:'translateY(100%)'},{opacity:1,transform:'translateY(0)'}]
    :[{opacity:0,transform:'translateY(16px) scale(.97)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:sheet?280:220});
}
export function ringBell(element){return playMotion(element,'ring',[
  {transform:'rotate(0)'},{transform:'rotate(-16deg)'},{transform:'rotate(13deg)'},{transform:'rotate(-9deg)'},{transform:'rotate(6deg)'},{transform:'rotate(-3deg)'},{transform:'rotate(0)'}
],{duration:620,easing:'ease-in-out'});}
export function createStreakTracker({storage,onIncrease}={}){
  const memory=new Map();
  return {update(userId,count){
    if(userId==null||!Number.isSafeInteger(count)||count<0)return;
    const key=`letovo-fit-streak-last:${userId}`;
    let previous=memory.get(key);
    try{const raw=storage?.getItem(key);if(raw!=null&&/^\d+$/.test(raw)&&Number.isSafeInteger(Number(raw)))previous=Number(raw);}catch{}
    memory.set(key,count);try{storage?.setItem(key,String(count));}catch{}
    // First observation is a baseline; celebrate only a real increase.
    if(previous!==undefined&&count>previous)onIncrease?.(count,previous);
  }};
}
export function animateStreak(badge,countNode){
  if(reducedMotion())return;
  playMotion(badge,'streak',[{transform:'scale(1)',boxShadow:'0 0 0 0 #ffbd5900'},
    {transform:'scale(1.14)',boxShadow:'0 0 25px 7px #ffbd5966',offset:.35},
    {transform:'scale(.98)',boxShadow:'0 0 8px 1px #ffbd5922',offset:.72},
    {transform:'scale(1)',boxShadow:'0 0 0 0 #ffbd5900'}],{duration:850});
  playMotion(badge.querySelector('.icon'),'flame',[{transform:'scale(1) rotate(0)'},{transform:'scale(1.4) rotate(-10deg)'},{transform:'scale(1.12) rotate(8deg)'},{transform:'scale(1) rotate(0)'}],{duration:850});
  playMotion(countNode,'number',[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:420});
  const sparks=document.createElement('span');sparks.className='streak-sparks';sparks.setAttribute('aria-hidden','true');
  for(let i=0;i<8;i++){const spark=document.createElement('i'),angle=i/8*Math.PI*2;spark.style.setProperty('--spark-x',`${Math.cos(angle)*42}px`);spark.style.setProperty('--spark-y',`${Math.sin(angle)*35}px`);spark.style.setProperty('--spark-delay',`${i*18}ms`);sparks.append(spark);}
  badge.append(sparks);setTimeout(()=>sparks.remove(),1200);
}
const celebrationTimers=new WeakMap();
export function showStreakGrowth({badge,countNode,banner,valueNode,text}){
  valueNode.textContent=text;banner.hidden=false;
  animateStreak(badge,countNode);
  playMotion(banner,'celebration',[{opacity:0,transform:'translate(-50%,-12px) scale(.96)'},{opacity:1,transform:'translate(-50%,0) scale(1)'}],{duration:320});
  clearTimeout(celebrationTimers.get(banner));
  celebrationTimers.set(banner,setTimeout(()=>{banner.hidden=true;celebrationTimers.delete(banner);},3600));
}
export function mountMicroInteractions(root){
  root.addEventListener('click',event=>{const button=event.target.closest?.('button');if(!button||button.disabled)return;
    if(button.id==='notifications-button')ringBell(button.querySelector('.icon'));
  });
  root.addEventListener('toggle',event=>{if(!event.target.open)return;const body=event.target.querySelector?.('.game-search__body');
    if(body)playMotion(body,'expand',[{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'translateY(0)'}],{duration:190});
  },true);
}
