// Очередь «Парсинг: проверка актуальности» (T-20261129-01, решение Дмитрия 29.11 01:27, правило r65).
// Старый парсинг не снимаем массово: Риелтор каждый день берёт 20 контактов с самыми старыми объявлениями
// и задаёт автору один вопрос «актуально?». Один контакт = одно сообщение по всем его объявлениям
// (дубли из разных групп схлопываются по номеру / нику). Снятие с публикации (status = rejected, НЕ удаление)
// только после ответа «сдана / продана» или через 7 дней тишины.
// Таблица parser_checks и колонка listings.parser_check: sql/051_parser_check.sql.
// Этим модулем пользуются страница /admin/parser-check, API /api/admin/parser-check и cron parser-expire.
import { fetchAll } from "@/lib/supabase";
import { OPERATOR } from "@/config";
import { cleanAddress } from "@/data/sheet";
import { getAllUnits } from "@/data/source";

export const DAY_LIMIT = 20;      // контактов в день (r65)
export const SILENCE_DAYS = 7;    // дней тишины после «Написали» → снять
export const WRITE_FROM = 10;     // писать людям можно 10:00–21:00 по Грузии (r65)
export const WRITE_TO = 21;
export const CHECK_STATUSES = ["asked", "actual_owner", "actual_agent", "partial", "gone", "silent"];

const DAY = 864e5;
const digits = (s) => String(s || "").replace(/\D/g, "");
const AGENCY = digits(OPERATOR?.phone).slice(-9);

// Номер автора → цифры с кодом страны. Мусор (меньше 9 цифр) и номер агентства контактом не считаем.
export function normPhone(raw) {
  let d = digits(raw);
  if (d.length < 9 || d.length > 15) return "";
  if (d.length === 9) d = "995" + d;
  if (AGENCY && d.endsWith(AGENCY)) return "";
  return d;
}
export function normTg(raw) {
  const m = String(raw || "").trim().match(/(?:t\.me\/|@)?([A-Za-z0-9_]{4,32})$/);
  return m ? m[1].toLowerCase() : "";
}
// Начало сегодняшнего дня по Грузии (UTC+4) в ISO.
export function dayStartGe(now = new Date()) {
  const ge = new Date(now.getTime() + 4 * 3600e3);
  return new Date(Date.UTC(ge.getUTCFullYear(), ge.getUTCMonth(), ge.getUTCDate()) - 4 * 3600e3).toISOString();
}
export const hourGe = (now = new Date()) => new Date(now.getTime() + 4 * 3600e3).getUTCHours();

// Группировка объявлений по контакту автора. rows — строки listings (парсинг, approved).
// Возвращает { groups, noContact }. Группа: { key, ids:[ключи "p:…","t:…"], phones, tgs, name, lang, oldest, listings }.
export function groupByContact(rows) {
  const parent = new Map();
  const find = (x) => { let r = x; while (parent.get(r) !== r) r = parent.get(r); let c = x; while (parent.get(c) !== r) { const n = parent.get(c); parent.set(c, r); c = n; } return r; };
  const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const keyed = [];
  let noContact = 0;
  for (const r of rows) {
    // В колонке ника иногда лежит номер, а в колонке номера ник: разбираем оба поля.
    const rawTg = String(r.owner_tg_username || "").trim();
    const rawPh = String(r.owner_phone || "").trim();
    const p = normPhone(rawPh) || (/^[+\d\s()-]+$/.test(rawTg) ? normPhone(rawTg) : "");
    const tg = /^[+\d\s()-]*$/.test(rawTg) ? (/^@?[A-Za-z_][A-Za-z0-9_]{3,31}$/.test(rawPh) ? normTg(rawPh) : "") : normTg(rawTg);
    const ks = [p && "p:" + p, tg && "t:" + tg].filter(Boolean);
    if (!ks.length) { noContact++; continue; }
    ks.forEach(add);
    if (ks.length === 2) union(ks[0], ks[1]);
    keyed.push([ks[0], r]);
  }
  const map = new Map();
  for (const [k, r] of keyed) {
    const root = find(k);
    if (!map.has(root)) map.set(root, { ids: new Set(), rows: [] });
    map.get(root).rows.push(r);
  }
  for (const k of parent.keys()) map.get(find(k))?.ids.add(k);
  const groups = [];
  for (const g of map.values()) {
    const ids = [...g.ids].sort();
    const phones = ids.filter((x) => x.startsWith("p:")).map((x) => x.slice(2));
    const tgs = ids.filter((x) => x.startsWith("t:")).map((x) => x.slice(2));
    g.rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const langs = {};
    g.rows.forEach((r) => { const l = ["ru", "en", "ka"].includes(r.lang) ? r.lang : ""; if (l) langs[l] = (langs[l] || 0) + 1; });
    groups.push({
      key: ids[0],            // "p:<меньший номер>" или "t:<ник>", если номера нет
      ids, phones, tgs,
      name: (g.rows.find((r) => String(r.owner_name || "").trim())?.owner_name || "").trim().slice(0, 120),
      lang: Object.keys(langs).sort((a, b) => langs[b] - langs[a])[0] || "ru",
      oldest: g.rows[0].created_at,
      listings: g.rows.map(listingView),
    });
  }
  groups.sort((a, b) => String(a.oldest).localeCompare(String(b.oldest)));
  return { groups, noContact };
}

function listingView(r) {
  const addr = cleanAddress(r.building_name);
  return {
    id: r.id,
    title: [addr, r.type].filter(Boolean).join(" · "),
    deal: r.deal || "", price: r.price || "", district: r.district || "",
    rooms: r.rooms ?? null, area: r.area ?? null,
    created_at: r.created_at,
    days: Math.floor((Date.now() - new Date(r.created_at).getTime()) / DAY),
    url: "", // страница на сайте: проставляет loadParserQueue (у архивных и скрытых дублей страницы нет)
    source_url: r.source_url || "",
    seller_type: r.seller_type || "",
  };
}

const COLS = "id,status,created_at,deal,type,building_name,price,district,rooms,area,lang,owner_phone,owner_tg_username,owner_name,source_url,seller_type,managed_by_baylux";
// Спарсенные опубликованные объявления (есть ссылка на исходный пост, не в управлении Baylux).
export async function loadParsedApproved() {
  const rows = await fetchAll("listings", COLS, (q) => q.eq("status", "approved").not("source_url", "is", null).neq("source_url", "").order("created_at", { ascending: true }).order("id", { ascending: true }), 12);
  return rows.filter((r) => !r.managed_by_baylux);
}
// Журнал проверок. Нет таблицы (sql/051 не выполнен) → { sql: false }.
export async function loadChecks(supa) {
  const { data, error } = await supa.from("parser_checks").select("*").order("asked_at", { ascending: false }).limit(5000);
  if (error) return { sql: false, checks: [] };
  return { sql: true, checks: data || [] };
}

// Полная картина для страницы и API.
export async function loadParserQueue(supa, now = new Date()) {
  const [rows, ck, units] = await Promise.all([loadParsedApproved(), loadChecks(supa), getAllUnits().catch(() => [])]);
  const { groups, noContact } = groupByContact(rows);
  const slugById = new Map((units || []).map((u) => [String(u.id), u.slug]));
  for (const g of groups) for (const l of g.listings) { const sl = slugById.get(String(l.id)); if (sl) l.url = "https://bayluxhome.com/property/" + sl; }
  const byKey = new Map();
  for (const c of ck.checks) for (const k of [c.contact_key, ...(Array.isArray(c.contact_ids) ? c.contact_ids : [])]) if (k && !byKey.has(k)) byKey.set(k, c);
  const start = dayStartGe(now);
  const askedToday = ck.checks.filter((c) => c.asked_at && c.asked_at >= start).length;
  const left = Math.max(0, DAY_LIMIT - askedToday);
  const fresh = [], waiting = [], answered = [];
  for (const g of groups) {
    const c = g.ids.map((k) => byKey.get(k)).find(Boolean) || null;
    if (!c) { fresh.push(g); continue; }
    const item = { ...g, check: checkView(c, now) };
    if (c.status === "asked") waiting.push(item); else answered.push(item);
  }
  // Контакты, у которых на сайте уже ничего не осталось (всё снято): показываем из журнала.
  const liveKeys = new Set(groups.flatMap((g) => g.ids));
  const closed = ck.checks.filter((c) => !liveKeys.has(c.contact_key)).map((c) => ({
    key: c.contact_key, ids: c.contact_ids || [c.contact_key], phones: c.phone ? [c.phone] : [], tgs: c.tg ? [c.tg] : [],
    name: c.name || "", lang: c.lang || "ru", oldest: null, listings: [], check: checkView(c, now),
  }));
  waiting.sort((a, b) => String(a.check.asked_at).localeCompare(String(b.check.asked_at)));
  const st = (s) => ck.checks.filter((c) => c.status === s).length;
  const h = hourGe(now);
  return {
    sql: ck.sql,
    limit: DAY_LIMIT, asked_today: askedToday, left_today: left,
    write_now: h >= WRITE_FROM && h < WRITE_TO, write_hours: `${WRITE_FROM}:00-${WRITE_TO}:00`,
    silence_days: SILENCE_DAYS,
    today: fresh.slice(0, left),
    waiting, answered, closed,
    stats: {
      parsed: rows.length, listings_with_contact: rows.length - noContact, listings_no_contact: noContact,
      contacts: groups.length, contacts_new: fresh.length,
      asked: st("asked"), actual_owner: st("actual_owner"), actual_agent: st("actual_agent"), partial: st("partial"), gone: st("gone"), silent: st("silent"),
    },
    _groups: groups,
  };
}

function checkView(c, now) {
  const asked = c.asked_at ? new Date(c.asked_at).getTime() : 0;
  return {
    status: c.status, asked_at: c.asked_at || null, asked_by: c.asked_by || "", channel: c.channel || "",
    answered_at: c.answered_at || null, rented_until: c.rented_until || null, note: c.note || "",
    removed: Array.isArray(c.removed_ids) ? c.removed_ids.length : 0,
    days_left: c.status === "asked" && asked ? Math.max(0, SILENCE_DAYS - Math.floor((now.getTime() - asked) / DAY)) : null,
  };
}

// Снятие объявлений с публикации (не удаление): как «Сдана / продана» в кабинете (api/my-listing action=off).
export async function unpublishParsed(supa, ids, kind, until, nowIso) {
  if (!ids.length) return { ok: true, n: 0 };
  const upd = { status: "rejected", actual_answer: kind, actual_answered_at: nowIso };
  if (kind === "rented") { upd.available_from = until || null; upd.avail_reminded_at = null; }
  let r = await supa.from("listings").update(upd).in("id", ids).eq("status", "approved").select("id");
  if (r.error) r = await supa.from("listings").update({ status: "rejected" }).in("id", ids).eq("status", "approved").select("id"); // нет колонок sql/043
  if (r.error) return { ok: false, n: 0 };
  return { ok: true, n: (r.data || []).length, ids: (r.data || []).map((x) => x.id) };
}

// 7 дней тишины после «Написали» → снять объявления контакта (cron parser-expire, каждую ночь).
export async function runSilenceOff(supa, now = new Date(), max = 60) {
  const edge = new Date(now.getTime() - SILENCE_DAYS * DAY).toISOString();
  const { data, error } = await supa.from("parser_checks").select("contact_key,listing_ids,removed_ids").eq("status", "asked").lt("asked_at", edge).order("asked_at", { ascending: true }).limit(max);
  if (error) return { ok: false, error: "need_sql" };
  const nowIso = now.toISOString();
  let contacts = 0, removed = 0;
  for (const c of data || []) {
    const ids = (Array.isArray(c.listing_ids) ? c.listing_ids : []).map(String).slice(0, 300);
    const u = await unpublishParsed(supa, ids, "auto_off", null, nowIso);
    if (!u.ok) continue;
    const rem = [...new Set([...(Array.isArray(c.removed_ids) ? c.removed_ids : []), ...(u.ids || [])])];
    await supa.from("parser_checks").update({ status: "silent", answered_at: nowIso, answered_by: "cron", removed_ids: rem, updated_at: nowIso }).eq("contact_key", c.contact_key).eq("status", "asked");
    contacts++; removed += u.n;
  }
  return { ok: true, contacts, removed };
}
