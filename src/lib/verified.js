// «Проверено Baylux» (T-20261129-08 п. 1). Модуль без импортов: им пользуются и сервер, и клиентские карточки.
// verifiedAt ставит data/source.js (lib/tier.js verifiedAtRow): ответ собственника «актуально», его подача или поднятие
// объявления, ручная выкладка Baylux. Парсинг отметку не получает. Отметка живёт VERIFY_DAYS дней.
export const VERIFY_DAYS = 14;
/** Сколько дней назад подтверждена актуальность (0 = сегодня); null = отметки нет или она старше VERIFY_DAYS. */
export function verifiedDays(u, now = Date.now()) {
  const ts = Date.parse((u && u.verifiedAt) || "");
  if (!Number.isFinite(ts)) return null;
  const d = Math.floor((now - ts) / 864e5);
  if (d < 0) return 0;
  return d <= VERIFY_DAYS ? d : null;
}
