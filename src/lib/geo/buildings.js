// Привязка объявлений к зданию (T-20261129-02). Чистая геометрия и разбор ответа OpenStreetMap (Overpass):
// работает и на сервере (пакетная привязка), и в браузере (клик по дому на карте).
// Координаты везде [lng, lat]. Полигон = [внешнее кольцо, ...дыры], кольцо = [[lng, lat], …].
// Источник зданий: OpenStreetMap (© участники OSM, ODbL), бесплатно. Платных сервисов здесь нет.

export const SNAP_RADIUS_M = 40; // дальше 40 м от точки здание не ищем: метка остаётся как есть, флаг rough

const M_LAT = 111320; // метров в градусе широты
const mLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

// GeoJSON Polygon / MultiPolygon → список полигонов.
export function polysOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

function inRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPoly(pt, poly) {
  if (!poly || !poly.length || !inRing(pt, poly[0])) return false;
  for (let h = 1; h < poly.length; h++) if (inRing(pt, poly[h])) return false;
  return true;
}

export const pointInPolys = (pt, polys) => polys.some((p) => pointInPoly(pt, p));

// Расстояние в метрах от точки до отрезка (плоское приближение, для десятков метров точнее не нужно).
function segDistM(pt, a, b) {
  const kx = mLng(pt[1]);
  const px = 0, py = 0;
  const ax = (a[0] - pt[0]) * kx, ay = (a[1] - pt[1]) * M_LAT, bx = (b[0] - pt[0]) * kx, by = (b[1] - pt[1]) * M_LAT;
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// Расстояние до полигонов: 0, если точка внутри.
export function distToPolysM(pt, polys) {
  if (pointInPolys(pt, polys)) return 0;
  let best = Infinity;
  for (const poly of polys) for (const ring of poly) for (let i = 0; i + 1 < ring.length; i++) {
    const d = segDistM(pt, ring[i], ring[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

export function distM(a, b) {
  return Math.hypot((a[0] - b[0]) * mLng(a[1]), (a[1] - b[1]) * M_LAT);
}

function ringArea(ring) { // со знаком, в «градусах в квадрате»: нужен только для весов
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return s / 2;
}

function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
  }
  if (Math.abs(a) < 1e-14) return ring[0] ? [ring[0][0], ring[0][1]] : null;
  return [cx / (3 * a), cy / (3 * a)];
}

// Площадь в м² (внешние кольца минус дыры).
export function areaM2(polys) {
  let s = 0;
  for (const poly of polys) poly.forEach((ring, i) => {
    const lat = ring[0] ? ring[0][1] : 0;
    const a = Math.abs(ringArea(ring)) * mLng(lat) * M_LAT;
    s += i === 0 ? a : -a;
  });
  return Math.max(0, s);
}

export function bboxOf(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of polys) for (const p of poly[0] || []) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return [x0, y0, x1, y1];
}

// Точка для метки: центр масс здания; если он попал во двор (П- и Г-образные дома) —
// точка внутри контура, самая далёкая от стен (поиск по сетке 12×12, для метки достаточно).
export function centerOf(polys) {
  if (!polys.length) return null;
  let wa = 0, cx = 0, cy = 0;
  for (const poly of polys) {
    const c = ringCentroid(poly[0] || []);
    const a = Math.abs(ringArea(poly[0] || []));
    if (!c) continue;
    if (!a) { if (!wa) { cx = c[0]; cy = c[1]; } continue; }
    cx = (cx * wa + c[0] * a) / (wa + a); cy = (cy * wa + c[1] * a) / (wa + a); wa += a;
  }
  const c = [cx, cy];
  if (pointInPolys(c, polys)) return c;
  const [x0, y0, x1, y1] = bboxOf(polys);
  let best = null, bestD = -1;
  const N = 12;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const p = [x0 + ((x1 - x0) * (i + 0.5)) / (N + 1), y0 + ((y1 - y0) * (j + 0.5)) / (N + 1)];
    if (!pointInPolys(p, polys)) continue;
    let d = Infinity;
    for (const poly of polys) for (const ring of poly) for (let k = 0; k + 1 < ring.length; k++) d = Math.min(d, segDistM(p, ring[k], ring[k + 1]));
    if (d > bestD) { bestD = d; best = p; }
  }
  return best || c;
}

// Номер дома из адреса объявления: «Ул. Шартава, 18», «Sherif Khimshiashvili St 7a», «пр. Руставели 14/16» → "18", "7a", "14/16".
const LET = { "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "ა": "a", "ბ": "b", "გ": "g", "დ": "d", "ვ": "v" };
export function normHouse(v) {
  const m = String(v || "").toLowerCase().replace(/\s+/g, "").match(/^(\d{1,4})([a-zа-яა-ჰ])?(?:[\/-](\d{1,4}))?/);
  if (!m) return "";
  return m[1] + (m[2] ? (LET[m[2]] || m[2]) : "") + (m[3] ? "/" + m[3] : "");
}
export function houseFromAddress(addr) {
  const s = String(addr || "");
  // номер после запятой или в конце строки; «1-й переулок», «26 мая» в начале не берём
  const m = s.match(/,\s*(?:д\.?|дом|№)?\s*(\d{1,4}\s?[a-zа-яა-ჰ]?(?:[\/-]\d{1,4})?)\s*(?:,|$)/i) || s.match(/\s(\d{1,4}\s?[a-zа-яა-ჰ]?(?:[\/-]\d{1,4})?)\s*$/i);
  return m ? normHouse(m[1]) : "";
}
// Совпадение номера из адреса (a) с номером здания (b): точное; «73/75» в адресе подходит к зданию 73 или 75;
// здание «18/34» подходит к адресу «18», только если точка уже в самом здании или вплотную (иначе это чужая улица).
function houseEq(a, b, d) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes("/") && a.split("/").includes(b)) return true;
  return d <= 10 && b.includes("/") && b.split("/").includes(a);
}

export const HOUSE_RADIUS_M = 60; // здание с тем же номером дома ищем чуть шире, чем просто ближайшее

// Здание для точки. Порядок: 1) в радиусе 60 м есть здание с тем же номером дома, что в адресе, → оно (ближайшее из таких);
// 2) точка попала в контур; 3) ближайшее здание в радиусе 40 м. Иначе null.
// buildings: [{ key, polys, center, housenumber, … }] → { b, dist, inside, by: "house" | "inside" | "near" } или null.
export function snapPoint(pt, buildings, opts = {}) {
  const radiusM = opts.radiusM != null ? opts.radiusM : SNAP_RADIUS_M;
  const house = opts.house || "";
  let best = null, bestD = Infinity, hb = null, hbD = Infinity;
  for (const b of buildings) {
    const d = distToPolysM(pt, b.polys);
    if (d < bestD || (d === bestD && best && areaM2(b.polys) < areaM2(best.polys))) { bestD = d; best = b; }
    if (house && d <= HOUSE_RADIUS_M && d < hbD && houseEq(house, normHouse(b.housenumber), d)) { hbD = d; hb = b; }
  }
  if (hb) return { b: hb, dist: Math.round(hbD), inside: hbD === 0, by: "house" };
  if (!best || bestD > radiusM) return null;
  return { b: best, dist: Math.round(bestD), inside: bestD === 0, by: bestD === 0 ? "inside" : "near" };
}

// ---------- OpenStreetMap / Overpass ----------

// Публичные серверы Overpass бывают перегружены (29.11.2026: 504 и зависания), поэтому основной путь привязки —
// тайлы карты (lib/geo/tileBuildings.js), а это запасной.
export const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// Запрос: все здания в радиусе от каждой точки. points: [[lng, lat], …] (до ~60 за запрос).
export function overpassQuery(points, radiusM = HOUSE_RADIUS_M + 5) {
  const parts = points.map(([lng, lat]) => `wr(around:${radiusM},${Number(lat).toFixed(6)},${Number(lng).toFixed(6)})[building];`).join("");
  return `[out:json][timeout:25];(${parts});out tags geom;`;
}

const closeRing = (r) => (r.length > 2 && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
const toRing = (g) => closeRing((g || []).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon)).map((p) => [p.lon, p.lat]));

// Незамкнутые части внешнего контура отношения склеиваем по общим концам.
function joinWays(ways) {
  const rings = [];
  const pool = ways.map((w) => w.slice());
  while (pool.length) {
    let cur = pool.shift();
    let grew = true;
    while (grew && !(cur.length > 3 && cur[0][0] === cur[cur.length - 1][0] && cur[0][1] === cur[cur.length - 1][1])) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const w = pool[i], a = cur[cur.length - 1], same = (p, q) => p[0] === q[0] && p[1] === q[1];
        if (same(a, w[0])) cur = cur.concat(w.slice(1));
        else if (same(a, w[w.length - 1])) cur = cur.concat(w.slice(0, -1).reverse());
        else continue;
        pool.splice(i, 1); grew = true; break;
      }
    }
    if (cur.length >= 4) rings.push(closeRing(cur));
  }
  return rings;
}

// Ответ Overpass → здания: { key: "w123" | "r45", polys, center: [lng, lat], street, housenumber, name, levels, area }.
export function parseOverpass(json) {
  const out = [];
  const seen = new Set();
  for (const el of (json && json.elements) || []) {
    let polys = [];
    if (el.type === "way") {
      const ring = toRing(el.geometry);
      if (ring.length >= 4) polys = [[ring]];
    } else if (el.type === "relation") {
      const raw = (r) => (r || []).filter((p) => p && Number.isFinite(p.lat)).map((p) => [p.lon, p.lat]);
      const outers = joinWays((el.members || []).filter((m) => m.type === "way" && m.role !== "inner" && m.geometry).map((m) => raw(m.geometry)).filter((r) => r.length > 1));
      const inners = joinWays((el.members || []).filter((m) => m.type === "way" && m.role === "inner" && m.geometry).map((m) => raw(m.geometry)).filter((r) => r.length > 1));
      polys = outers.map((o) => [o, ...inners.filter((h) => h[0] && inRing(h[0], o))]);
    }
    if (!polys.length) continue;
    const key = (el.type === "way" ? "w" : "r") + el.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const tg = el.tags || {};
    const center = centerOf(polys);
    if (!center) continue;
    out.push({
      key, polys, center,
      street: tg["addr:street"] || "", housenumber: tg["addr:housenumber"] || "",
      name: tg.name || tg["name:en"] || "", levels: tg["building:levels"] || "", kind: tg.building || "",
      area: Math.round(areaM2(polys)),
    });
  }
  return out;
}

// Запрос к Overpass с запасными зеркалами. fetchImpl — для тестов.
export async function fetchBuildings(points, { radiusM, fetchImpl, timeoutMs = 25000 } = {}) {
  const f = fetchImpl || fetch;
  const body = "data=" + encodeURIComponent(overpassQuery(points, radiusM));
  let lastErr = "no_url";
  for (const url of OVERPASS_URLS) {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const r = await f(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "bayluxhome.com geo-snap" }, body, signal: ctl ? ctl.signal : undefined });
      if (!r.ok) { lastErr = "http_" + r.status; continue; }
      const j = await r.json();
      return { ok: true, buildings: parseOverpass(j), via: url };
    } catch (e) { lastErr = String((e && e.message) || e).slice(0, 120); }
    finally { if (timer) clearTimeout(timer); }
  }
  return { ok: false, buildings: [], error: lastErr };
}

// Привязка пачки точек. items: [{ id, lat, lng, address?, noHouse?, src?: [lat, lng] }]
//   → [{ id, key, lat, lng, dist, inside, by, rough, why, street, housenumber, name }].
// rough = привязки нет, метка остаётся на исходной точке, адрес надо проверить. Причины (why):
//   none     — в радиусе 40 м нет здания;
//   shared   — в одной и той же точке стоят объявления с разными адресами (точка поставлена «по улице» или по умолчанию);
//   mismatch — ближайший дом найден, но его номер не тот, что в адресе объявления (и дома с нужным номером рядом нет).
// noHouse — не сверять номер дома (точка взята из карточки ЖК, а не из адреса).
const normAddr = (s) => String(s || "").toLowerCase().replace(/^(ул\.?|улица|просп\.?|проспект|пр-т)\s*/i, "").replace(/[^a-zа-яё0-9ა-ჿ]+/gi, "");
export function snapItems(items, buildings, radiusM = SNAP_RADIUS_M) {
  const at = new Map(); // исходная точка → разные адреса в ней
  for (const it of items) {
    const p = it.src || [it.lat, it.lng];
    const k = Number(p[0]).toFixed(5) + "," + Number(p[1]).toFixed(5);
    if (!at.has(k)) at.set(k, new Set());
    at.get(k).add(normAddr(it.address));
    it._k = k;
  }
  return items.map((it) => {
    const none = (why) => ({ id: it.id, key: null, lat: it.lat, lng: it.lng, dist: null, inside: false, by: "", rough: true, why, street: "", housenumber: "", name: "" });
    if (!it.noHouse && at.get(it._k).size > 1) return none("shared");
    const house = it.noHouse ? "" : houseFromAddress(it.address);
    const hit = snapPoint([it.lng, it.lat], buildings, { radiusM, house });
    if (!hit) return none("none");
    const b = hit.b;
    const bn = normHouse(b.housenumber);
    if (hit.by === "near" && house && bn && !houseEq(house, bn, 0)) return { ...none("mismatch"), housenumber: b.housenumber, dist: hit.dist };
    return { id: it.id, key: b.key, lat: Math.round(b.center[1] * 1e6) / 1e6, lng: Math.round(b.center[0] * 1e6) / 1e6, dist: hit.dist, inside: hit.inside, by: hit.by, rough: false, why: "", street: b.street, housenumber: b.housenumber, name: b.name };
  });
}
