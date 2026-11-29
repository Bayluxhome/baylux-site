// CRM -> сайт в один клик (T-20261129-16, часть 1).
// Объект собственника из crm_objects становится объявлением listings: источник «Baylux, от собственника»
// (owner_email = почта Baylux, seller_type = owner), публичный контакт = номер компании, контакт собственника
// лежит только в служебных полях owner_name / owner_phone (lib/privacy.js вырезает их из выдачи).
// Фото: загруженные в карточку CRM или скачанные по ссылке myhome.ge / korter.ge, WebP в R2 через storePhoto.
// С чужим водяным знаком не публикуем (photo_note = wm, «нужны свои фото»).
// Ничего не удаляет: снятие = status rejected, как кнопка «Сдана / продана» в кабинете.
// Новые колонки создаёт sql/052_crm_publish.sql; без него publish отвечает sql_needed.
import crypto from "crypto";
import { supa, fetchAll } from "@/lib/supabase";
import { ADMIN_EMAILS, PHONE, SITE_URL } from "@/config";
import { perFor } from "@/lib/classify";
import { assessCoords, isValidCoord } from "@/lib/geo";
import { geocodeInCity } from "@/lib/geocode";
import { detectCondition, condName } from "@/lib/condition";
import { AMENITIES, canonAmenity } from "@/lib/amenities";
import { amenLabel, cityLabel } from "@/lib/dict";
import { storePhoto } from "@/lib/photoStore";
import { photoVerdict, textVerdict } from "@/lib/contentCheck";
import { publishApproved } from "@/lib/autoModeration";
import { revalidateListings } from "@/lib/cache";
import { slugify } from "@/data/sheet";
import { verifySession, isSuperAdmin, can } from "@/lib/session";
import { parseObject } from "@/lib/crmParse";

export const CONFIRM_DAYS = 7;      // выкладываем только подтверждённые собственником не позже 7 дней назад
export const MAX_PHOTOS = 15;
export const MAX_IDS = 10;          // объектов за один вызов
const HOUR_LIMIT = 40;              // выкладок в час на всех (защита от ошибки агента и от утёкшего токена)
const DAY = 864e5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (x) => UUID.test(String(x || ""));
export const noColumn = (e) => /column|schema cache|could not find/i.test(String(e?.message || ""));
// Колонки sql/052: если его ещё не выполнили, форма CRM сохраняет запись без них.
export const NEW_COLS = ["deal", "city", "lat", "lng", "confirmed_at", "photos", "photo_note", "published_at", "ext_id"];

// ── Кто вызывает ──────────────────────────────────────────────────────────────────────────────
// Агент: заголовок Authorization: Bearer <CRM_AGENT_TOKEN> (или x-agent-token). Только заголовок, не адресная строка.
// Переменной нет или она короче 24 знаков → вход по токену закрыт. Сам токен нигде не выводится.
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
export function agentTokenOk(req) {
  const want = (process.env.CRM_AGENT_TOKEN || "").trim();
  if (want.length < 24) return false;
  const h = req.headers.get("authorization") || "";
  const got = (/^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "") : req.headers.get("x-agent-token") || "").trim();
  if (!got) return false;
  return crypto.timingSafeEqual(sha(want), sha(got));
}
// level: super (главный админ) | agent (токен) | crm (сотрудник с правом CRM) | null.
export function crmActor(req, cookieValue) {
  const session = verifySession(cookieValue);
  if (isSuperAdmin(session)) return { level: "super", who: session.email || `tg:${session.id}` };
  if (agentTokenOk(req)) return { level: "agent", who: "agent" };
  if (can(session, "crm")) return { level: "crm", who: session.email || `tg:${session.id}` };
  return { level: null, who: "" };
}
// Простой лимит в памяти инстанса (вторая линия: счётчик выкладок за час в базе, см. hourLeft).
const hits = new Map();
export function rateOk(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr);
  if (hits.size > 500) for (const k of hits.keys()) { if (hits.size <= 250) break; hits.delete(k); }
  return true;
}
async function hourLeft() {
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { count, error } = await supa.from("crm_objects").select("id", { count: "exact", head: true }).gte("published_at", since);
  if (error) return HOUR_LIMIT;
  return Math.max(0, HOUR_LIMIT - (count || 0));
}

// ── Поля объекта → поля объявления ────────────────────────────────────────────────────────────
const TYPE_RU = { apartment: "Квартира", studio: "Студия", house: "Дом", commercial: "Коммерция", other: "Квартира" };
export function parseRooms(obj) {
  const s = String(obj.rooms || "").toLowerCase();
  if (obj.type === "studio" || /студ|studio|სტუდ/.test(s)) return { rooms: 0, studio: true };
  let m = s.match(/(\d+)\s*\+\s*\d/);            // «2+1» = 2 спальни + гостиная = rooms 2 (как в каталоге и у Tati)
  if (m) return { rooms: Number(m[1]), studio: false };
  m = s.match(/\d+/);
  return { rooms: m ? Math.min(20, Number(m[0])) : 0, studio: false };
}
export function dealOf(obj) {
  if (["rent", "sale", "daily"].includes(obj.deal)) return obj.deal;
  if (String(obj.term || "").trim()) return "rent";
  const p = Number(obj.price) || 0;
  if (!p) return null;
  return obj.currency === "GEL" ? (p <= 27000 ? "rent" : "sale") : (p <= 10000 ? "rent" : "sale");
}
const fmtPrice = (num, cur) => (cur === "GEL" ? "₾" : "$") + String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
// Удобства из заметок объекта: только названия из единого списка (lib/amenities.js), фразы с отрицанием пропускаем.
export function amenitiesFromNotes(text) {
  const out = [];
  for (const raw of String(text || "").split(/[,.;:\n()]+/)) {
    const ph = raw.trim();
    if (ph.length < 3 || ph.length > 60) continue;
    if (/(^|\s)(нет|без|не|no|not|without)\s/i.test(" " + ph) && !/без ремонта/i.test(ph)) continue;
    if (/\d\s*(евро|eur|€)/i.test(ph)) continue;                       // «500 евро» это не ремонт
    const a = canonAmenity(ph);
    if (!AMENITIES.includes(a)) continue;
    if (a === "Ремонт «евро»" && !/ремонт|renovat|რემონტ/i.test(ph)) continue;
    if (!out.includes(a)) out.push(a);
  }
  return out;
}
export function confirmedDays(obj, now = Date.now()) {
  const ts = Date.parse(obj?.confirmed_at || "");
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.floor((now - ts) / DAY));
}
export const isConfirmed = (obj, now = Date.now()) => { const d = confirmedDays(obj, now); return d != null && d <= CONFIRM_DAYS; };
const objPhotos = (obj) => (Array.isArray(obj?.photos) ? obj.photos : []).filter((p) => p && typeof p.url === "string" && p.url);
const hasUrl = (v) => /^https:\/\//i.test(String(v || ""));

// Что мешает выложить (без обращения к сети). Пусто = можно.
export function blockers(obj, { force = false } = {}) {
  const b = [];
  if (!("confirmed_at" in (obj || {}))) return ["sql_needed"];
  if (["rented", "sold"].includes(obj.status)) b.push("status");
  if (!String(obj.address || "").trim()) b.push("no_address");
  if (!(Number(obj.price) > 0)) b.push("no_price");
  if (obj.currency && !["USD", "GEL"].includes(obj.currency)) b.push("currency");
  if (!dealOf(obj)) b.push("no_deal");
  if (!force && !isConfirmed(obj)) b.push("not_confirmed");
  if (obj.photo_note === "wm") b.push("wm");
  if (!objPhotos(obj).length && !hasUrl(obj.url_myhome) && !hasUrl(obj.url_korter)) b.push("no_photos");
  return b;
}

// ── Фото по ссылке myhome.ge / korter.ge ──────────────────────────────────────────────────────
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
async function getText(url, headers = {}, ms = 12000) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ru,en;q=0.8", ...headers }, signal: AbortSignal.timeout(ms), cache: "no-store", redirect: "follow" });
  if (!r.ok) throw new Error("http_" + r.status);
  return r.text();
}
// Разрешённые адреса картинок (защита от запросов на посторонние и внутренние адреса).
export function imgUrlOk(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (x.protocol !== "https:" || x.username || x.port) return false;
  const h = x.hostname.toLowerCase();
  if (h === "static-api-statements.tnet.ge" || h === "static.my.ge") return /\.(jpe?g|png|webp)$/i.test(x.pathname);
  if (h === "static.tnet.ge") return /^\/myhome\/photos\/[\w/]+\.(jpe?g|png|webp)$/i.test(x.pathname); // старые объявления myhome (T-16, 29.11)
  if (h === "storage.googleapis.com") return /^\/bd-ge-01\/realty\/\d+x\d+\/\d+\.(jpe?g|png|webp)$/i.test(x.pathname);
  return false;
}
function findStatement(o, depth = 0) {
  if (!o || typeof o !== "object" || depth > 9) return null;
  if (o.statement && typeof o.statement === "object" && Array.isArray(o.statement.images)) return o.statement;
  for (const k of Object.keys(o)) { const f = findStatement(o[k], depth + 1); if (f) return f; }
  return null;
}
async function myhomeData(url) {
  const m = String(url).match(/^https:\/\/(?:www\.)?myhome\.ge\/[^?#]*?(\d{6,10})\/?(?:[?#].*)?$/i);
  if (!m) return { error: "bad_url" };
  const id = m[1];
  let st = null, err = "";
  try {
    const html = await getText(`https://www.myhome.ge/ru/pr/${id}/`);
    const nd = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (nd) st = findStatement(JSON.parse(nd[1]));
    if (!st) err = "no_data";
  } catch (e) { err = String(e?.message || e).slice(0, 60); }
  if (!st) {
    try {
      const j = JSON.parse(await getText(`https://api-statements.tnet.ge/v1/statements/${id}`, { "X-Website-Key": "myhome", locale: "ru", Accept: "application/json" }));
      st = findStatement(j) || (j?.data?.statement ?? null);
    } catch (e) { err = err || String(e?.message || e).slice(0, 60); }
  }
  if (!st) return { error: "myhome_" + (err || "no_data") };
  const urls = (st.images || []).map((i) => i && (i.large || i.thumb)).filter((u) => typeof u === "string" && imgUrlOk(u));
  return { urls, lat: Number(st.lat), lng: Number(st.lng), active: st.is_active !== false };
}
async function korterData(url) {
  if (!/^https:\/\/(?:www\.)?korter\.ge\//i.test(String(url))) return { error: "bad_url" };
  try {
    const html = await getText(url);
    const at = html.indexOf('"layoutLandingStore"');
    const i = at < 0 ? -1 : html.indexOf('"images":[', at);
    if (i < 0) return { error: "korter_no_data" };
    let d = 0, j = i + 9, s = false, e = false;
    for (; j < html.length && j < i + 200000; j++) {
      const c = html[j];
      if (s) { if (e) e = false; else if (c === "\\") e = true; else if (c === '"') s = false; }
      else if (c === '"') s = true; else if (c === "[") d++; else if (c === "]") { d--; if (d === 0) break; }
    }
    const arr = JSON.parse(html.slice(i + 9, j + 1));
    const urls = arr.map((x) => x?.mediaSrc?.default?.x1 || x?.mediaSrc?.default?.x2).filter((u) => typeof u === "string" && imgUrlOk(u));
    return { urls };
  } catch (e) { return { error: "korter_" + String(e?.message || e).slice(0, 60) }; }
}
function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}
export { sniff as sniffImage };
// Сохранить картинку из буфера: проверка формата, WebP в R2, SHA-256 оригинала (для поиска дублей).
export async function storeCrmPhoto(buf, src) {
  if (!buf || buf.length > 12 * 1024 * 1024) return null;
  const kind = sniff(buf);
  if (!kind) return null;
  const saved = await storePhoto(buf, kind);
  if (!saved) return null;
  return { url: saved.url, ...(saved.thumb ? { thumb: saved.thumb } : {}), hash: crypto.createHash("sha256").update(buf).digest("hex"), src };
}
async function downloadImage(url) {
  if (!imgUrlOk(url)) return null;
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000), cache: "no-store" });
    if (!r.ok || !imgUrlOk(r.url || url)) return null;
    if (Number(r.headers.get("content-length") || 0) > 12 * 1024 * 1024) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}
// Скачать фото объекта по его ссылкам (или по списку адресов картинок от агента) и дописать в crm_objects.photos.
// Возвращает { ok, photos, added, error?, lat?, lng? }.
export async function importPhotos(obj, { urls = null } = {}) {
  const have = objPhotos(obj);
  let list = Array.isArray(urls) ? urls.filter(imgUrlOk) : null;
  let meta = {};
  if (!list) {
    list = [];
    const errs = [];
    for (const [k, fn] of [["url_myhome", myhomeData], ["url_korter", korterData]]) {
      if (!hasUrl(obj[k])) continue;
      const d = await fn(obj[k]);
      if (d.error) { errs.push(d.error); continue; }
      if (d.active === false) errs.push("source_inactive");
      if (isValidCoord(d.lat, d.lng)) meta = { lat: d.lat, lng: d.lng };
      list.push(...d.urls);
      if (list.length) break;
    }
    if (!list.length) return { ok: false, photos: have, added: 0, error: errs[0] || "no_source" };
  }
  list = [...new Set(list)].slice(0, Math.max(0, MAX_PHOTOS - have.length));
  const haveHash = new Set(have.map((p) => p.hash).filter(Boolean));
  const added = [];
  for (let i = 0; i < list.length; i += 3) {
    const part = await Promise.all(list.slice(i, i + 3).map(async (u) => {
      const buf = await downloadImage(u);
      if (!buf) return null;
      const h = crypto.createHash("sha256").update(buf).digest("hex");
      if (haveHash.has(h)) return null;
      haveHash.add(h);
      return storeCrmPhoto(buf, new URL(u).hostname);
    }));
    added.push(...part.filter(Boolean));
  }
  if (!added.length) return { ok: false, photos: have, added: 0, error: "download_failed", ...meta };
  const photos = [...have, ...added].slice(0, MAX_PHOTOS);
  const patch = { photos, photo_note: null, updated_at: new Date().toISOString() };
  if (meta.lat && !isValidCoord(obj.lat, obj.lng)) Object.assign(patch, meta);
  const { error } = await supa.from("crm_objects").update(patch).eq("id", obj.id);
  if (error) return { ok: false, photos: have, added: 0, error: noColumn(error) ? "sql_needed" : "db" };
  Object.assign(obj, patch);
  return { ok: true, photos, added: added.length, ...meta };
}
// Проверка чужого водяного знака по всем фото (пачками по 5, как photoVerdict). ok | wm | check_failed | nsfw.
export async function checkPhotos(photos) {
  const urls = photos.map((p) => p.url).slice(0, MAX_PHOTOS);
  const chunks = [];
  for (let i = 0; i < urls.length; i += 5) chunks.push(urls.slice(i, i + 5));
  const res = (await Promise.all(chunks.map((c) => photoVerdict(c).catch(() => ["ai_error"])))).flat();
  if (res.includes("nsfw")) return "nsfw";
  if (res.includes("foreign_wm")) return "wm";
  if (res.includes("ai_error")) return "check_failed";
  return "ok";
}

// ── Описание RU / EN / KA: только факты из полей объекта ──────────────────────────────────────
const T = {
  ru: { type: { "Квартира": "Квартира", "Студия": "Студия", "Дом": "Дом", "Коммерция": "Коммерческое помещение" }, rooms: (n) => `${n}+1`, floor: "этаж", cx: "ЖК", addr: "Адрес", has: "Есть", rent: "Аренда", sale: "Цена", daily: "Посуточно", mo: "в месяц", day: "в сутки", term: "срок", free: "Свободна с", tail: "Объект от собственника, показ организует Baylux." },
  en: { type: { "Квартира": "Apartment", "Студия": "Studio", "Дом": "House", "Коммерция": "Commercial space" }, rooms: (n) => `${n}+1`, floor: "floor", cx: "complex", addr: "Address", has: "Includes", rent: "Rent", sale: "Price", daily: "Daily rent", mo: "per month", day: "per day", term: "term", free: "Available from", tail: "Listed by the owner, viewings are arranged by Baylux." },
  ka: { type: { "Квартира": "ბინა", "Студия": "სტუდიო", "Дом": "სახლი", "Коммерция": "კომერციული ფართი" }, rooms: (n) => `${n}+1`, floor: "სართული", cx: "კომპლექსი", addr: "მისამართი", has: "აქვს", rent: "ქირა", sale: "ფასი", daily: "დღიურად", mo: "თვეში", day: "დღეში", term: "ვადა", free: "თავისუფალია", tail: "ობიექტი მესაკუთრისგანაა, ჩვენებას აწყობს Baylux." },
};
const dmy = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; };
export function templateDesc(f, lang) {
  const L = T[lang] || T.ru;
  const head = [L.type[f.type] || L.type["Квартира"], f.rooms > 0 ? L.rooms(f.rooms) : "", f.area ? `${f.area} м²` : "", f.floor ? `${L.floor} ${f.floor}` : "", f.complex ? `${L.cx} ${f.complex}` : ""].filter(Boolean).join(", ");
  const parts = [head + "."];
  if (lang === "ru") parts.push(`${L.addr}: ${f.address}, ${f.city}.`); else parts.push(`${L.addr}: ${cityLabel(lang, f.city) || f.city}.`);
  if (f.condition) { const c = condName(lang, f.condition); if (c) parts.push(c.charAt(0).toUpperCase() + c.slice(1) + "."); }
  if (f.amenities.length) parts.push(`${L.has}: ${f.amenities.map((a) => String(amenLabel(lang, a) || a).toLowerCase()).join(", ")}.`);
  if (f.deal === "sale") parts.push(`${L.sale} ${f.price}.`);
  else parts.push(`${f.deal === "daily" ? L.daily : L.rent} ${f.price} ${f.deal === "daily" ? L.day : L.mo}${lang === "ru" && f.term ? `, ${L.term}: ${f.term}` : ""}.`);
  if (f.free) parts.push(`${L.free} ${f.free}.`);
  parts.push(L.tail);
  return parts.join(" ");
}
const DESC_SYSTEM = `You write short real-estate listing descriptions for Baylux Home (Batumi, Georgia).
Input: one JSON object with facts about a property. Output: ONE JSON object only, no prose, no markdown:
{"ru": "...", "en": "...", "ka": "..."}
Rules: 2 to 4 plain sentences per language (Russian, English, Georgian), 250 to 500 characters each.
Use ONLY the facts given. Never invent furniture, views, distance to the sea, renovation, year or anything not in the input.
No phone numbers, names of people, links, hashtags, emojis, exclamation marks. Never use the long dash character; use commas or periods.
Mention: type and rooms (format N+1 means N bedrooms plus a living room), area, floor, complex if given, address, condition if given,
amenities if given, price with period for rent, lease term if given, "available from" date if given.
Last sentence in each language: the property is listed by the owner and viewings are arranged by Baylux.`;
const badDesc = (s) => typeof s !== "string" || s.length < 60 || s.length > 900 || /\d{7,}|@|https?:|www\.|t\.me/i.test(s);
export async function makeDescriptions(f) {
  const out = { ru: templateDesc(f, "ru"), en: templateDesc(f, "en"), ka: templateDesc(f, "ka"), by: "template" };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return out;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(20000),
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: process.env.HAIKU_LISTING_MODEL || "claude-haiku-5-5", max_tokens: 1200, system: DESC_SYSTEM,
        messages: [{ role: "user", content: JSON.stringify({ deal: f.deal, type: f.type, rooms: f.rooms > 0 ? `${f.rooms}+1` : "studio or not stated", area_m2: f.area || null, floor: f.floor || null, complex: f.complex || null, address: f.address, city: f.city, condition: f.condition ? condName("en", f.condition) : null, amenities: f.amenities.map((a) => amenLabel("en", a) || a), price: f.price, price_period: f.deal === "rent" ? "per month" : f.deal === "daily" ? "per day" : null, lease_term: f.term || null, available_from: f.free || null }) }] }),
    });
    if (!r.ok) return out;
    const j = await r.json();
    const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    const m = text.match(/\{[\s\S]*\}/);
    const d = m ? JSON.parse(m[0]) : null;
    if (!d || ["ru", "en", "ka"].some((l) => badDesc(d[l]))) return out;
    const clean = (s) => s.replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim();
    return { ru: clean(d.ru), en: clean(d.en), ka: clean(d.ka), by: "haiku" };
  } catch { return out; }
}

// ── Выкладка ──────────────────────────────────────────────────────────────────────────────────
export const listingUrl = (row) => `${SITE_URL}/property/${slugify(`${row.building_name}-${row.type || ""}-${row.price || ""}`)}`;
// Живые объявления того же объекта, поданные людьми (не парсинг): те же фото или адрес + комнаты + площадь ±1.
async function findDuplicates(row, excludeId) {
  const ids = new Set();
  try {
    const hashes = (row.photo_hashes || []).filter(Boolean);
    if (hashes.length) {
      let q = supa.from("listings").select("id,batch_id,source_url").overlaps("photo_hashes", hashes).in("status", ["approved", "pending"]).limit(10);
      if (excludeId) q = q.neq("id", excludeId);
      ((await q).data || []).filter((d) => !d.batch_id && !d.source_url).forEach((d) => ids.add(d.id));
    }
    if (row.building_name && row.area > 0) {
      let q = supa.from("listings").select("id,batch_id,source_url").ilike("building_name", String(row.building_name).trim().replace(/[%_]/g, ""))
        .gte("area", row.area - 1).lte("area", row.area + 1).eq("rooms", row.rooms).eq("deal", row.deal).in("status", ["approved", "pending"]).limit(10);
      if (excludeId) q = q.neq("id", excludeId);
      ((await q).data || []).filter((d) => !d.batch_id && !d.source_url).forEach((d) => ids.add(d.id));
    }
  } catch (e) { console.error("crm dup:", e?.message); }
  return [...ids];
}
// Публичная часть ответа об объекте: без контактов собственника.
const pub = (o) => ({ id: o.id, address: o.address, complex: o.complex || "", status: o.status, vykladka: o.vykladka || "", listing_id: o.listing_id || "", photos: objPhotos(o).length, photo_note: o.photo_note || "", confirmed_at: o.confirmed_at || null });

// Выложить (или обновить) один объект. opts: { level, who, force, dry, photoUrls, origin, cookie }.
// force (выложить без свежего подтверждения, дубль) принимается только от главного админа.
export async function publishCrmObject(id, opts = {}) {
  const force = opts.force === true && opts.level === "super";
  if (!isUuid(id)) return { ok: false, id, reason: "bad_id" };
  const { data: obj, error } = await supa.from("crm_objects").select("*").eq("id", id).maybeSingle();
  if (error) return { ok: false, id, reason: "db" };
  if (!obj) return { ok: false, id, reason: "not_found" };
  // Объект сейчас выкладывает cron (vykladka = publishing, захват не старше 15 минут): второй запуск не начинаем,
  // иначе получились бы два объявления и два поста в канале. Сам cron передаёт claimed: true.
  if (obj.vykladka === "publishing" && !opts.claimed && Date.now() - Date.parse(obj.updated_at || 0) < 15 * 60e3) return { ok: false, id, reason: "busy", object: pub(obj) };
  let blk = blockers(obj, { force });
  if (blk.length) return { ok: false, id, reason: blk[0], blockers: blk, object: pub(obj) };
  if (opts.dry) return { ok: true, id, dry: true, would: obj.listing_id ? "update" : "create", need_photos_from_link: !objPhotos(obj).length, object: pub(obj) };

  // 1. Фото: свои из карточки, иначе по ссылке.
  if (!objPhotos(obj).length || Array.isArray(opts.photoUrls)) {
    const imp = await importPhotos(obj, { urls: Array.isArray(opts.photoUrls) ? opts.photoUrls : null });
    if (!objPhotos(obj).length) return { ok: false, id, reason: imp.error === "sql_needed" ? "sql_needed" : "no_photos", detail: imp.error || "", object: pub(obj) };
  }
  const photos = objPhotos(obj);
  // 2. Чужой водяной знак: проверяем один раз, результат помним в photo_note (сбрасывается при смене фото).
  if (obj.photo_note !== "ok") {
    const v = await checkPhotos(photos);
    if (v !== "ok" && !(v === "check_failed" && force)) {
      const note = v === "wm" ? "wm" : v;
      await supa.from("crm_objects").update({ photo_note: note, updated_at: new Date().toISOString() }).eq("id", id);
      obj.photo_note = note;
      return { ok: false, id, reason: v === "wm" ? "wm" : v === "nsfw" ? "bad_photos" : "photo_check", object: pub(obj) };
    }
    if (v === "ok") { await supa.from("crm_objects").update({ photo_note: "ok" }).eq("id", id); obj.photo_note = "ok"; }
  }

  // 3. Поля объявления.
  const deal = dealOf(obj);
  const { rooms, studio } = parseRooms(obj);
  const type = studio ? "Студия" : (TYPE_RU[obj.type] || "Квартира");
  const currency = obj.currency === "GEL" ? "GEL" : "USD";
  const priceNum = Math.round(Number(obj.price));
  const price = fmtPrice(priceNum, currency);
  const city = String(obj.city || "").trim() || "Батуми";
  const address = String(obj.address).trim().slice(0, 160);
  const complex = String(obj.complex || "").trim();
  const notes = String(obj.notes || "");
  const amenities = amenitiesFromNotes(notes);
  const condition = detectCondition([notes, complex].join(" "));
  const area = Math.round(Number(obj.area) || 0);
  const today = new Date().toISOString().slice(0, 10);
  const free = obj.svobodna_s && String(obj.svobodna_s) > today ? dmy(obj.svobodna_s) : "";
  const facts = { deal, type, rooms, area, floor: String(obj.floor || "").trim(), complex, address, city, condition, amenities, price, term: String(obj.term || "").trim(), free };
  const desc = await makeDescriptions(facts);
  if (textVerdict(desc.ru, address, complex).length) return { ok: false, id, reason: "bad_text", object: pub(obj) };

  let geo = assessCoords({ lat: obj.lat, lng: obj.lng, district: city });
  if (!geo.ok) { try { const g = await geocodeInCity(address, city); if (g) geo = assessCoords({ lat: g.lat, lng: g.lng, district: city }); } catch { /* без точки */ } }

  let owner = null;
  if (obj.owner_id) { try { owner = (await supa.from("crm_owners").select("name, phone").eq("id", obj.owner_id).maybeSingle()).data; } catch { /* без собственника */ } }

  const nowIso = new Date().toISOString();
  const row = {
    status: "approved", lang: "ru", about: desc.ru, desc_ru: desc.ru, desc_en: desc.en, desc_ka: desc.ka,
    building_name: address, name_ru: address,
    kind: complex ? "complex" : "house", district: city,
    lat: geo.ok ? geo.lat : null, lng: geo.ok ? geo.lng : null,
    deal, type, rooms, area, floor: facts.floor || "—", complex,
    amenities: amenities.join(", "), condition, no_commission: false,
    seller_type: "owner", managed_by_baylux: false,
    price, currency, price_num: priceNum, per: perFor(deal),
    photos: photos.map((p) => p.url).slice(0, MAX_PHOTOS), photo_hashes: photos.map((p) => p.hash).filter(Boolean).slice(0, MAX_PHOTOS),
    owner_email: ADMIN_EMAILS[0], tg_user_id: null, tg_username: "",
    contact: "+" + PHONE, phone: "+" + PHONE,                     // публично только номер компании
    owner_name: owner?.name ? String(owner.name).slice(0, 120) : null,   // служебные поля, в выдачу не попадают
    owner_phone: owner?.phone ? String(owner.phone).slice(0, 60) : null,
    source_ref: "crm:" + id,
  };
  const actual = { actual_answer: "yes", actual_answered_at: obj.confirmed_at || nowIso, available_from: null };

  // 4. Запись: обновляем своё объявление, если оно уже есть; иначе новое. Повторное нажатие дублей не делает.
  let existing = null;
  if (obj.listing_id) existing = (await supa.from("listings").select("id,status,source_ref").eq("id", obj.listing_id).maybeSingle()).data || null;
  if (!existing) existing = (await supa.from("listings").select("id,status,source_ref").eq("source_ref", "crm:" + id).limit(1).maybeSingle()).data || null;
  if (!force) {
    const dups = await findDuplicates(row, existing?.id);
    if (dups.length) return { ok: false, id, reason: "dup", duplicates: dups, object: pub(obj) };
  }
  if (!existing && (await hourLeft()) <= 0) return { ok: false, id, reason: "limit", object: pub(obj) };
  let lid = existing?.id || null, mode = existing ? "updated" : "created";
  if (existing) {
    const { name_ru, ...upd } = row;                                // переводы адреса не трогаем, если адрес не менялся
    let r = await supa.from("listings").update({ ...upd, ...actual }).eq("id", lid).select("id").maybeSingle();
    if (r.error && noColumn(r.error)) r = await supa.from("listings").update(upd).eq("id", lid).select("id").maybeSingle();
    if (r.error || !r.data) return { ok: false, id, reason: "db", object: pub(obj) };
  } else {
    let r = await supa.from("listings").insert({ ...row, ...actual }).select("id").single();
    if (r.error && noColumn(r.error)) r = await supa.from("listings").insert(row).select("id").single();
    if (r.error || !r.data) { console.error("crm publish insert:", r.error?.message); return { ok: false, id, reason: "db", object: pub(obj) }; }
    lid = r.data.id;
  }
  const patch = { listing_id: String(lid), vykladka: "published", published_at: nowIso, updated_at: nowIso };
  await supa.from("crm_objects").update(patch).eq("id", id);
  Object.assign(obj, patch);
  // 5. Как кнопка «Опубликовать»: переводы названия, пост в канал (один раз), снятие копий с парсинга, сброс кэша.
  try { await publishApproved(lid); } catch (e) { console.error("crm publishApproved:", e?.message); }
  // 6. Привязка к дому (geo-snap) от имени вошедшего главного админа; у агента по токену этот шаг делает следующий вызов из админки.
  let snap = "skipped";
  if (opts.cookie && opts.origin && row.lat != null) {
    try {
      const r = await fetch(`${opts.origin}/api/admin/geo-snap?ids=${encodeURIComponent(lid)}&apply=1`, { headers: { cookie: opts.cookie }, signal: AbortSignal.timeout(25000), cache: "no-store" });
      const j = await r.json().catch(() => null);
      snap = j?.ok ? (j.results?.[0]?.rough === false ? "linked" : "rough") : "failed";
    } catch { snap = "failed"; }
  }
  return { ok: true, id, mode, listing_id: lid, url: listingUrl(row), photos: row.photos.length, has_point: row.lat != null, snap, desc_by: desc.by, object: pub(obj), row: obj };
}

// Удалить пост объявления из Telegram-канала и очистить tg_post_id (уточнение Дмитрия 29.11 04:55: снятие удаляет пост).
// Возвращает число удалённых сообщений. Если Telegram не ответил, tg_post_id остаётся: следующий обход cron повторит.
async function deleteChannelPosts(listingId, post) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const ch = post?.tg_channel || process.env.TELEGRAM_CHANNEL || "";
  if (!post?.tg_post_id || !ch || !token) return 0;
  let n = 0, net = false;
  for (const mid of String(post.tg_post_id).split(",")) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: ch, message_id: Number(mid) }), signal: AbortSignal.timeout(8000) });
      const j = await r.json().catch(() => null);
      if (j?.ok) n++;
    } catch { net = true; }
  }
  if (!net) { try { await supa.from("listings").update({ tg_post_id: null }).eq("id", listingId); } catch { /* останется до следующего обхода */ } }
  return n;
}

// ── Снятие (не удаление) ──────────────────────────────────────────────────────────────────────
// kind: rented | sold | off. Для «сдана» дата освобождения (svobodna_s) уходит в listings.available_from:
// она видна в календаре «Освобождение квартир» и по ней приходит напоминание.
export async function unpublishCrmObject(obj, kind) {
  if (!obj?.listing_id) return { ok: true, n: 0 };
  const nowIso = new Date().toISOString();
  const upd = { status: "rejected", actual_answer: kind === "off" ? "off" : kind, actual_answered_at: nowIso };
  if (kind === "rented") { upd.available_from = obj.svobodna_s || null; upd.avail_reminded_at = null; }
  // Пост в канале: запоминаем до снятия, удаляем после (как «Сдана / продана» в кабинете, api/my-listing).
  let post = null;
  try { post = (await supa.from("listings").select("tg_post_id, tg_channel").eq("id", obj.listing_id).maybeSingle()).data; } catch { /* без поста */ }
  let r = await supa.from("listings").update(upd).eq("id", obj.listing_id).eq("status", "approved").select("id");
  if (r.error) r = await supa.from("listings").update({ status: "rejected" }).eq("id", obj.listing_id).eq("status", "approved").select("id");
  if (r.error) return { ok: false, n: 0 };
  const n = (r.data || []).length;
  const posts = await deleteChannelPosts(obj.listing_id, post);
  if (n) {
    await supa.from("crm_objects").update({ vykladka: "removed", updated_at: nowIso }).eq("id", obj.id);
    try { revalidateListings(); } catch { /* кэш обновится сам */ }
  }
  return { ok: true, n, posts };
}
// После правки объекта в CRM: «сдана / продана» или выкладка «снять» → объявление снимается само;
// у сданного объекта изменилась дата освобождения → обновляем её в снятом объявлении.
export async function syncListingAfterCrmEdit(obj) {
  if (!obj?.listing_id) return null;
  try {
    if (obj.status === "rented" || obj.status === "sold") {
      const u = await unpublishCrmObject(obj, obj.status);
      if (obj.status === "rented" && !u.n) await supa.from("listings").update({ available_from: obj.svobodna_s || null, avail_reminded_at: null }).eq("id", obj.listing_id).eq("actual_answer", "rented");
      return u.n ? "unpublished" : null;
    }
    if (obj.vykladka === "remove") { const u = await unpublishCrmObject(obj, "off"); return u.n ? "unpublished" : null; }
  } catch (e) { console.error("crm sync listing:", e?.message); }
  return null;
}

// ── Сухой подсчёт ─────────────────────────────────────────────────────────────────────────────
export async function dryReport() {
  const rows = await fetchAll("crm_objects", "*", (q) => q.order("updated_at", { ascending: false }), 5);
  const sql = !rows.length || "confirmed_at" in rows[0];
  const items = rows.map((o) => ({ ...pub(o), price: o.price, currency: o.currency, deal: dealOf(o), has_link: hasUrl(o.url_myhome) || hasUrl(o.url_korter), confirmed_days: confirmedDays(o), blockers: blockers(o) }));
  const c = (f) => items.filter(f).length;
  return {
    ok: true, sql_052: sql, total: rows.length,
    with_link: c((i) => i.has_link), with_photos: c((i) => i.photos > 0), ready: c((i) => i.vykladka === "ready"), published: c((i) => i.vykladka === "published"),
    confirmed_7d: c((i) => i.confirmed_days != null && i.confirmed_days <= CONFIRM_DAYS), can_publish: c((i) => !i.blockers.length && i.vykladka !== "published"),
    need_own_photos: c((i) => i.photo_note === "wm"), items,
  };
}

// ── Импорт из Штаба (агенты): собственник + объект по внешнему id, без дублей ─────────────────
// item: { ext_id, owner: { name, phone, contact, channel, lang, commission_written, notes }, object: { ...поля объекта } }.
export async function importCrmItem(item, who, cleanOwner, cleanObject) {
  const ext = String(item?.ext_id || "").trim().slice(0, 120);
  if (!/^[A-Za-z0-9_.:@+~-]{3,120}$/.test(ext)) return { ok: false, ext_id: ext, reason: "bad_ext_id" };
  const nowIso = new Date().toISOString();
  let ownerId = null;
  if (item.owner && typeof item.owner === "object") {
    const { patch, error: field } = cleanOwner(item.owner);
    if (field) return { ok: false, ext_id: ext, reason: "bad_field", field: "owner." + field };
    let ex = (await supa.from("crm_owners").select("id").eq("ext_id", ext).limit(1).maybeSingle());
    if (ex.error) return { ok: false, ext_id: ext, reason: noColumn(ex.error) ? "sql_needed" : "db" };
    if (!ex.data && patch.phone) ex = await supa.from("crm_owners").select("id").eq("phone", patch.phone).limit(1).maybeSingle();
    if (!ex.data && !patch.name) return { ok: false, ext_id: ext, reason: "bad_field", field: "owner.name" };
    const r = ex.data
      ? await supa.from("crm_owners").update({ ...patch, ext_id: ext, updated_at: nowIso }).eq("id", ex.data.id).select("id").maybeSingle()
      : await supa.from("crm_owners").insert({ ...patch, ext_id: ext, created_by: who, updated_at: nowIso }).select("id").maybeSingle();
    if (r.error || !r.data) return { ok: false, ext_id: ext, reason: "db" };
    ownerId = r.data.id;
  }
  const { patch, error: field } = cleanObject(item.object || {});
  if (field) return { ok: false, ext_id: ext, reason: "bad_field", field };
  delete patch.listing_id; delete patch.owner_id;                 // связь с объявлением ставит только выкладка
  if (ownerId) patch.owner_id = ownerId;
  const ex = await supa.from("crm_objects").select("id").eq("ext_id", ext).limit(1).maybeSingle();
  if (ex.error) return { ok: false, ext_id: ext, reason: noColumn(ex.error) ? "sql_needed" : "db" };
  if (!ex.data && !patch.address) return { ok: false, ext_id: ext, reason: "bad_field", field: "address" };
  if (!ex.data) {                                                  // новый объект: разобрать имя и заметки Штаба в пустые поля (Дмитрий 29.11 14:12)
    const { patch: pp } = parseObject(patch, item.owner && typeof item.owner === "object" ? item.owner : null);
    for (const [k, v] of Object.entries(pp)) if (k === "address" || patch[k] == null || patch[k] === "") patch[k] = v;
  }
  const r = ex.data
    ? await supa.from("crm_objects").update({ ...patch, updated_at: nowIso }).eq("id", ex.data.id).select("*").maybeSingle()
    : await supa.from("crm_objects").insert({ ...patch, ext_id: ext, created_by: who, updated_at: nowIso }).select("*").maybeSingle();
  if (r.error || !r.data) return { ok: false, ext_id: ext, reason: noColumn(r.error) ? "sql_needed" : "db" };
  return { ok: true, ext_id: ext, mode: ex.data ? "updated" : "created", crm_id: r.data.id, object: pub(r.data) };
}
