import assert from 'node:assert/strict';
import { achievementStats, sportsProgress, timeAt } from '../public/domain.mjs';

const NOW = Date.parse('2026-06-30T12:00:00+03:00');

function game(id, date, venueId, startMinute, endMinute, extra = {}) {
  return { id: String(id), date, venueId, startMinute, endMinute, ...extra };
}

function check(name, fn) {
  fn();
  console.log(`ok - ${name}`);
}

check('дубли id учитываются один раз', () => {
  const games = [
    game(1, '2026-06-01', 'stadium', 540, 570),
    game(1, '2026-06-01', 'stadium', 540, 600),
  ];
  assert.deepEqual(achievementStats(games, NOW), {
    games: 1,
    minutes: 30,
    hosted: 0,
    friendGames: 0,
    venues: 1,
    sports: 1,
    bestStreak: 1,
  });
});

check('невалидный дубль не блокирует последующую валидную запись', () => {
  const games = [
    game('x', '2026-06-01', 'stadium', 540, 1300),
    game('x', '2026-06-01', 'stadium', 540, 570),
  ];
  assert.equal(achievementStats(games, NOW).games, 1);
  assert.equal(achievementStats(games, NOW).minutes, 30);
});

check('разные корты одного спорта: площадки считаются, спорт один', () => {
  const games = [
    game(1, '2026-06-01', 'tennis-1', 540, 600),
    game(2, '2026-06-02', 'tennis-2', 540, 600),
  ];
  const stats = achievementStats(games, NOW);
  assert.equal(stats.venues, 2);
  assert.equal(stats.sports, 1);
});

check('несколько игр в день и неделю не увеличивают серию', () => {
  const games = [
    game(1, '2026-06-01', 'stadium', 540, 570),
    game(2, '2026-06-01', 'multi', 600, 630),
    game(3, '2026-06-03', 'volleyball', 660, 720),
  ];
  const stats = achievementStats(games, NOW);
  assert.equal(stats.games, 3);
  assert.equal(stats.minutes, 120);
  assert.equal(stats.bestStreak, 1);
});

check('исторический максимум сохраняется при текущем разрыве', () => {
  const games = [
    game(1, '2026-01-05', 'stadium', 540, 600),
    game(2, '2026-01-12', 'stadium', 540, 600),
    game(3, '2026-01-19', 'stadium', 540, 600),
    game(4, '2026-05-04', 'stadium', 540, 600),
  ];
  assert.equal(achievementStats(games, NOW).bestStreak, 3);
});

check('граница воскресенье-понедельник: соседние недели', () => {
  const games = [
    game(1, '2026-05-31', 'stadium', 540, 600), // воскресенье, неделя 25 мая
    game(2, '2026-06-01', 'stadium', 540, 600), // понедельник, следующая неделя
  ];
  assert.equal(achievementStats(games, NOW).bestStreak, 2);

  const sameWeek = [
    game(1, '2026-05-25', 'stadium', 540, 600), // понедельник
    game(2, '2026-05-31', 'stadium', 540, 600), // воскресенье той же недели
  ];
  assert.equal(achievementStats(sameWeek, NOW).bestStreak, 1);
});

check('серия продолжается через границу года', () => {
  const games = [
    game(1, '2025-12-29', 'stadium', 540, 600),
    game(2, '2026-01-05', 'stadium', 540, 600),
  ];
  assert.equal(achievementStats(games, NOW).bestStreak, 2);
});

check('будущие и незавершённые игры не учитываются', () => {
  const games = [
    game(1, '2026-07-01', 'stadium', 540, 600),
    game(2, '2026-06-30', 'stadium', 18 * 60, 19 * 60),
    game(3, '2026-06-30', 'stadium', 9 * 60, 10 * 60),
  ];
  const stats = achievementStats(games, NOW);
  assert.equal(stats.games, 1);
  assert.equal(stats.minutes, 60);
});

check('невалидные интервалы, даты и площадки не учитываются', () => {
  const games = [
    game(1, '2026-02-30', 'stadium', 540, 600),
    game(2, '2026-06-01', 'unknown', 540, 600),
    game(3, '2026-06-01', 'stadium', 480, 600),
    game(4, '2026-06-01', 'stadium', 540, 22 * 60),
    game(5, '2026-06-01', 'stadium', 600, 540),
    game(6, '2026-06-01', 'stadium', 540.5, 600),
    game(7, '2026-06-01', 'stadium', 540, 600),
  ];
  assert.deepEqual(achievementStats(games, NOW), {
    games: 1,
    minutes: 60,
    hosted: 0,
    friendGames: 0,
    venues: 1,
    sports: 1,
    bestStreak: 1,
  });
});

check('isHost и withFriend считаются только при строгих true или 1', () => {
  const games = [
    game(1, '2026-06-01', 'stadium', 540, 600, { isHost: true, withFriend: 1 }),
    game(2, '2026-06-02', 'stadium', 540, 600, { isHost: 1, withFriend: true }),
    game(3, '2026-06-03', 'stadium', 540, 600, { isHost: 'true', withFriend: '1' }),
    game(4, '2026-06-04', 'stadium', 540, 600, { isHost: 2, withFriend: {} }),
  ];
  const stats = achievementStats(games, NOW);
  assert.equal(stats.hosted, 2);
  assert.equal(stats.friendGames, 2);
});

check('граница времени завершения включительно', () => {
  const games = [game(1, '2026-06-01', 'stadium', 540, 600)];
  assert.equal(achievementStats(games, timeAt('2026-06-01', 600) - 1).games, 0);
  assert.equal(achievementStats(games, timeAt('2026-06-01', 600)).games, 1);
});

console.log('Domain checks passed.');

check('уровни по видам спорта и общий прогресс', () => {
 const games=[game('f','2026-06-01','stadium',540,659),game('t','2026-06-02','tennis-1',540,600)];
 let progress=sportsProgress(games,NOW);
 assert.equal(progress.totalMinutes,179);assert.equal(progress.level,1);assert.equal(progress.toNextLevel,1);
 assert.equal(progress.sports.find(s=>s.name==='Футбол').level,2);
 assert.equal(progress.sports.find(s=>s.name==='Теннис').level,2);
 assert.equal(progress.sports.find(s=>s.name==='Баскетбол').level,1);
 progress=sportsProgress([...games,game('v','2026-06-03','volleyball',540,541)],NOW);
 assert.equal(progress.level,2);assert.equal(progress.levelProgress,0);assert.equal(progress.totalGames,3);
});
