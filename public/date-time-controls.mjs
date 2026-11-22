import {OPEN_MINUTE,CLOSE_MINUTE,isDateKey,moveDate,today} from './domain.mjs';
export const timeMinutes=value=>/^\d{2}:\d{2}$/.test(value??'')?Number(value.slice(0,2))*60+Number(value.slice(3)):NaN;
export const timeValue=minutes=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
export function shiftTime(value,delta,min=OPEN_MINUTE,max=CLOSE_MINUTE){const parsed=timeMinutes(value);return timeValue(Math.max(min,Math.min(max,Number.isFinite(parsed)?parsed+delta:min)));}
const dayFormat=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',weekday:'short',timeZone:'UTC'});
const dayText=day=>dayFormat.format(new Date(`${day}T12:00:00Z`));
export function durationText(minutes){
  if(!Number.isInteger(minutes)||minutes<0)return 'Выбери длительность';
  const hours=Math.floor(minutes/60),rest=minutes%60;
  return [hours?`${hours} ч`:'',rest||!hours?`${rest} мин`:''].filter(Boolean).join(' ');
}
export function durationPickerMarkup(startMinute,endMinute){
  const duration=Math.max(0,Math.min(180,endMinute-startMinute));
  return `<section class="duration-picker" aria-label="Длительность занятия">
    <div class="duration-picker-heading"><strong>Длительность</strong><output data-duration-value>${durationText(duration)}</output></div>
    <input type="range" name="durationSlider" min="0" max="180" step="1" value="${duration}" aria-label="Длительность, от 0 до 3 часов">
    <div class="duration-scale" aria-hidden="true"><span>0</span><span>1 ч</span><span>2 ч</span><span>3 ч</span></div>
    <label class="duration-exact">Точно, минут<input name="duration" type="number" inputmode="numeric" min="0" max="180" step="1" value="${duration}" aria-label="Длительность в минутах"></label>
  </section>`;
}
export function mountDateTimeControls(root) {
  const form=root.matches?.('form')?root:root.querySelector('form');
  if(!form || form.dataset.dateTimeReady) return null;
  form.dataset.dateTimeReady='true';
  const dates=[...form.querySelectorAll('input[type="date"]')],times=[...form.querySelectorAll('input[type="time"]')];
  const changed=input=>{input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));};
  const button=(text,label,action)=>{const b=document.createElement('button');b.type='button';b.className='dt-button';b.textContent=text;b.setAttribute('aria-label',label);b.addEventListener('click',event=>{event.preventDefault();action();});return b;};
  for(const input of dates){
    if(!input.hasAttribute('aria-label'))input.setAttribute('aria-label',input.closest('label')?.childNodes[0]?.textContent?.trim()||'Дата');
    const wrap=document.createElement('div');wrap.className='dt-date';input.before(wrap);wrap.append(input);
    input.lang='ru';const quick=document.createElement('div');quick.className='dt-days';quick.setAttribute('role','group');quick.setAttribute('aria-label','Быстрый выбор дня');
    for(const [offset,title] of [[0,'Сегодня'],[1,'Завтра'],[7,'Через неделю']]){
      const b=button(title,title,()=>{input.value=moveDate(today(),offset);changed(input);});b.dataset.dateOffset=String(offset);quick.append(b);
    }
    wrap.append(quick);
    const output=document.createElement('small');output.className='dt-date-description';wrap.append(output);
    input.addEventListener('input',refresh);
  }
  for(const input of times){
    input.min ||= timeValue(OPEN_MINUTE);input.max ||= timeValue(CLOSE_MINUTE);input.step='60';input.lang='ru';
    const label=input.closest('label')?.childNodes[0]?.textContent?.trim()||'Время';
    if(!input.hasAttribute('aria-label'))input.setAttribute('aria-label',label);
    const wrap=document.createElement('div');wrap.className='dt-time';input.before(wrap);
    wrap.append(button('−',`${label}: на 15 минут раньше`,()=>{input.value=shiftTime(input.value,-15,timeMinutes(input.min),timeMinutes(input.max));changed(input);}),input,
      button('+',`${label}: на 15 минут позже`,()=>{input.value=shiftTime(input.value,15,timeMinutes(input.min),timeMinutes(input.max));changed(input);}));
  }
  const start=form.elements.namedItem('start'),end=form.elements.namedItem('end');
  const keepDuration=['booking-time-form','reschedule-time-form'].includes(form.id);
  let previousStart=timeMinutes(start?.value),previousEnd=timeMinutes(end?.value);
  let summary;
  if(start&&end){summary=document.createElement('output');summary.className='dt-interval';summary.setAttribute('aria-live','polite');(form.querySelector('.duration-picker')??end.closest('.time-fields'))?.after(summary);
    if(!summary.isConnected)(form.querySelector('button[type="submit"]')??form.lastElementChild)?.before(summary);}
  const durationField=form.elements.namedItem('duration')??form.elements.namedItem('minDuration');
  const durationMode=keepDuration&&!!durationField;
  const durationSlider=form.elements.namedItem('durationSlider');
  if(summary&&!form.querySelector('.duration-presets')){
    const presets=document.createElement('div');presets.className='dt-durations';presets.setAttribute('role','group');presets.setAttribute('aria-label',durationField?'Нужная длительность':'Длительность занятия');
    const limit=Number(durationField?.max||form.dataset.durationLimit||90);
    for(const minutes of [30,60,90,120,180].filter(value=>value<=limit)){
      const b=button(durationText(minutes),`Длительность ${minutes} минут`,()=>{if(durationField){durationField.value=String(minutes);changed(durationField);}else if(Number.isFinite(timeMinutes(start.value))){end.value=timeValue(Math.min(CLOSE_MINUTE,timeMinutes(start.value)+minutes));changed(end);}});b.dataset.durationPreset=String(minutes);presets.append(b);
    }
    summary.after(presets);
  }
  form.addEventListener('input',event=>{
    if(durationMode){
      if(event.target===durationSlider)durationField.value=durationSlider.value;
      if(event.target===end)durationField.value=String(timeMinutes(end.value)-timeMinutes(start.value));
      const length=durationField.value===''?NaN:Number(durationField.value),begin=timeMinutes(start.value);
      const next=Number.isInteger(length)&&length>=0&&length<=180&&Number.isFinite(begin)&&begin+length<1440?timeValue(begin+length):'';
      if(end.value!==next){end.value=next;end.dispatchEvent(new Event('change',{bubbles:true}));}
    }
    else if(keepDuration&&event.target===start){const length=previousEnd-previousStart,next=timeMinutes(start.value);if(length>0&&Number.isFinite(next)&&next<CLOSE_MINUTE){end.value=timeValue(Math.min(CLOSE_MINUTE,next+length));end.dispatchEvent(new Event('change',{bubbles:true}));}}
    refresh();
  });
  form.addEventListener('change',refresh);
  function refresh(){
    for(const input of dates){const wrap=input.closest('.dt-date');wrap.querySelector('.dt-date-description').textContent=isDateKey(input.value)?dayText(input.value):'Выбери день';
      for(const b of wrap.querySelectorAll('[data-date-offset]')){const day=moveDate(today(),Number(b.dataset.dateOffset));b.disabled=!!(input.min&&day<input.min||input.max&&day>input.max);b.setAttribute('aria-pressed',String(input.value===day));}}
    if(durationMode){
      const length=durationField.value===''?NaN:Number(durationField.value),begin=timeMinutes(start.value);
      end.value=Number.isInteger(length)&&length>=0&&length<=180&&Number.isFinite(begin)&&begin+length<1440?timeValue(begin+length):'';
      durationSlider.style.setProperty('--duration-fill',`${Math.max(0,Math.min(180,Number.isFinite(length)?length:0))/180*100}%`);
      durationSlider.value=Number.isFinite(length)?String(Math.max(0,Math.min(180,length))):'0';
      form.querySelector('[data-duration-value]').textContent=durationText(length);
      const invalid=!Number.isInteger(length)||length<=0||length>180||!Number.isFinite(begin)||begin<OPEN_MINUTE||begin+length>CLOSE_MINUTE;
      form.dataset.timeInvalid=String(invalid);
      form.querySelector('button[type="submit"]').disabled=invalid;
    }
    if(start&&end){previousStart=timeMinutes(start.value);previousEnd=timeMinutes(end.value);const length=previousEnd-previousStart;
      summary.textContent=Number.isFinite(length)&&length>0?(keepDuration?`${start.value} — ${end.value} · ${length} мин · МСК`:`Окно ${start.value} — ${end.value} · МСК`):'Конец должен быть позже начала';if(durationMode){const chosen=durationField.value===''?NaN:Number(durationField.value);if(!Number.isInteger(chosen)||chosen<0)summary.textContent='Укажи длительность в минутах';else if(chosen===0)summary.textContent='Выбери длительность больше нуля';else if(chosen>180)summary.textContent='Максимальная длительность — 3 часа';else if(!Number.isFinite(previousStart))summary.textContent='Выбери время начала';}
      if(durationMode&&previousEnd>CLOSE_MINUTE)summary.textContent=`Окончание ${end.value} — площадки работают до 21:00`;
      summary.classList.toggle('is-invalid',durationMode?form.dataset.timeInvalid==='true':!Number.isFinite(length)||length<=0);
      for(const b of summary.parentElement.querySelectorAll('[data-duration-preset]')) b.setAttribute('aria-pressed',String(Number(b.dataset.durationPreset)===(durationField?Number(durationField.value):length)));
      for(const b of form.querySelectorAll('[data-action="set-duration"]'))b.setAttribute('aria-pressed',String(Number(b.dataset.minutes)===length));}
    for(const input of times){const [minus,plus]=input.closest('.dt-time').querySelectorAll('button');minus.disabled=timeMinutes(input.value)<=timeMinutes(input.min);plus.disabled=timeMinutes(input.value)>=timeMinutes(input.max);}
  }
  refresh();return {refresh};
}
