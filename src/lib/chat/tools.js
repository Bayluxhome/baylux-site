// Чат-подборщик (T-20261118-02): выполнение инструментов на сервере.
//   search_listings   — публичная выдача каталога (getAllUnits + stripPrivate), без контактов;
//   create_collection — подборка в таблице collections (lib/collections.js), ссылка /c/<token>;
//   create_lead       — заявка тем же путём, что /api/lead: запись в leads → deliverLead (Telegram).
//   telegram_subscribe — подписка на подборки в Telegram (lib/chat/subscribe.js), кнопка с deep link в виджете.
import { canonAmenity } from "@/lib/amenities";
import { normCondition, detectCondition } from "@/lib/condition";
import { supa, fetchAll } from "@/lib/supabase";
import { getUnitsForSearch, invalidateBuildingsIfBad } from "@/data/source";
import { DAILY_ENABLED } from "@/config";
import { stripPrivate } from "@/lib/privacy";
import { newToken, itemSnapshot } from "@/lib/collections";
import { deliverLead, listingForLead } from "@/lib/leads";
import { getUsdGel } from "@/lib/rate";
import { SITE_URL } from "@/config";
import { searchUnits, normCity } from "./search";
import { findLandmark } from "@/data/landmarks";
import { findComplex } from "@/data/complexesKb";
import { districtByKey } from "@/data/districts";
import { geocodeInCity } from "@/lib/geocode";
import { createSubscription } from "./subscribe";
import { searchComplexes } from "./newbuild";
import { getPublishedComplexes } from "@/lib/complexes";

const DEDUP_MIN = 10;
// Прямая просьба «только проверенные» в сообщении клиента (страховка, если модель не передала verified_only).
const VERIFIED_WORDS = /только\s+проверенн|проверенн\S*\s+(?:объявлен|вариант|квартир|жиль)|verified\s+(?:only|listings?|apartments?|flats?)|only\s+verified|მხოლოდ\s+შემოწმებულ/i;

// ── Каталог для поиска (fix8, тест Мозга 18.11 04:25) ──
// Под 20 параллельными диалогами загрузка базы из Supabase падала, снимок получался пустым, поиск
// возвращал total 0, и Hanna говорила ложное «нет» (в chat_logs: все шаги расширения = 0, вплоть до
// «аренда в Батуми до $500»). Теперь:
//  • свой кэш на инстанс (5 минут, одна общая загрузка на всех) поверх снимка сайта;
//  • загрузка считается удачной, только если снимок полный (meta.ok) и в нём не меньше MIN_UNITS объектов;
//  • неудача → сброс неполного снимка и ещё одна попытка; затем — последний удачный список (до 1 часа);
//  • ничего нет → ошибка CatalogUnavailable: инструмент отдаёт error, а НЕ total 0.
const CAT_TTL = 5 * 60e3, CAT_STALE_MAX = 60 * 60e3;
// С 29.11 Tati ищет только по «своим» объявлениям (без парсинга, T-20261129-01): их десятки, а не тысячи.
// Полноту загрузки показывает meta.ok; порог остался страховкой от пустой базы (считаем весь каталог).
const MIN_UNITS = 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cat = { at: 0, list: null, p: null };
class CatalogUnavailable extends Error {}

// Привязка объявлений к домам (таблица listing_geo, T-20261129-02): расстояния Tati считает от центра дома.
// Привязка действует, пока точку объявления не меняли (как на карте, api/map-points). rough = дом не найден:
// расстояние по такому объявлению клиенту не называется. Нет таблицы или сбой → работаем по точкам объявлений.
// «Общая точка»: геокодер, не найдя адрес, ставит объявление в условный центр (29.11: «Качиньских» стояла на
// площади Европы и попадала в «Старый город»). Признак: одна и та же точка у объявлений с разных улиц.
// Такие точки считаем грубыми (geo.rough): в район по карте не попадают, расстояние по ним не называется.
const streetKey = (u) => {
  const words = String(u.building?.name || "").toLowerCase().replace(/ё/g, "е").split(/[^a-zа-яა-ჿ]+/i).filter((w) => w.length >= 5 && !/^(улица|улице|street|проспект|переулок|батуми|batumi)$/.test(w));
  return words.sort((a, b) => b.length - a.length)[0] || "";
};
function markSharedPoints(list) {
  const groups = new Map();
  for (const u of list) {
    const la = u.lat != null ? u.lat : u.building?.lat, ln = u.lng != null ? u.lng : u.building?.lng;
    if (typeof la !== "number" || typeof ln !== "number") continue;
    const k = la.toFixed(5) + "," + ln.toFixed(5);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(u);
  }
  const bad = new Set();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const streets = new Set(g.map(streetKey).filter(Boolean));
    if (streets.size >= 2) g.forEach((u) => bad.add(u));
  }
  return bad.size ? list.map((u) => (bad.has(u) && !(u.geo && !u.geo.rough) ? { ...u, geo: { rough: true, why: "shared" } } : u)) : list;
}
async function withGeo(list0) {
  const list = markSharedPoints(list0);
  let geo = [];
  try { geo = await fetchAll("listing_geo", "listing_id, lat, lng, src_lat, src_lng, rough"); } catch { return list; }
  if (!Array.isArray(geo) || !geo.length) return list;
  const by = new Map(geo.map((g) => [String(g.listing_id), g]));
  const same = (a, b) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 3e-5;
  return list.map((u) => {
    const g = by.get(String(u.id));
    if (!g) return u;
    const la = u.lat != null ? u.lat : u.building?.lat, ln = u.lng != null ? u.lng : u.building?.lng;
    if (!same(g.src_lat, la) || !same(g.src_lng, ln)) return u;
    if (g.rough) return { ...u, geo: { rough: true } };
    return typeof g.lat === "number" && typeof g.lng === "number" ? { ...u, geo: { lat: g.lat, lng: g.lng, rough: false } } : u;
  });
}

async function loadCatalog() {
  let why = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) { invalidateBuildingsIfBad(); await sleep(1200); }
    try {
      const { units, all, meta } = await getUnitsForSearch();
      if (meta.ok !== false && !meta.local && (all ?? units.length) >= MIN_UNITS) {
        // getUnitsForSearch уже очищена; stripPrivate ещё раз — страховка, если выдачу когда-то поменяют.
        const list = await withGeo(units.map(stripPrivate));
        // Снимок «stale» (последний полный, Supabase сейчас не отвечает) — проверим снова через минуту.
        cat = { at: meta.stale ? Date.now() - CAT_TTL + 60e3 : Date.now(), list, p: null, stale: !!meta.stale };
        return cat;
      }
      why = `incomplete: ok=${meta.ok} local=${!!meta.local} units=${units.length} all=${all}`;
    } catch (e) { why = e?.message || "load error"; }
  }
  console.error("chat catalog unavailable:", why);
  if (cat.list && Date.now() - cat.at < CAT_STALE_MAX) return { ...cat, stale: true };
  throw new CatalogUnavailable(why);
}

async function catalogList(ctx) {
  if (!(cat.list && Date.now() - cat.at < CAT_TTL)) {
    if (!cat.p) cat.p = loadCatalog().finally(() => { cat.p = null; });
    const c = await cat.p;
    if (c.stale && ctx) ctx.flags?.push("catalog:stale");
    return c.list;
  }
  return cat.list;
}
const publicUnits = (ctx) => catalogList(ctx);

const SEARCH_ERROR_NOTE = "Технический сбой поиска (это НЕ отсутствие вариантов). Не говори клиенту, что вариантов нет. Повтори этот же поиск ещё раз. Если снова ошибка: скажи, что поиск сейчас перегружен, попроси подождать минуту, дай ссылку на каталог https://bayluxhome.com/catalog и предложи оставить контакт, чтобы менеджер подобрал вручную.";

// «2+1», «1+1» (формат N+1 на любом языке): так же считает сайт — парсер пишет rooms=N
// (N спален + гостиная). Модель иногда передавала N+1 (по-русски «2+1» = 3 комнаты), а для турецкого N:
// приводим к одному правилу. Только если в сообщении ровно один такой формат.
export function plusRooms(text) {
  const found = [...String(text || "").matchAll(/(?<![\d+])([1-5])\s*\+\s*1(?![\d])/g)].map((m) => Number(m[1]));
  const uniq = [...new Set(found)];
  return uniq.length === 1 ? uniq[0] : null;
}

// «Возле / рядом / около / у X» в сообщении клиента (T-20261128-08): страховка, если модель не передала near.
const NEAR_WORDS = /(?:^|[^a-zа-яё])(возле|рядом|около|недалеко|неподал[её]ку|поблизости|вблизи|близко к|near|nearby|close to|next to|not far|walking distance|yak[ıi]n)(?![a-zа-яё])|ახლოს|მახლობლად|სიახლოვეს/i;
// Адрес или место не из справочника → точка через геокодер сайта (MapTiler, тот же, что ставит гео объявлениям).
// Не дольше 4 с; не нашлось → null (поиск скажет near_unresolved, а не выдумает точку).
const geoCache = new Map();
async function geocodeNear(text, cityArg) {
  const city = normCity(Array.isArray(cityArg) ? cityArg[0] : String(cityArg || "").split(/[\/,]/)[0]) || "Батуми";
  const key = city + "|" + text.toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key);
  let pt = null;
  try {
    const g = await Promise.race([geocodeInCity(text, city), new Promise((r) => setTimeout(() => r(null), 4000))]);
    if (g && typeof g.lat === "number" && typeof g.lng === "number") pt = { lat: g.lat, lng: g.lng, label: text };
  } catch { pt = null; }
  if (geoCache.size > 500) geoCache.clear();
  geoCache.set(key, pt);
  return pt;
}

export async function runSearch(input, ctx) {
  // T-20261206-02: посуточно выключено (DAILY_ENABLED в config.js) — посуточные не ищем, предлагаем долгосрочную аренду.
  if (!DAILY_ENABLED && /^(daily|short|nightly|gunluk|посуточн|დღიურ)/i.test(String(input?.deal || "").trim())) {
    ctx.flags?.push("daily:disabled");
    return { ok: true, total: 0, shown: 0, items: [], daily_disabled: true, note: "Посуточных объектов сейчас нет. Скажи клиенту на его языке: «Сейчас посуточных объектов нет, могу подобрать долгосрочную аренду» и спроси, подходит ли долгосрочная аренда (тогда ищи с deal=rent)." };
  }
  let units;
  try { units = await publicUnits(ctx); }
  catch (e) {
    ctx.flags?.push("catalog:unavailable");
    return { ok: false, error: "catalog_unavailable", total: null, items: [], note: SEARCH_ERROR_NOTE };
  }
  const pr = plusRooms(ctx.userText);
  let roomsNote = null;
  if (pr != null) {
    const r = input.rooms != null && input.rooms !== "" ? Number(input.rooms) : null;
    if (r === pr + 1 || r === null) input = { ...input, rooms: pr };
    if (Number(input.rooms) === pr) roomsNote = `${pr}+1 = ${pr} ${pr === 1 ? "спальня" : "спальни"} + гостиная; на сайте это rooms=${pr}. Скажи клиенту, как поняла.`;
  }
  // Ориентир: из параметра near; если модель его не передала, а клиент написал «возле стадиона», берём из сообщения.
  if (!String(input.near || "").trim() && NEAR_WORDS.test(String(ctx.userText || "")) && findLandmark(ctx.userText)) input = { ...input, near: findLandmark(ctx.userText).ru };
  // Состояние: модель не передала condition, а клиент в ЭТОМ сообщении написал «чёрный каркас» / «с ремонтом» → берём из сообщения.
  if (!normCondition(input.condition)) { const cq = detectCondition(ctx.userText); if (cq) { input = { ...input, condition: cq }; ctx.flags?.push("condition:from_text"); } }
  // «Только проверенные»: модель не передала verified_only, а клиент в ЭТОМ сообщении прямо попросил проверенные (T-20261129-13).
  if (input.verified_only !== true && input.verified_only !== "true" && VERIFIED_WORDS.test(String(ctx.userText || ""))) { input = { ...input, verified_only: true }; ctx.flags?.push("verified:from_text"); }
  // Последний поиск в этом ответе был «только проверенные»? Подписка из него получит то же условие (runTool, telegram_subscribe).
  ctx.verifiedOnly = input.verified_only === true || input.verified_only === "true";
  let nearPoint = null;
  const nearText = String(input.near || "").trim().slice(0, 120);
  if (nearText && !findLandmark(nearText) && !findComplex(nearText)) {
    nearPoint = await geocodeNear(nearText, input.city);
    if (!nearPoint) ctx.flags?.push("near:unresolved");
  }
  const rate = await getUsdGel();
  const res = searchUnits(units, input, { rate, lang: ctx.lang, nearPoint });
  // Каталог по ссылке показывает больше (там ещё свежий парсинг), поэтому «Смотреть все N» с числом не обещаем.
  if (res && typeof res === "object") res.catalog_exact = false;
  if (roomsNote) res.rooms_note = roomsNote;
  // Что уже показывали в ЭТОМ диалоге (ссылки /property/… в прошлых ответах Tati, собирает api/chat/route.js):
  // только по этой отметке можно говорить «уже показывала» (ошибка 29.11 01:46: выдуманная история).
  const seen = ctx.seenSlugs;
  res.items = res.items.map((c) => {
    const slug = String(c.url || "").split("/property/")[1] || "";
    return { ...c, ...(seen && seen.has(slug) ? { shown_before: true } : {}), url: SITE_URL + c.url };
  });
  if (res.catalog_url) res.catalog_url = SITE_URL + res.catalog_url;
  // Ближайшее состояние (condition.nearest): те же правила для ссылок, и эти объекты тоже можно класть в подборку.
  const altCond = res.condition && res.condition.nearest;
  if (altCond && Array.isArray(altCond.items)) { altCond.items = altCond.items.map((c) => ({ ...c, url: SITE_URL + c.url })); altCond.items.forEach((c) => ctx.shownIds.add(c.id)); }
  // В районе пусто (или нашлось только рядом): сразу готовим кнопку подписки на этот район и бюджет,
  // чтобы «Сообщить, как появится» было одним нажатием. В тестовом режиме в базу не пишем.
  if (res.district && res.district.in_district === 0 && !ctx.subscribeUrl && (await subscriptionsAvailable())) {
    if (ctx.test) res.subscribe_button = true;
    else {
      const zn = districtByKey(res.district.key);
      const sub = await createSubscription(supa, { city: "Батуми", deal: input.deal, type: input.type, rooms: input.rooms, budget_min: input.budget_min, budget_max: input.budget_max, currency: input.currency, condition: input.condition, verified_only: ctx.verifiedOnly === true, district: zn ? zn.ru : res.district.name }, ctx).catch(() => null);
      if (sub && sub.ok) { res.subscribe_button = true; ctx.flags?.push("sub:auto_district"); }
    }
  }
  // id найденных объектов запоминаем: подборку можно собрать только из того, что реально показали.
  res.items.forEach((c) => ctx.shownIds.add(c.id));
  // Фото для карточек в чате на главной (T-20261128-06): модели не отдаём, только в ответ API.
  if (ctx.cardImg) {
    const want = new Set(res.items.map((c) => String(c.id)));
    for (const u of units) {
      const id = String(u.id);
      if (!want.has(id)) continue;
      const img = u.img || u.unit_image || (Array.isArray(u.photos) && u.photos[0]) || u.building?.image || "";
      if (img) ctx.cardImg.set(id, img);
    }
  }
  return res;
}

// Новостройки (раздел /novostroyki): опубликованные ЖК, кэш 5 минут на инстанс (fix7).
let cxCache = { at: 0, list: null, p: null };
async function publishedComplexes() {
  if (cxCache.list && Date.now() - cxCache.at < 5 * 60e3) return cxCache.list;
  if (!cxCache.p) cxCache.p = getPublishedComplexes().then((l) => { cxCache = { at: Date.now(), list: Array.isArray(l) ? l : [], p: null }; return cxCache.list; }).catch((e) => { cxCache.p = null; throw e; });
  return cxCache.p;
}

export async function runNewBuildings(input, ctx) {
  const list = await publishedComplexes();
  if (!list.length) return { ok: false, error: "catalog_unavailable", note: "Раздел новостроек сейчас не загрузился. Не говори, что новостроек нет: предложи ссылку https://bayluxhome.com/novostroyki или контакт." };
  const res = searchComplexes(list, input, { lang: ctx.lang });
  res.items = res.items.map((c) => ({ ...c, url: SITE_URL + c.url }));
  res.catalog_url = SITE_URL + res.catalog_url;
  return res;
}

export async function runCollection(input, ctx) {
  if (!supa) return { ok: false, error: "not_configured" };
  const ids = [...new Set((Array.isArray(input.listing_ids) ? input.listing_ids : []).map(String))].slice(0, 10);
  if (!ids.length) return { ok: false, error: "no_ids" };
  let all;
  try { all = await publicUnits(ctx); } catch { return { ok: false, error: "catalog_unavailable", note: "Технический сбой, подборку собрать не получилось. Предложи повторить через минуту или оставить контакт." }; }
  const byId = new Map(all.map((u) => [String(u.id), u]));
  // Только опубликованные и только реально найденные в этом ответе/диалоге.
  const items = ids.filter((id) => byId.has(id) && (ctx.shownIds.has(id) || ctx.allowAnyPublished)).map((id) => itemSnapshot(byId.get(id)));
  if (!items.length) return { ok: false, error: "no_valid_listings" };
  const row = {
    token: newToken(),
    title: String(input.title || "Подборка Baylux").trim().slice(0, 120),
    note: "Создано чатом-подборщиком на сайте",
    owner_email: null, // без владельца: править может только супер-админ, смотреть — по ссылке
    owner_tg: null,
    items,
  };
  const { data, error } = await supa.from("collections").insert(row).select("token").single();
  if (error || !data) return { ok: false, error: "db" };
  ctx.collectionToken = data.token; // для подписки в Telegram (telegram_subscribe)
  return { ok: true, url: `${SITE_URL}/c/${data.token}`, count: items.length };
}

// Объявление собственника через Tati (T-20261128-06): модель собирает поля, сервер проверяет и
// отдаёт карточку-черновик в ответ чата. В базу здесь НИЧЕГО не пишется: публикация идёт обычным
// /api/add-listing после подтверждения (входа) посетителя, с теми же лимитами и модерацией.
const NO_NAME = /^(нет|нету|без названия|нет названия|не знаю|no|none|no name|-|—|არა|არ აქვს)$/i;
const OWNER_TYPES = { apartment: "Квартира", studio: "Студия", house: "Дом", commercial: "Коммерция", office: "Офис", land: "Участок", garage: "Гараж" };
export function runOwnerDraft(input, ctx) {
  const deal = ["rent", "sale", "daily"].includes(input.deal) ? input.deal : null;
  const type = OWNER_TYPES[input.type] || null;
  const price = Math.round(Number(input.price) || 0);
  const address = String(input.address || "").trim().slice(0, 160);
  const city = String(input.city || "").trim().slice(0, 60);
  const missing = [];
  if (!deal) missing.push("deal");
  if (!type) missing.push("type");
  if (!city) missing.push("city");
  if (!address) missing.push("address");
  if (!(price > 0)) missing.push("price");
  const flat = type === "Квартира" || type === "Студия";
  const rooms = type === "Студия" ? 0 : Math.max(0, Math.min(20, parseInt(input.rooms, 10) || 0));
  const area = Math.max(0, Math.min(100000, Math.round(Number(input.area) || 0)));
  if (flat && !area) missing.push("area");
  if (type === "Квартира" && !rooms) missing.push("rooms");
  if (missing.length) return { ok: false, error: "missing_fields", missing, note: "Спроси у собственника недостающее (по одному вопросу) и вызови инструмент снова." };
  ctx.ownerDraft = {
    deal, type, city, address, price, currency: input.currency === "GEL" ? "GEL" : "USD", rooms, area,
    floor: String(input.floor || "").trim().slice(0, 20),
    term: String(input.term || "").trim().slice(0, 80),
    available_from: String(input.available_from || "").trim().slice(0, 40),
    // Удобства приводим к общему списку (lib/amenities.js): тогда они работают в фильтре каталога и в поиске Tati.
    amenities: [...new Set((Array.isArray(input.amenities) ? input.amenities : []).map(canonAmenity).filter(Boolean))].slice(0, 18),
    description: String(input.description || "").trim().slice(0, 1500),
    condition: normCondition(input.condition) || "", // состояние: каркас / с ремонтом (T-20261129-11)
    seller_type: input.seller_type === "agent" ? "agent" : input.seller_type === "owner" ? "owner" : "", // собственник / агент (T-20261129-04)
    // T-20261201-01: название дома/ЖК («нет» = без названия), животные и дети для аренды/посуточно.
    complex: NO_NAME.test(String(input.complex || "").trim()) ? "" : String(input.complex || "").trim().slice(0, 80),
    complex_asked: !!String(input.complex || "").trim(),
    pets: input.pets === "yes" || input.pets === "no" ? input.pets : "",
    kids: input.kids === "yes" || input.kids === "no" ? input.kids : "",
  };
  const d = ctx.ownerDraft;
  if (d.pets === "yes" && !d.amenities.includes("Можно с животными")) d.amenities.push("Можно с животными");
  if (d.kids === "yes" && !d.amenities.includes("Можно с детьми")) d.amenities.push("Можно с детьми");
  if (d.pets === "no") d.amenities = d.amenities.filter((a) => a !== "Можно с животными");
  if (d.kids === "no") d.amenities = d.amenities.filter((a) => a !== "Можно с детьми");
  const ask = [];
  if (!d.complex_asked) ask.push("как называется дом или ЖК (можно «нет названия»), передай в complex");
  if (deal !== "sale" && !d.pets) ask.push("можно ли с животными, передай в pets");
  if (deal !== "sale" && !d.kids) ask.push("можно ли с детьми, передай в kids");
  const more = ask.length ? ` Под карточкой в этом же ответе спроси: ${ask.join("; ")}. Потом вызови инструмент снова с ответом.` : "";
  return { ok: true, note: "Карточка объявления показана посетителю под твоим ответом. Коротко скажи: проверьте карточку и точку на карте, добавьте фото и подтвердите номер кнопкой под ней. Не говори, что объявление уже опубликовано. Телефон текстом не проси." + more };
}

const TYPE_BY_DEAL = { rent: "rent", daily: "daily" };

export async function runLead(input, ctx) {
  // Тестовый режим (x-hanna-test == HANNA_TEST_TOKEN): заявку не пишем и никому не отправляем.
  if (ctx.test) {
    const contact = String(input.contact || "").trim();
    if (contact.replace(/[^\d@A-Za-z]/g, "").length < 3) return { ok: false, error: "no_contact" };
    ctx.leadCreated = true;
    ctx.testLead = { deal: input.deal || "other", summary: String(input.summary || "").slice(0, 300) };
    return { ok: true, test: true };
  }
  if (!supa) return { ok: false, error: "not_configured" };
  const rawContact = String(input.contact || "").trim().slice(0, 100);
  const digits = rawContact.replace(/[^\d]/g, "");
  const phone = digits.length >= 9 && digits.length <= 15 ? "+" + digits : rawContact;
  if (!phone || phone.length < 3) return { ok: false, error: "no_contact" };
  const name = String(input.name || "").trim().slice(0, 200) || null;
  const comment = (`[Чат на сайте] ${String(input.summary || "").trim()}`).slice(0, 1000);
  const listingId = String(input.listing_id || "").slice(0, 100);

  // Те же защиты, что в /api/lead: не больше 5 заявок с контакта за 10 минут, повтор не дублируем.
  const since = new Date(Date.now() - DEDUP_MIN * 60e3).toISOString();
  const { count: recent } = await supa.from("leads").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since);
  if ((recent || 0) >= 5) return { ok: false, error: "rate" };
  let dq = supa.from("leads").select("id").eq("phone", phone).gte("created_at", since);
  dq = listingId ? dq.eq("listing_id", listingId) : dq.is("listing_id", null);
  const { data: dup } = await dq.limit(1).maybeSingle();
  if (dup) return { ok: true, duplicate: true };

  const listing = await listingForLead(listingId);
  const row = {
    name, phone, comment,
    type: "Чат-подборщик",
    type_key: TYPE_BY_DEAL[input.deal] || "other",
    object_title: listing ? (listing.building_name || null) : null,
    listing_id: listing ? listingId : null,
    owner_email: listing?.owner_email || null,
    owner_tg: listing?.tg_user_id ?? null,
    assigned_email: listing?.managed_by_baylux ? (listing.responsible_email || null) : null,
    assigned_tg: listing?.managed_by_baylux ? (listing.responsible_tg ?? null) : null,
    source: "chat",
    // T-20261205-01: метки первого захода посетителя (cookie bx_utm, chat/route.js)
    utm_source: ctx.utm?.utm_source || null, utm_medium: ctx.utm?.utm_medium || null, utm_campaign: ctx.utm?.utm_campaign || null,
  };
  const { data: ins, error } = await supa.from("leads").insert(row).select("*").single();
  if (error || !ins) return { ok: false, error: "save_failed" };
  const res = await deliverLead(ins, listing);
  if (res.errors?.length) console.error("chat lead notify:", res.errors.join("; "));
  ctx.leadCreated = true;
  return { ok: true };
}

// Есть ли таблица chat_subscriptions (sql/034). Нет → инструмент telegram_subscribe модели не даём,
// и Hanna подписку не предлагает. Результат кэшируется на 10 минут в памяти инстанса.
let subCache = { at: 0, ok: false };
export async function subscriptionsAvailable() {
  if (!supa) return false;
  if (Date.now() - subCache.at < 10 * 60e3) return subCache.ok;
  let ok = false;
  try {
    const { error } = await supa.from("chat_subscriptions").select("token", { head: true, count: "exact" }).limit(1);
    ok = !error;
  } catch { ok = false; }
  subCache = { at: Date.now(), ok };
  return ok;
}

export async function runTool(name, input, ctx) {
  try {
    if (name === "search_listings") return await runSearch(input || {}, ctx);
    if (name === "search_new_buildings") return await runNewBuildings(input || {}, ctx);
    if (name === "create_collection") return await runCollection(input || {}, ctx);
    if (name === "create_lead") return await runLead(input || {}, ctx);
    if (name === "telegram_subscribe") {
      // «Только проверенные»: условие из параметра модели, из поиска в этом же ответе или из слов клиента в этом сообщении.
      const si = { ...(input || {}) };
      if (si.verified_only !== true && si.verified_only !== "true" && si.verified_only !== false && (ctx.verifiedOnly === true || VERIFIED_WORDS.test(String(ctx.userText || "")))) { si.verified_only = true; ctx.flags?.push("sub:verified_carried"); }
      return await createSubscription(supa, si, ctx);
    }
    if (name === "owner_listing_draft") return runOwnerDraft(input || {}, ctx);
    return { ok: false, error: "unknown_tool" };
  } catch (e) {
    console.error("chat tool", name, e?.message);
    ctx.flags?.push(`tool_failed:${name}`);
    const searchy = name === "search_listings" || name === "search_new_buildings";
    return { ok: false, error: "tool_failed", ...(searchy ? { total: null, items: [], note: SEARCH_ERROR_NOTE } : {}) };
  }
}
