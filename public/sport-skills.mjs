export const SKILL_RANKS={beginner:1,intermediate:2,advanced:3};
export const SKILL_TITLES={beginner:'Начальный',intermediate:'Средний',advanced:'Продвинутый'};
export const SPORT_SKILL_HINTS={
  'Футбол':['Осваиваю ведение мяча, передачи и правила.','Уверенно принимаю мяч, пасую и играю в команде.','Регулярно играю матчи, понимаю тактику и держу темп.'],
  'Теннис':['Осваиваю подачу и основные удары.','Уверенно поддерживаю розыгрыш и считаю счёт.','Регулярно играю матчи, использую разные удары и меняю темп.'],
  'Баскетбол':['Осваиваю ведение, передачи и бросок.','Уверенно владею мячом и понимаю командную игру.','Регулярно играю матчи и использую командные комбинации.'],
  'Волейбол':['Осваиваю подачу, приём и передачу.','Поддерживаю розыгрыш и понимаю расстановку.','Уверенно действую в нападении и защите, регулярно играю матчи.'],
  'Турники':['Осваиваю базовые упражнения и технику.','Регулярно тренируюсь и уверенно выполняю базовые упражнения.','Выполняю сложные элементы или тренируюсь с дополнительным весом.'],
};
export function skillChevrons(rank){
  if(![1,2,3].includes(rank))return '<span class="skill-unset" aria-hidden="true">—</span>';
  const paths=Array.from({length:rank},(_,i)=>{const y=23-(rank-1-i)*10;return `<path d="M5 ${y+6}L12 ${y}L19 ${y+6}"/>`;}).join('');
  return `<svg class="skill-chevrons" width="24" height="36" viewBox="0 0 24 36" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}
