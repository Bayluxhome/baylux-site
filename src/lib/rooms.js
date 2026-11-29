// Комнаты в формате N+1 для бота, рассылки, подписок и постов в канал (T-20261129-13, хвосты 05:15).
// На сайте rooms=N у квартиры означает N спален + гостиная: 1 → «1+1», 2 → «2+1»; студия = rooms 0.
// Модуль без импортов.
export function roomsPlus(n) {
  const r = parseInt(n, 10);
  return Number.isFinite(r) && r > 0 ? `${r}+1` : "";
}
const FLAT_RE = /^(?:Квартира|Апартаменты|Новостройка|Apartment|New building|ბინა|აპარტამენტი|ახალი აშენებული)(?:,|$)/;
export const isFlatType = (type) => FLAT_RE.test(String(type || "").trim());
// Заголовок карточки поиска (lib/chat/search.js toCard): «Квартира, 2 комн., 60 м²» → «Квартира, 2+1, 60 м²».
// Только квартиры: у домов и коммерции остаётся число комнат.
export function titlePlus(title) {
  const s = String(title || "");
  if (!FLAT_RE.test(s)) return s;
  return s.replace(/(, )(\d{1,2}) (?:комн\.|rooms?|ოთახი)(?=,|$)/, (_, a, n) => `${a}${n}+1`);
}
