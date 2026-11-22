import assert from 'node:assert/strict';
import { aiBasicSearch } from '../worker/assistant-llm.mjs';

const context = { currentDate: '2026-12-31' };
assert.deepEqual(aiBasicSearch('Забронь на 19 сегодня на футбол', context), {
  intent: 'search', sport: 'Футбол', date: '2026-12-31', startMinute: 1140, duration: undefined, reply: 'Подберу свободные варианты.',
});
assert.equal(aiBasicSearch('Найди теннис завтра на 2 часа', context).date, '2027-01-01');
assert.equal(aiBasicSearch('Найди теннис завтра на 2 часа', context).duration, 120);
assert.equal(aiBasicSearch('Найди теннис завтра на 2 часа', context).startMinute, undefined);
assert.equal(aiBasicSearch('Подбери турники послезавтра в 17:30 на полчаса', context).date, '2027-01-02');
assert.equal(aiBasicSearch('Подбери турники послезавтра в 17:30 на полчаса', context).startMinute, 1050);
assert.equal(aiBasicSearch('Подбери турники послезавтра в 17:30 на полчаса', context).duration, 30);
assert.equal(aiBasicSearch('Забронируй волейбол сегодня на час', context).intent, 'search', 'No auto-booking in basic mode');
assert.equal(aiBasicSearch('Отмени бронь', context).intent, 'cancel');
for (const request of [
  'Не забронируй футбол сегодня в 19:00', 'не надо подбирать теннис сегодня',
  'Как забронировать теннис сегодня', 'Перенеси теннис на сегодня в 19',
  'Забронируй теннис', 'Забронируй футбол сегодня в 24:00', 'Забронируй футбол сегодня в 19:99',
  'Найди теннис сегодня на 4 часа', 'Найди теннис сегодня до 20:00',
  'Найди теннис сегодня в 19 или 20', 'Найди теннис в пятницу', 'Найди корт 2 сегодня',
  'Найди теннис сегодня для 10 человек', 'Найди закрытый теннис сегодня', 'Отмени все брони',
]) assert.equal(aiBasicSearch(request, context), null, request);
console.log('Basic fallback passed: explicit dates/sports, time/duration bounds, rollover, confirmation-only intent and rejection of unsupported/negated requests');
