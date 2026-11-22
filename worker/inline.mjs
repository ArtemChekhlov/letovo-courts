import { VENUES } from '../public/domain.mjs';
import { callTelegramBotApi } from './api.mjs';

const appUrl = 'https://t.me/LetovoFitBot?startapp';

function normalize(value) {
  return String(value ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е').trim();
}

export function inlineVenues(query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return VENUES;
  return VENUES.filter((venue) => {
    const searchable = normalize(`${venue.name} ${venue.shortName} ${venue.sport}`);
    return words.every((word) => searchable.includes(word));
  });
}

function article(id, title, description, text) {
  return {
    type: 'article',
    id,
    title,
    description,
    input_message_content: { message_text: text, disable_web_page_preview: true },
    reply_markup: { inline_keyboard: [[{ text: 'Открыть Letovo.Fit', url: appUrl }]] },
  };
}

export function inlineResults(query) {
  const main = article(
    'main',
    'Letovo.Fit — бронирование площадок',
    'Карта кампуса, расписание и игры в Летово',
    'Letovo.Fit — площадки и бронирование в Летово. Открой приложение и выбери удобное время.',
  );
  // The Mini App currently understands game_<id> and free_<id> start parameters,
  // but not a venue parameter, so venue articles link to the main screen only.
  const venues = inlineVenues(query).map((venue) => article(
    `venue:${venue.id}`,
    `${venue.name} · ${venue.sport}`,
    venue.detail,
    `Приглашаю в Letovo.Fit: ${venue.name} (${venue.sport}). Забронируй время в приложении.`,
  ));
  return [main, ...venues];
}

export async function handleInlineQuery(inlineQuery, env, telegram = callTelegramBotApi) {
  if (typeof inlineQuery?.id !== 'string' || !inlineQuery.id) return false;
  const result = await telegram(env, 'answerInlineQuery', {
    inline_query_id: inlineQuery.id,
    results: inlineResults(inlineQuery.query),
    cache_time: 0,
    is_personal: true,
    button: { text: 'Продолжить в личном чате', start_parameter: 'inline' },
  });
  if (result?.ok !== true) {
    console.warn('Inline answer rejected', result?.error_code ?? 'unknown');
    return false;
  }
  // Counts only: query text, sender and chat identifiers stay out of logs.
  console.info('Inline answer sent', { results: inlineResults(inlineQuery.query).length });
  return true;
}
