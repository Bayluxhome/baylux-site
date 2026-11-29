// Функции агрегатора (T-20261129-08): «Проверено Baylux», оценка цены, похожие объекты, область на карте.
// Чистый модуль: на вход публичная выдача (getAllUnits) и курс, наружу только числа и ссылки на те же объекты.
// В базу ничего не пишет и таблиц не требует: всё считается из снимка каталога (он живёт 5 минут, см. data/source.js),
// индекс по домам и районам строится один раз на снимок (WeakMap по массиву объявлений).
import { DISTRICTS, inPolygon } from "../data/districts.js";
import { unitCat } from "../data/data.js";
import { verifiedDays } from "./verified.js";

export { VERIFY_DAYS, verifiedDays } from "./verified.js";

// ── Общее ──
const priceVal = (u) => u.priceNum || (parseInt(String(u.price || "").replace(/[^\d]/g, ""), 10) || 0);
export function priceUsd(u, rate = 2.7) {
  const v = priceVal(u);
  if (!v) return 0;
  return u.currency === "GEL" ? v / (rate || 2.7) : v;
}
// Комнаты: студия = 0, не указано = null (такое объявление в сравнении по комнатам не участвует).
const roomsOf = (u) => (u.type === "Студия" ? 0 : u.rooms > 0 ? Number(u.rooms) : null);
const ok = (la, ln) => typeof la === "number" && typeof ln === "number" && Number.isFinite(la) && Number.isFinite(ln);
export function pointOf(u) {
  if (ok(u.lat, u.lng)) return { lat: u.lat, lng: u.lng };
  const b = u.building || {};
  return ok(b.lat, b.lng) ? { lat: b.lat, lng: b.lng } : null;
}
function distM(a, b) {
  const R = 6371000, k = Math.PI / 180;
  const dLat = (b.lat - a.lat) * k, dLng = (b.lng - a.lng) * k;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const normCx = (s) => String(s || "").toLowerCase().replace(/^\s*(жк|ж\.к\.|жилой комплекс|residential complex|complex)\s+/i, "").replace(/[^a-zа-яё0-9ა-ჿ]+/gi, "");
const cxKeyOf = (u) => { const c = normCx(u.complex || u.building?.complex); return c.length >= 3 ? (u.building?.district || "") + "|" + c : ""; };
export function zoneOfPoint(p) {
  if (!p) return "";
  for (const z of DISTRICTS) if (inPolygon(p.lat, p.lng, z.p)) return z.key;
  return "";
}

const IDX = new WeakMap();
function indexOf(units) {
  let ix = IDX.get(units);
  if (ix) return ix;
  ix = { byB: new Map(), byCx: new Map(), byZone: new Map(), zone: new Map() };
  const push = (m, k, u) => { if (!k) return; const a = m.get(k); if (a) a.push(u); else m.set(k, [u]); };
  for (const u of units) {
    push(ix.byB, u.building?.slug, u);
    push(ix.byCx, cxKeyOf(u), u);
    const z = zoneOfPoint(pointOf(u));
    ix.zone.set(u.id, z);
    push(ix.byZone, z, u);
  }
  IDX.set(units, ix);
  return ix;
}
const houseOf = (ix, u) => {
  const a = ix.byB.get(u.building?.slug) || [], c = ix.byCx.get(cxKeyOf(u)) || [];
  return c.length ? [...new Set([...a, ...c])] : a;
};
const median = (arr) => { const s = [...arr].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

// ── Оценка цены ──
// Продажа: $ за м² объекта против медианы $ за м² аналогов. Аренда: $ в месяц против медианы аренды с тем же числом комнат.
// Аналоги (T-20261129-13 п. 3): та же сделка (продажа и аренда раздельно) и категория (квартира с квартирой, дом с домом),
// комнаты ровно те же, площадь в пределах ±30% от площади объекта (без площади оценки нет).
// Сначала тот же дом или ЖК: нужно не меньше MIN_HOUSE аналогов. Иначе тот же район города (контур из
// data/districts.js): не меньше MIN_DISTRICT. Меньше → оценки нет (null), ничего не показываем.
export const MIN_HOUSE = 8, MIN_DISTRICT = 15, AREA_SPAN = 0.30;
export const MIN_ANALOGS = MIN_HOUSE;
const BAND = 0.10;
function metric(u, rate) {
  const p = priceUsd(u, rate);
  if (!p) return 0;
  if (u.deal === "sale") { const a = Number(u.area) || 0; const v = a > 0 ? p / a : 0; return v >= 150 && v <= 20000 ? v : 0; }
  if (u.deal === "rent") return p >= 80 && p <= 20000 ? p : 0;
  return 0;
}
/** → null | { level: below|in|above, pct, median, n, scope: house|district, zone, per: m2|month } */
export function priceEstimate(u, units, rate = 2.7) {
  if (!u || !Array.isArray(units)) return null;
  const m0 = metric(u, rate), r0 = roomsOf(u);
  const a0 = Number(u.area) || 0;
  if (!m0 || r0 == null || !(a0 > 0)) return null;
  const cat = unitCat(u.type);
  const ix = indexOf(units);
  const fit = (x) => {
    if (x.id === u.id || x.deal !== u.deal || unitCat(x.type) !== cat) return false;
    if (roomsOf(x) !== r0) return false;
    const ax = Number(x.area) || 0;
    return ax >= a0 * (1 - AREA_SPAN) && ax <= a0 * (1 + AREA_SPAN) && metric(x, rate) > 0;
  };
  let scope = "house", zone = "", list = houseOf(ix, u).filter(fit);
  if (list.length < MIN_HOUSE) {
    zone = ix.zone.has(u.id) ? ix.zone.get(u.id) : zoneOfPoint(pointOf(u));
    list = zone ? (ix.byZone.get(zone) || []).filter(fit) : [];
    scope = "district";
    if (list.length < MIN_DISTRICT) return null;
  }
  const med = median(list.map((x) => metric(x, rate)));
  const pct = (m0 - med) / med;
  return { level: pct <= -BAND ? "below" : pct >= BAND ? "above" : "in", pct: Math.round(pct * 100), median: Math.round(med), n: list.length, scope, zone: scope === "district" ? zone : "", per: u.deal === "sale" ? "m2" : "month" };
}

// ── Похожие объекты ──
// Та же сделка и категория, комнаты ±1, цена ±20%. Сначала тот же дом или ЖК, потом тот же район, потом круги
// 1 → 2 → 4 км от объекта, потом весь город. На каждом шаге первыми идут «Проверено», наши и собственники, затем ближе по цене.
const SIM_RADII = [1000, 2000, 4000];
export function similarUnits(u, units, rate = 2.7, n = 6, now = Date.now()) {
  if (!u || !Array.isArray(units) || !units.length) return [];
  const p0 = priceUsd(u, rate), r0 = roomsOf(u), cat = unitCat(u.type), pt = pointOf(u);
  const ix = indexOf(units);
  const fit = (x) => {
    if (x.id === u.id || x.slug === u.slug || x.deal !== u.deal || unitCat(x.type) !== cat) return false;
    const p = priceUsd(x, rate);
    if (!p || (p0 && (p < p0 * 0.8 || p > p0 * 1.2))) return false;
    if (r0 == null) return true;
    const r = roomsOf(x);
    return r != null && Math.abs(r - r0) <= 1;
  };
  const rank = (a, b) =>
    ((verifiedDays(b, now) != null) - (verifiedDays(a, now) != null)) ||
    ((b.tier || 1) - (a.tier || 1)) ||
    (Math.abs(priceUsd(a, rate) - p0) - Math.abs(priceUsd(b, rate) - p0));
  const out = [], seen = new Set();
  const take = (list) => {
    for (const x of list.filter((y) => !seen.has(y.id) && fit(y)).sort(rank)) {
      if (out.length >= n) return;
      seen.add(x.id); out.push(x);
    }
  };
  take(houseOf(ix, u));
  const zone = ix.zone.has(u.id) ? ix.zone.get(u.id) : zoneOfPoint(pt);
  if (out.length < n && zone) take(ix.byZone.get(zone) || []);
  if (out.length < n && pt) {
    const city = units.filter((x) => (x.building?.district || "") === (u.building?.district || ""));
    const dist = new Map();
    for (const x of city) { const q = pointOf(x); if (q) dist.set(x.id, distM(pt, q)); }
    for (const R of SIM_RADII) { if (out.length >= n) break; take(city.filter((x) => dist.has(x.id) && dist.get(x.id) <= R)); }
    if (out.length < n) take(city);
  } else if (out.length < n) take(units.filter((x) => (x.building?.district || "") === (u.building?.district || "")));
  return out;
}

// ── Область на карте ── разбор и проверка точки: lib/geo/area.js (общий с картой в браузере).
export { AREA_RE, parseArea, areaToString, inArea } from "./geo/area.js";
