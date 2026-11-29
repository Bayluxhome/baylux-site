// Состояние объекта (T-20261129-11): чёрный / белый / зелёный каркас или с ремонтом.
// В базе listings.condition = black_frame | white_frame | green_frame | renovated | null (sql/050).
// Единый список для формы подачи, бота, Tati, фильтра каталога и подписок. Модуль без импортов.
// Подписи на языке посетителя: ключи cond_<значение> в lib/dict.js.
export const CONDITIONS = ["black_frame", "white_frame", "green_frame", "renovated"];
export const COND_ICON = { black_frame: "⬛", white_frame: "⬜", green_frame: "🟩", renovated: "✨" };
// Что предложить, если нужного состояния нет (от ближнего к дальнему).
export const COND_NEAREST = {
  black_frame: ["white_frame", "green_frame", "renovated"],
  white_frame: ["green_frame", "black_frame", "renovated"],
  green_frame: ["white_frame", "renovated", "black_frame"],
  renovated: ["green_frame", "white_frame", "black_frame"],
};
// Названия для Tati и рассылки (в интерфейсе сайта используются ключи словаря).
export const COND_NAME = {
  ru: { black_frame: "чёрный каркас", white_frame: "белый каркас", green_frame: "зелёный каркас", renovated: "с ремонтом" },
  en: { black_frame: "black frame", white_frame: "white frame", green_frame: "green frame", renovated: "renovated" },
  ka: { black_frame: "შავი კარკასი", white_frame: "თეთრი კარკასი", green_frame: "მწვანე კარკასი", renovated: "რემონტით" },
};
export const condName = (lang, c) => (COND_NAME[lang] || COND_NAME.ru)[c] || "";

// Те же правила, что в sql/050 (заполнение по тексту). Текст приводится к нижнему регистру.
const RE = {
  black_frame: /ч[её]рн[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*ч[её]рн|black[\s-]*frame|შავი?\s+კარკას/,
  white_frame: /бел[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*бел|white[\s-]*frame|თეთრი?\s+კარკას/,
  green_frame: /зел[её]н[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*зел[её]н|green[\s-]*frame|მწვანე\s+კარკას/,
};
const REN_YES = /с\s+ремонтом|с\s+(?:[а-яё]+\s+){1,2}ремонтом|евро-?ремонт|ремонт\s*«?евро|дизайнерск[а-яё]*\s+ремонт|отремонтирован|renovated|refurbished|with\s+renovation|რემონტი|გარემონტებულ/;
const REN_NO = /без\s+ремонта|требу[а-яё]*\s+ремонт|под\s+ремонт|not\s+renovated|unrenovated|without\s+renovation|needs?\s+renovation|no\s+renovation|რემონტის\s+გარეშე/;

// Состояние по тексту объявления (название, описание, удобства). Два разных каркаса в тексте → null (неясно).
export function detectCondition(text) {
  const t = String(text || "").toLowerCase();
  if (!t.trim()) return null;
  const frames = Object.keys(RE).filter((k) => RE[k].test(t));
  if (frames.length === 1) return frames[0];
  if (frames.length > 1) return null;
  return REN_YES.test(t) && !REN_NO.test(t) ? "renovated" : null;
}
// Значение из формы, от модели или слова человека → значение базы; непонятное → null.
const SYN = { black: "black_frame", white: "white_frame", green: "green_frame", renovation: "renovated", repaired: "renovated", "ремонт": "renovated", "евроремонт": "renovated", turnkey: "renovated" };
export function normCondition(x) {
  const s = String(x == null ? "" : x).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!s) return null;
  if (CONDITIONS.includes(s)) return s;
  if (SYN[s]) return SYN[s];
  return detectCondition(String(x));
}
// Состояние из сообщения клиента: «в чёрном каркасе», «без ремонта» (= каркас не назван → null), «с ремонтом».
export function conditionFromQuery(text) { return detectCondition(text); }
