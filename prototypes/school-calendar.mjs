import { CLOSE_MINUTE, OPEN_MINUTE, VENUES, isDateKey, moveDate, today } from '../public/domain.mjs';

// This prototype has no server mutation or activation switch.
// School staff authorization and real notifications must be added before enabling it.
export const SCHOOL_RESERVATIONS_ENABLED = false;
export const SCHOOL_BETA_REASONS = [
  { id: 'lesson', name: 'Урок' },
  { id: 'training', name: 'Тренировка' },
  { id: 'maintenance', name: 'Ремонт' },
  { id: 'event', name: 'Мероприятие' },
];
const storageKey = 'letovo-school-calendar-drafts-v1';
let draftsInMemory = [];

function validateDraft(draft) {
  if (!VENUES.some((venue) => venue.id === draft.venueId)) throw new Error('Выбери площадку.');
  if (!isDateKey(draft.date) || draft.date < today() || draft.date > moveDate(today(), 14)) throw new Error('Выбери дату в ближайшие две недели.');
  if (!Number.isInteger(draft.startMinute) || !Number.isInteger(draft.endMinute)
    || draft.startMinute < OPEN_MINUTE || draft.endMinute > CLOSE_MINUTE || draft.startMinute >= draft.endMinute) {
    throw new Error('Укажи промежуток с 09:00 до 21:00.');
  }
  if (!SCHOOL_BETA_REASONS.some((reason) => reason.id === draft.reason)) throw new Error('Выбери причину.');
  return {
    venueId: draft.venueId, date: draft.date, startMinute: draft.startMinute, endMinute: draft.endMinute,
    reason: draft.reason, title: String(draft.title ?? '').trim().slice(0, 80),
  };
}

export function readSchoolDrafts() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(saved)) draftsInMemory = saved.slice(0, 20).flatMap((draft) => {
      try { return [{ ...validateDraft(draft), id: String(draft.id).slice(0, 64) }]; } catch { return []; }
    });
  } catch { /* The prototype remains usable when browser storage is unavailable. */ }
  return [...draftsInMemory].sort((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute);
}

function persistDrafts(drafts) {
  draftsInMemory = drafts;
  try { localStorage.setItem(storageKey, JSON.stringify(drafts)); } catch { /* Keep in memory. */ }
}

export function saveSchoolDraft(draft) {
  const drafts = readSchoolDrafts();
  if (drafts.length >= 20) throw new Error('В бете можно хранить до 20 черновиков.');
  persistDrafts([...drafts, { ...validateDraft(draft), id: crypto.randomUUID() }]);
}

export function removeSchoolDraft(id) {
  persistDrafts(readSchoolDrafts().filter((draft) => draft.id !== id));
}
