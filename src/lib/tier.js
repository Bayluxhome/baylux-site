// Старшинство источника объявления (правило Дмитрия 26.11) и отказ от парсинга (T-20261129-01, решение 29.11).
// Модуль без импортов: им пользуются data/source.js (сайт), lib/tgChannel.js (канал) и cron.
//   4 наши (в управлении Baylux или поданы с почты bayluxhome@), 3 собственник сам,
//   2 агент вручную или пачка партнёра, 1 парсинг и пачки, загруженные аккаунтом Baylux.
export function rowTier(r) {
  const bxMail = /^bayluxhome@/i.test(String(r?.owner_email || ""));
  if (r?.managed_by_baylux) return 4;
  // Парсинг, автор которого подтвердил «актуально, я собственник» (очередь «Парсинг: проверка», sql/051) = от собственника.
  if (r?.parser_check === "owner") return 3;
  if (!r?.batch_id && !r?.source_url) return bxMail ? 4 : (r?.seller_type === "agent" ? 2 : 3);
  return r?.owner_email && !bxMail ? 2 : 1;
}
// «Проверено Baylux» (T-20261129-08): когда актуальность объявления подтверждена последний раз, ISO-строка или "".
//   собственник ответил боту «актуально» (actual_answer = yes) → actual_answered_at;
//   собственник сам подал или поднял объявление (tier 3) и ручная выкладка Baylux (tier 4) → created_at / bumped_at;
//   агент вручную (tier 2) → только ответ «актуально»; парсинг отметку не получает никогда.
// Срок жизни отметки (14 дней) считает lib/verified.js.
export function verifiedAtRow(r, tier, parsed) {
  if (parsed || !(tier >= 2)) return "";
  const ts = [];
  const add = (v) => { const t = Date.parse(v || ""); if (Number.isFinite(t)) ts.push(t); };
  if (String(r?.actual_answer || "") === "yes") add(r.actual_answered_at);
  if (tier >= 3) { add(r?.created_at); add(r?.bumped_at); }
  return ts.length ? new Date(Math.max(...ts)).toISOString() : "";
}
// Парсинг = объявление, пришедшее загрузчиком из чужих групп (есть ссылка на исходный пост). Объекты в управлении Baylux не парсинг.
// Подтверждённые собственником (parser_check = owner) парсингом больше не считаются.
export const isParsedRow = (r) => !!String(r?.source_url || "").trim() && !r?.managed_by_baylux && r?.parser_check !== "owner";

// Сколько дней парсинг ещё виден в каталоге и на карте (считая от created_at).
// ВЫКЛЮЧЕНО по умолчанию (0 = показывать как раньше): массовое скрытие включается переменной PARSER_MAX_DAYS=30
// в Vercel после подтверждения Мозга (в T-20261129-01: «перед первым массовым снятием число в отчёт, снимать после подтверждения»).
export function parserMaxDays() {
  const n = parseInt(process.env.PARSER_MAX_DAYS || "0", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
// Приём новых объявлений от загрузчика парсера. По умолчанию выключен; вернуть: PARSER_UPLOADS=on.
export const parserUploadsOn = () => String(process.env.PARSER_UPLOADS || "off").toLowerCase() === "on";

// «Своё» объявление для Tati, подписок, «Свежих объектов» и счётчика главной: наши, собственники, агенты вручную.
export const isOwnUnit = (u) => (u?.tier || 1) >= 2 && !u?.parsed;
