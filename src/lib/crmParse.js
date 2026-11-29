// Разбор объекта собственника из текста Штаба (T-20261129-16, Дмитрий 29.11 14:12).
// В Штабе данные квартиры часто лежат в имени контакта и заметках: «Тако (Важа-Пшавела 100)»,
// «Нанука - собственник Sunrise 45 м² (myhome)», «Алина (продажа, Шартава, 43,4 м², 31 эт.)».
// Чистые функции без сервера: работают и на сервере (импорт, /api/admin/crm/parse), и в браузере (список собственников).
// Правило: заполняем только ПУСТЫЕ поля объекта, ничего не перезаписываем; адрес меняем, только если в нём нет улицы с номером дома.

const NUM = "(\\d{1,4}(?:[.,]\\d{1,2})?)";
const AREA_RE = new RegExp(NUM + "\\s*(?:м²|м2|кв\\.?\\s?м)", "gi");
const AREA_SKIP = /(балкон|террас|участ|кухн|гостин|жилая|студия\s+25|санузл|\+\s*$)[^,;]{0,14}$/i;
const STREET_STOP = new Set(["Батуми", "Студия", "Студии", "Продажа", "Аренда", "Квартира", "Блок", "Корпус", "Дом", "Эт", "Этаж", "Пост", "Фото", "Цена", "Собственник", "Собственница", "Владелец", "Продавец", "Автор", "Тупик", "Переуступка", "Дуплекс", "Апартамент", "Объект", "Гонио", "Махинджаури", "Кобулети", "Чакви", "Ремонт", "Мин", "Пентхаус", "Комн", "Линия"]);
const CPX_START = /^(Orbi|Ande|Alliance|Calligraphy|Gumbati|Sunrise|Sunset|Optima|Litus|GWG|Rainbow|Ramada|Tekto|Accent|Parkline|Vox|Next|NEXT|Horizon|Avenue|Comfort|Casa|Guru|Kartli|Aqua|BI|Dar|Blue|White|Beach|Metro|Homeside|Homeland|Dream|Smart|Win|Prime|Elite|Gonio|One|Stay|DS|The)\b/;
const CPX_WORD = /\b(Towers?|Residences?|City|Palace|Plaza|Building|Status|Mall|House|Sails|Boulevard|View|Sky|Metropolis|Millennium|Luxe|Midtown|Development|Familia|Homeland|Homeside|Mgzavrebi|Rent)\b/;
const CPX_BAD = /^(FB|TG|WA|IG|Threads|Facebook|Instagram|Telegram|WhatsApp|ELT|SPA|Bosch|Gorenje|Delonghi|Win Win|LC Waikiki|McDonald|Carrefour|Grand Mall|Batumi Mall|Batumi Plaza|Wissol|Guru|Stay)$/i;

const clean = (s) => String(s || "").replace(/­/g, "").replace(/\s+/g, " ").trim();
const toNum = (s) => { const n = Number(String(s).replace(/[\s ]/g, "").replace(",", ".")); return Number.isFinite(n) ? n : null; };

// В адресе уже есть «улица номер»?
export function hasHouse(addr) {
  return /[A-Za-zА-Яа-яЁё.)]\s+\d{1,3}(?:\s?[A-Za-zА-Яа-яЁё](?![A-Za-zА-Яа-яЁё]))?(?:\s*\/\s*\d{1,3})?(?![\d.,]*\s*(?:м²|м2|м\b|мин|эт|\$|%|лари|GEL|₾|комн|сп\b|фото|шт|км))/.test(clean(addr));
}

function findArea(s) {
  AREA_RE.lastIndex = 0;
  let m;
  while ((m = AREA_RE.exec(s))) {
    if (AREA_SKIP.test(s.slice(Math.max(0, m.index - 16), m.index))) continue;
    const n = toNum(m[1]);
    if (n && n >= 12 && n <= 1500) return n;
  }
  return null;
}
function findFloor(s) {
  let m = s.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*эт/i) || s.match(/(?:м²|м2)\s*,\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/i);
  if (m && +m[1] <= +m[2]) return `${+m[1]}/${+m[2]}`;
  m = s.match(/(?:^|[\s,(])(\d{1,2})(?:-?й)?\s*(?:эт\b|эт\.|этаж)/i);
  return m ? String(+m[1]) : null;
}
function findRooms(s) {
  const m = s.match(/(?:^|[^\d])([1-6])\s*\+\s*1(?!\d)/);
  if (m) return `${m[1]}+1`;
  if (/студи[яюоий]|studio/i.test(s)) return "студия";
  return null;
}
function findPrice(s) {
  const re = /(?<![0-9A-Za-zА-Яа-яЁё²,.])(\d{1,3}(?:[  ]\d{3})+|\d{2,7})\s*(\$|USD|долл|лари|GEL|₾)(?!\s*\/\s*м)/gi;
  let m;
  while ((m = re.exec(s))) {
    const n = toNum(m[1]);
    if (!n || n < 100) continue;
    return { price: n, currency: /\$|USD|долл/i.test(m[2]) ? "USD" : "GEL" };
  }
  const m2 = s.match(/\$\s?(\d{1,3}(?:[  ]\d{3})+|\d{3,7})(?!\s*\/\s*м)/);
  return m2 ? { price: toNum(m2[1]), currency: "USD" } : null;
}
function findDeal(s) {
  if (/продаж|продаю|продаёт|продает|продам|переуступк|каркас/i.test(s)) return "sale";
  if (/посуточ/i.test(s)) return "daily";
  if (/сда[юёе]т?|сдам|аренд|\/\s*мес|пересда/i.test(s)) return "rent";
  return null;
}
function findComplex(s, strict) {
  let m = s.match(/ЖК\s+[«"]?([^,;()«»"]{2,40})/);
  if (m && !/уточн|указан|\?/i.test(m[1])) return clean(m[1]).replace(/\s+(блок|корпус|block)\b.*$/i, "").replace(/\s+(у|на|в|рядом)\s.*$/i, "").trim() || null;
  const re = /[A-Z][A-Za-z&']+(?:\s+(?:by|di|on|of|the)?\s*[A-Z0-9][A-Za-z0-9&']*){0,3}/g;
  while ((m = re.exec(s))) {
    let p = clean(m[0]).replace(/\s+(Block|Блок)\b.*$/i, "").replace(/\s+[A-HА-Я]$/, "");
    if (CPX_BAD.test(p) || p.length < 3) continue;
    if (CPX_WORD.test(p) || (CPX_START.test(p) && (!strict || p.includes(" ") || /^(Orbi|Sunrise|Sunset|Optima|Accent|Parkline|Ramada|Rainbow|Tekto|Gumbati|Homeside|Homeland)$/.test(p)))) return p;
  }
  return null;
}
// «улица номер»: первая подходящая пара «Слово(а) + номер дома», не цифры площади/этажа/цены.
function findStreet(s) {
  const re = /(?:ул\.|улица|пр\.|просп\.|пер\.|переулок)?\s*((?:[А-ЯЁ]\.\s?){0,2}[А-ЯЁ][а-яё]+(?:-[А-ЯЁа-яё][а-яё]+)?(?:\s(?:и\s)?[А-ЯЁ][а-яё]+){0,2})\s+(\d{1,3}(?:\/\d{1,3})?(?!\d)(?:\s?[а-яa-zА-ЯA-Z](?![а-яёa-zА-ЯA-Z]))?)(?![\d.,]*\s*(?:-|м²|м2|м\b|мин|эт|\$|%|лари|GEL|₾|комн|сп\b|фото|шт|км|объявл|\+))/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1].replace(/^(?:[А-ЯЁ]\.\s?)+/, (x) => x);
    const first = name.replace(/^(?:[А-ЯЁ]\.\s?)+/, "").split(/[\s-]/)[0];
    if (STREET_STOP.has(first) || first.length < 4) continue;
    if (/^\d{1,3}$/.test(m[2]) && +m[2] === 0) continue;
    return clean(`${name} ${m[2].replace(/\s/g, "")}`);
  }
  return null;
}
function findMyhome(s) {
  const m = s.match(/myhome\.ge\/(?:[a-z]{2}\/)?pr\/(\d{7,9})/i) || s.match(/myhome(?:\.ge)?[\s,:#№]{1,4}(?:ID\s*)?(\d{8})(?!\d)/i);
  return m ? `https://www.myhome.ge/ru/pr/${m[1]}/` : null;
}

// Тексты для разбора: адрес (если это не имя), строка «Объект:» из заметок объекта, имя собственника.
export function parseSources(obj, owner) {
  const notes = String(obj?.notes || "");
  const objLine = (notes.match(/^Объект:\s*(.+)$/m) || [])[1] || "";
  const addr = clean(obj?.address);
  const name = clean(owner?.name);
  return { addr: addr && addr !== name ? addr : "", objLine: clean(objLine), name, notes };
}

// Возвращает { patch, filled[] } — только для пустых полей объекта.
export function parseObject(obj, owner) {
  const { addr, objLine, name, notes } = parseSources(obj, owner);
  const texts = [addr, objLine, name].filter(Boolean);
  const all = texts.join(" ; ");
  const patch = {};
  const empty = (k) => obj[k] == null || obj[k] === "";
  if (empty("area")) { for (const s of texts) { const v = findArea(s); if (v) { patch.area = v; break; } } }
  if (empty("floor")) { for (const s of texts) { const v = findFloor(s); if (v) { patch.floor = v; break; } } }
  if (empty("rooms")) { for (const s of texts) { const v = findRooms(s); if (v) { patch.rooms = v; break; } } }
  if (empty("complex")) { const v = findComplex(addr, false) || findComplex(objLine, false) || findComplex(name, true); if (v) patch.complex = v.slice(0, 200); }
  if (empty("price")) { for (const s of [objLine, name, addr]) { const v = s && findPrice(s); if (v && v.price) { patch.price = v.price; if (empty("currency") || obj.currency === "USD") patch.currency = v.currency; break; } } }
  if (empty("deal")) { const v = findDeal(all); if (v) patch.deal = v; }
  if (empty("url_myhome")) { const v = findMyhome(name) || findMyhome(notes); if (v) patch.url_myhome = v; }
  if (!hasHouse(addr)) {
    const st = findStreet(addr) || findStreet(objLine) || findStreet(name);
    if (st) {
      const words = st.toLowerCase().split(/[\s.-]+/).filter((w) => w.length >= 5);
      const old = addr && !/^Батуми$/i.test(addr) && !words.some((w) => addr.toLowerCase().includes(w)) ? addr : "";
      patch.address = (old ? `${st}, ${old}` : st).slice(0, 300);
    }
  }
  return { patch, filled: Object.keys(patch) };
}

// Чего не хватает объекту (пусто = разобран): addr — нет улицы с домом, size — нет ни м², ни комнат, price — нет цены.
export function objectGaps(o) {
  const g = [];
  if (!hasHouse(o?.address)) g.push("addr");
  if ((o?.area == null || o?.area === "") && !o?.rooms) g.push("size");
  if (o?.price == null || o?.price === "") g.push("price");
  return g;
}
// Пустой объект: ни дома, ни м², ни комнат, ни цены.
export const objectEmpty = (o) => objectGaps(o).length === 3;

// Последняя дата в заметках «дд.мм» / «ГГГГ-ММ-ДД» (год — текущий, если дата не в будущем, иначе прошлый).
export function lastNoteDate(texts, now = new Date()) {
  let best = 0;
  const y = now.getFullYear();
  for (const s of texts) {
    const str = String(s || "");
    for (const m of str.matchAll(/(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d.]*\s*(?:м²|м2|\$|%|лари))/g)) {
      const d = +m[1], mo = +m[2];
      if (d < 1 || d > 31 || mo < 1 || mo > 12) continue;
      let yy = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : y;
      let ts = Date.UTC(yy, mo - 1, d);
      if (!m[3] && ts > now.getTime() + 864e5) ts = Date.UTC(y - 1, mo - 1, d);
      if (ts <= now.getTime() + 864e5 && ts > best) best = ts;
    }
    for (const m of str.matchAll(/(20\d\d)-(\d\d)-(\d\d)/g)) {
      const ts = Date.UTC(+m[1], +m[2] - 1, +m[3]);
      if (ts <= now.getTime() + 864e5 && ts > best) best = ts;
    }
  }
  return best || null;
}

// Ссылка на объявление на сайте из первой строки заметок «[сайт] дд.мм выложено: https://…».
export function siteLink(o) {
  const m = String(o?.notes || "").match(/\[сайт\][^\n]*?выложено:\s*(https?:\/\/\S+)/);
  return m ? m[1] : null;
}
export const onSite = (o) => !!o && (o.vykladka === "published" || (!!o.listing_id && !["removed", "remove"].includes(o.vykladka)));

// Канал из заметок собственника: строка «Канал: WhatsApp +995 …; FB …» → «+995 …; FB …» (без повтора названия канала).
export function channelExtra(notes) {
  const m = String(notes || "").match(/^Канал:\s*(.+)$/m);
  if (!m) return "";
  return m[1].replace(/^(WhatsApp|Telegram|Facebook|Instagram|Threads|myhome(?:\.ge)?|Звонок|телефон|SMS)\b[\s,:;]*/i, "").trim();
}
export const notesWithoutChannel = (notes) => String(notes || "").replace(/^Канал:.*(\n|$)/m, "").trim();
