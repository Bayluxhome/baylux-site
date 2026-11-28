// Старшинство источника объявления (правило Дмитрия 26.11) и отказ от парсинга (T-20261129-01, решение 29.11).
// Модуль без импортов: им пользуются data/source.js (сайт), lib/tgChannel.js (канал) и cron.
//   4 наши (в управлении Baylux или поданы с почты bayluxhome@), 3 собственник сам,
//   2 агент вручную или пачка партнёра, 1 парсинг и пачки, загруженные аккаунтом Baylux.
export function rowTier(r) {
  const bxMail = /^bayluxhome@/i.test(String(r?.owner_email || ""));
  if (r?.managed_by_baylux) return 4;
  if (!r?.batch_id && !r?.source_url) return bxMail ? 4 : (r?.seller_type === "agent" ? 2 : 3);
  return r?.owner_email && !bxMail ? 2 : 1;
}
// Парсинг = объявление, пришедшее загрузчиком из чужих групп (есть ссылка на исходный пост). Объекты в управлении Baylux не парсинг.
export const isParsedRow = (r) => !!String(r?.source_url || "").trim() && !r?.managed_by_baylux;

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
