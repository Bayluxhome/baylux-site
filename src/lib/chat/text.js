// Чат Hanna (T-20261118-02, тест 18.11 02:26): страховка от смеси алфавитов внутри слова («Ивane»).
// Слово, где есть и кириллица, и латиница, приводим к основному алфавиту всего ответа
// (латиница → кириллица по простой транслитерации, кириллица → латиница). Ссылки, e-mail,
// @ники и слова с цифрами не трогаем. Модуль без импортов.
const LAT_CYR = { a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "и", j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс", y: "ы", z: "з" };
const CYR_LAT = { "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh", "з": "z", "и": "i", "й": "i", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya" };

const keepCase = (src, out) => (src !== src.toLowerCase() && out ? out[0].toUpperCase() + out.slice(1) : out);

function fixWord(w, toCyr) {
  const cyr = (w.match(/[а-яё]/gi) || []).length;
  const lat = (w.match(/[a-z]/gi) || []).length;
  if (!cyr || !lat) return w;
  if (toCyr) return w.replace(/[a-z]/gi, (ch) => keepCase(ch, LAT_CYR[ch.toLowerCase()] || ch));
  return w.replace(/[а-яё]/gi, (ch) => keepCase(ch, CYR_LAT[ch.toLowerCase()] ?? ch));
}

const skip = (tok) => /^(https?:|www\.)|@|\d|[/=?&#]/.test(tok); // ссылки, ники, токены с цифрами

export function fixMixedScript(text) {
  const src = String(text || "");
  const plain = src.split(/\s+/).filter((t) => !skip(t)).join(" ");
  const toCyr = (plain.match(/[а-яё]/gi) || []).length >= (plain.match(/[a-z]/gi) || []).length;
  return src.replace(/\S+/g, (tok) => (skip(tok) ? tok : tok.replace(/[A-Za-zА-Яа-яЁё]+/g, (w) => fixWord(w, toCyr))));
}

// ── Правки по прогону 29.11 (T-20261128-08, «Мозг 29.11 01:00») ──

// Без длинных и средних тире в ответах. Тире между числами («$800–1200», «1–2 спальни») становится дефисом,
// а не запятой: раньше выходило «$800, 1200» и «1, 2 спальни».
export function noDash(s) {
  return String(s || "")
    .replace(/(\d)\s*[—–]\s*(?=[$₾€]?\s?\d)/g, "$1-")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,/g, ",");
}

// Ответ оборван по лимиту токенов: убираем последнюю незаконченную строку (обрыв посреди ссылки или фразы).
export function trimCut(text) {
  const src = String(text || "").replace(/\s+$/, "");
  const i = src.lastIndexOf("\n");
  if (i < 0) return src;
  const last = src.slice(i + 1);
  if (/[.!?…»")]$/.test(last) && !/https?:\/\/\S*$/.test(last)) return src;
  return src.slice(0, i).replace(/\s+$/, "");
}

const editDist = (a, b) => {
  if (Math.abs(a.length - b.length) > 6) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
};
const PROP_RE = /(https?:\/\/(?:www\.)?bayluxhome\.com\/(?:(?:ru|en|ka)\/)?property\/)([^\s)»"<>]+)/gi;
// Ссылки на объекты: модель иногда портит адрес (кириллица внутри: «…-kvартира-430»). Сверяем с адресами,
// которые вернул поиск (known: Set slug): испорченный адрес транслитерируем и подбираем ближайший известный.
export function fixLinks(text, known) {
  const set = known instanceof Set ? known : new Set(known || []);
  return String(text || "").replace(PROP_RE, (all, head, tail) => {
    const m = tail.match(/[.,;:!?]+$/);
    const punct = m ? m[0] : "";
    let slug = punct ? tail.slice(0, -punct.length) : tail;
    try { slug = decodeURIComponent(slug); } catch { /* оставляем как есть */ }
    if (set.has(slug)) return head + slug + punct;
    const fixed = slug.toLowerCase().replace(/[а-яё]/g, (ch) => CYR_LAT[ch] ?? "").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (set.has(fixed)) return head + fixed + punct;
    let best = "", bd = 4;
    for (const k of set) { const d = editDist(fixed, k); if (d < bd) { bd = d; best = k; } }
    return head + (best || fixed || slug) + punct;
  });
}

const CYR_KA = { "а": "ა", "б": "ბ", "в": "ვ", "г": "გ", "д": "დ", "е": "ე", "ё": "იო", "ж": "ჟ", "з": "ზ", "и": "ი", "й": "ი", "к": "კ", "л": "ლ", "м": "მ", "н": "ნ", "о": "ო", "п": "პ", "р": "რ", "с": "ს", "т": "ტ", "у": "უ", "ф": "ფ", "х": "ხ", "ц": "ც", "ч": "ჩ", "ш": "შ", "щ": "შჩ", "ъ": "", "ы": "ი", "ь": "", "э": "ე", "ю": "იუ", "я": "ია" };
const RU_KA_WORDS = { "ул": "ქ", "улица": "ქუჩა", "пр": "გამზ", "проспект": "გამზირი", "жк": "კომპლექსი", "дом": "სახლი", "переулок": "შესახვევი", "батуми": "ბათუმი", "тбилиси": "თბილისი", "кобулети": "ქობულეთი", "гонио": "გონიო", "чакви": "ჩაქვი", "махинджаури": "მახინჯაური", "квартира": "ბინა", "студия": "სტუდიო", "комн": "ოთახი", "м": "მ", "км": "კმ", "мес": "თვე" };
// Ответ на грузинском или английском не должен содержать русских слов (адреса и ЖК из базы бывают только
// по-русски): в грузинском ответе кириллицу переводим в грузинское письмо, в английском в латиницу.
// Ссылки, e-mail и ники не трогаем.
export function localizeScript(text, lang) {
  if (lang !== "ka" && lang !== "en") return String(text || "");
  return String(text || "").replace(/\S+/g, (tok) => {
    if (/^(https?:|www\.)|@/.test(tok) || !/[а-яё]/i.test(tok)) return tok;
    return tok.replace(/[А-Яа-яЁё]+/g, (w) => {
      const lw = w.toLowerCase();
      if (lang === "ka") return RU_KA_WORDS[lw] || lw.replace(/[а-яё]/g, (ch) => CYR_KA[ch] ?? "");
      return w.replace(/[а-яё]/gi, (ch) => keepCase(ch, CYR_LAT[ch.toLowerCase()] ?? ""));
    });
  });
}
