const aiChatUrl = "https://llm.letovo.site/api/chat/completions", aiSttUrl = "https://llm.letovo.site/api/v1/audio/transcriptions";
const aiModel = "deepseek-v4-flash", aiMaxBytes = 8 * 1024 * 1024;
const aiIntents = new Set(["search", "book", "cancel", "invite", "chat"]), aiAudiences = new Set(["all", "friends"]), aiVisibilities = new Set(["open", "closed"]);
const aiFail = (message) => { throw new Error(message); };
const aiClean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
function aiDate(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) aiFail("Некорректная дата в плане.");
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) aiFail("Некорректная дата в плане.");
  return value;
}
function aiInt(value, name, min, max) {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < min || value > max) aiFail(`Некорректное поле ${name} в плане.`);
  return value;
}
function aiEnum(value, name, allowed) {
  if (value == null) return null;
  if (typeof value !== "string" || !allowed.has(value)) aiFail(`Некорректное поле ${name} в плане.`);
  return value;
}
function aiString(value, name, max) {
  if (value == null) return null;
  if (typeof value !== "string" || value.length > max || /[\u0000-\u001f]/.test(value)) aiFail(`Некорректное поле ${name} в плане.`);
  return value.trim() || null;
}
function aiValidatePlan(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) aiFail("Модель вернула некорректный план.");
  const intent = aiEnum(value.intent, "intent", aiIntents), reply = aiString(value.reply, "reply", 1200);
  if (!intent) aiFail("В плане не указан intent.");
  if (!reply) aiFail("В плане нет ответа пользователю.");
  const plan = {
    intent, date: aiDate(value.date), sport: aiString(value.sport, "sport", 40), venueId: aiString(value.venueId, "venueId", 80),
    startMinute: aiInt(value.startMinute, "startMinute", 0, 1439), endMinute: aiInt(value.endMinute, "endMinute", 1, 1440),
    duration: aiInt(value.duration, "duration", 1, 120), maxParticipants: aiInt(value.maxParticipants, "maxParticipants", 1, 100),
    minParticipants: aiInt(value.minParticipants, "minParticipants", 1, 100), audience: aiEnum(value.audience, "audience", aiAudiences),
    visibility: aiEnum(value.visibility, "visibility", aiVisibilities), username: null, bookingId: aiString(value.bookingId, "bookingId", 100), reply,
  };
  if (value.username != null) {
    const username = aiString(value.username, "username", 33);
    if (!/^@?[A-Za-z0-9_]{5,32}$/.test(username ?? "")) aiFail("Некорректный username в плане.");
    plan.username = username.startsWith("@") ? username : `@${username}`;
  }
  if (plan.startMinute != null && plan.endMinute != null) {
    if (plan.endMinute <= plan.startMinute) aiFail("Конец игры должен быть позже начала.");
    if (intent === "book" && plan.endMinute - plan.startMinute > 120) aiFail("Игра не может длиться больше 120 минут.");
    if (plan.duration == null && intent === "book") plan.duration = plan.endMinute - plan.startMinute;
  } else if (plan.startMinute != null && plan.duration != null) plan.endMinute = plan.startMinute + plan.duration;
  if (plan.maxParticipants != null && plan.minParticipants != null && plan.minParticipants > plan.maxParticipants) aiFail("Минимум игроков больше максимума.");
  if (intent === "book" && (plan.date == null || plan.startMinute == null || plan.duration == null)) aiFail("Для брони нужны точные дата, время и длительность.");
  if (intent === "invite" && plan.username == null) aiFail("Для приглашения нужен username.");
  return plan;
}
export async function aiPlan(text, context, history, env) {
  if (typeof text !== "string" || !text.trim()) aiFail("Напиши запрос текстом.");
  if (!env?.LETOVO_API_KEY) aiFail("Сервис ассистента не настроен.");
  const currentDate = aiDate(context?.currentDate);
  if (!currentDate) aiFail("Не удалось определить текущую дату.");
  const safeContext = JSON.stringify({ currentDate, mine: Array.isArray(context?.mine) ? context.mine.slice(0, 30) : [], venues: Array.isArray(context?.venues) ? context.venues.slice(0, 30) : [] }).slice(0, 12000);
  const safeHistory = (Array.isArray(history) ? history : []).slice(-10).map((item) => ({ role: item?.role === "assistant" ? "assistant" : "user", content: aiClean(item?.content, 800) }));
  const system = [
    "Ты планировщик спортивных броней школы Летово. Отвечай по-русски, кратко и ясно.",
    `Текущая дата (МСК): ${currentDate}, время: ${context?.currentTime ?? "не указано"}. Часы работы площадок 09:00–21:00.`,
    "Верни только JSON-объект с полями: intent (search|book|cancel|invite|chat), date (YYYY-MM-DD|null), sport, venueId, startMinute, endMinute, duration, maxParticipants, minParticipants, audience (all|friends|null), visibility (open|closed|null), username, bookingId, reply.",
    "Используй только факты из context: свои брони mine и публичные venues. Не придумывай площадки, расписание школы, занятия, чужие личности или брони.",
    "intent=book только если пользователь явно просит забронировать и назвал точные дату, время начала и длительность. Если чего-то не хватает или запрос можно понять как поиск, используй intent=search и предложи варианты, не считай бронь созданной.",
    "intent=invite только при явном @username в сообщении и известной bookingId из своих броней. Ничего не выдумывай.",
    "intent=cancel — пользователь явно просит отменить свою бронь (отмени, сними бронь, хочу отменить), в том числе после распознавания голоса. Это отдельное действие, не поиск и не новая бронь. Не выбирай произвольно одну из нескольких броней: заполняй только названные пользователем дату, время, спорт и площадку, остальные поля null. bookingId указывай только из mine и только если пользователь однозначно выбрал эту бронь. Не утверждай, что отмена уже выполнена. Вопрос «как отменить», просьба «не отменяй» и «пока не отменяй» — intent=chat с пояснением, без отмены.",
    "sport — точное название из venues (Футбол, Теннис, Баскетбол, Волейбол, Турники). Для поиска endMinute может обозначать конец окна; duration — отдельная длительность игры. Не преобразуй окно в длительность. Если пользователь не указал максимум участников, оставь null: сервер использует его настройки. Школьные уроки и секции пока неизвестны.",
    "reply — краткий следующий шаг для пользователя. Если бронь не создана, не утверждай, что она создана.",
  ].join("\n");
  const response = await fetch(aiChatUrl, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(60000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.LETOVO_API_KEY}` },
    body: JSON.stringify({ model: aiModel, messages: [{ role: "system", content: system }, { role: "system", content: `Context: ${safeContext}` }, ...safeHistory, { role: "user", content: aiClean(text, 4000) }], stream: false, max_tokens: 4096, reasoning_effort: "low", response_format: { type: "json_object" } }),
  }).catch(() => aiFail("Ассистент временно недоступен."));
  if (!response.ok) aiFail(`Школьный API ответил HTTP ${response.status}.`);
  const data = await response.json().catch(() => null), raw = data?.choices?.[0]?.message?.content;
  if (typeof raw !== "string" || !raw.trim()) aiFail("Модель не вернула план.");
  let parsed;
  try { parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { aiFail("Модель вернула некорректный JSON."); }
  return aiValidatePlan(parsed);
}
export async function aiTranscribe(voice, env, telegram) {
  if (!env?.LETOVO_API_KEY) aiFail("Сервис распознавания не настроен.");
  if (typeof telegram !== "function") aiFail("Telegram недоступен.");
  const duration = Number(voice?.duration), size = Number(voice?.file_size);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 120) aiFail("Голосовое сообщение должно длиться не больше 120 секунд.");
  if (!Number.isFinite(size) || size <= 0 || size > aiMaxBytes) aiFail("Голосовое сообщение должно быть не больше 8 МБ.");
  if (typeof voice?.file_id !== "string" || !voice.file_id) aiFail("Не удалось получить голосовое сообщение.");
  const info = await telegram("getFile", { file_id: voice.file_id }), filePath = info?.result?.file_path;
  if (!info?.ok || typeof filePath !== "string" || !filePath || filePath.length > 500 || filePath.startsWith("/") || filePath.includes("..") || !/^[A-Za-z0-9_./-]+$/.test(filePath)) aiFail("Не удалось получить голосовое сообщение.");
  const fileResponse = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${filePath}`, { redirect: "manual", signal: AbortSignal.timeout(60000) }).catch(() => aiFail("Не удалось скачать голосовое сообщение."));
  if (!fileResponse.ok) aiFail("Не удалось скачать голосовое сообщение.");
  const declared = Number(fileResponse.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > aiMaxBytes) aiFail("Голосовое сообщение больше 8 МБ.");
  const bytes = await fileResponse.arrayBuffer().catch(() => aiFail("Не удалось скачать голосовое сообщение."));
  if (bytes.byteLength > aiMaxBytes) aiFail("Голосовое сообщение больше 8 МБ.");
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "audio/ogg" }), "voice.ogg");
  const response = await fetch(aiSttUrl, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(60000), body: form, headers: { Authorization: `Bearer ${env.LETOVO_API_KEY}` } }).catch(() => aiFail("Распознавание речи временно недоступно."));
  if (!response.ok) aiFail("Распознавание речи временно недоступно.");
  const data = await response.json().catch(() => null), result = aiClean(data?.text, 4000);
  if (!result) aiFail("Не удалось распознать речь. Напиши запрос текстом.");
  return result;
}
