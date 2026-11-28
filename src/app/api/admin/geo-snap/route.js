// Привязка объявлений к зданию (T-20261129-02, п. 2, 3, 8). Только супер-админ.
// GET ?tier=2&limit=25&offset=0            → проверка «всухую»: что будет привязано, в базу ничего не пишется;
// GET …&apply=1                            → то же и запись в listing_geo (sql/046). Таблица listings не меняется.
// Параметры: tier (минимальный уровень: 2 = агенты вручную, 3 = собственники, 4 = наши; по умолчанию 2; парсинг = 1 не берём),
//   force=1 (пересчитать уже привязанные), ids=a,b (только эти объявления), show=rough (список не привязанных из базы).
// T-20261129-09:
// GET ?show=clusters                       → «общие точки»: 3 и больше объявлений (все уровни) в одной точке с разными улицами или номерами домов;
// GET ?regeo=1[&ids=a,b][&apply=1]         → перегеокодирование «на проверку» (rough): 1) дом уже привязанного объявления с той же улицей и номером;
//                                            2) OpenStreetMap (Nominatim, бесплатно) по адресу: только если совпали номер дома и улица; 3) по названию ЖК.
//                                            Нашли → привязка method = sibling / geocode. Не нашли → остаётся rough (список модератору: show=rough).
// GET ?ids=<id>&at=<lat>,<lng>[&apply=1]   → привязка вручную: дом в указанной точке (method = manual). Точка объявления в listings не меняется.
// Здания: векторные тайлы самой карты (Mapbox, данные OpenStreetMap), те же контуры, что на сайте; ?src=osm = запасной путь через Overpass.
// ЖК: если у объявления указан ЖК из раздела «Новостройки» с точкой, берём точку ЖК.
import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { supa, fetchAll } from "@/lib/supabase";
import { getAllUnits } from "@/data/source";
import { getPublishedComplexes } from "@/lib/complexes";
import { fetchBuildings, snapItems, snapPoint, houseFromAddress, normHouse } from "@/lib/geo/buildings";
import { buildingsForPoints } from "@/lib/geo/tileBuildings";
import { MAPBOX_TOKEN } from "@/config";
import { isValidCoord } from "@/lib/geo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const normCx = (s) => String(s || "").toLowerCase().replace(/^\s*(жк|ж\.к\.|жилой комплекс|residential complex|complex)\s+/i, "").replace(/[^a-zа-яё0-9ა-ჿ]+/gi, "");
const near = (a, b) => Math.abs(a - b) < 3e-5; // ~3 м

// ── T-20261129-09: общие точки и перегеокодирование ──
const STOP = new Set(["улица", "проспект", "просп", "пр-т", "переулок", "тупик", "шоссе", "аллея", "бульвар", "street", "avenue", "lane", "road", "batumi", "батуми", "ბათუმი", "ქუჩა", "გამზირი", "blok", "block", "блок", "корпус"]);
// Основа названия улицы: последнее слово адреса без служебных слов и номеров, первые 6 букв («Ул. Джемала Шартава, 18» и «пр-т Жиули Шартава» → «шартав»).
function streetStem(addr) {
  const words = String(addr || "").toLowerCase().replace(/\([^)]*\)/g, " ").split(/[^a-zа-яёა-ჿ-]+/i).filter((w) => w.length >= 4 && !STOP.has(w));
  return words.length ? words[words.length - 1].slice(0, 6) : "";
}
const ptKey = (la, ln) => Number(la).toFixed(5) + "," + Number(ln).toFixed(5);
const scriptLang = (s) => (/[ა-ჿ]/.test(s) ? "ka" : /[а-яё]/i.test(s) ? "ru" : "en");
const cleanCx = (s) => String(s || "").replace(/\([^)]*\)/g, " ").replace(/^\s*(жк|ж\.к\.|жилой комплекс)\s+/i, "").replace(/\s+/g, " ").trim();
const cleanAddr = (s) => String(s || "").replace(/\([^)]*\)/g, " ").replace(/\s*\/.*$/, "").replace(/^\s*batumi\s*,/i, "").replace(/\s+/g, " ").trim();
const metersBetween = (la1, ln1, la2, ln2) => Math.round(Math.hypot((la1 - la2) * 111320, (ln1 - ln2) * 111320 * Math.cos((la1 * Math.PI) / 180)));
// Nominatim (OpenStreetMap): бесплатно, не чаще 1 запроса в секунду, только окрестности Батуми (Гонио … Чакви).
async function nominatim(q, lang) {
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=ge&addressdetails=1&bounded=1&viewbox=41.50,41.78,41.82,41.50&accept-language=" + lang + "&q=" + encodeURIComponent(q);
  try {
    const r = await fetch(url, { headers: { "User-Agent": "bayluxhome.com geo-snap (bayluxhome@gmail.com)" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!r.ok) return { error: "http_" + r.status, list: [] };
    const j = await r.json();
    return { list: Array.isArray(j) ? j : [] };
  } catch (e) { return { error: String(e?.name || "net"), list: [] }; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function GET(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const sp = new URL(req.url).searchParams;
  const apply = sp.get("apply") === "1";
  const force = sp.get("force") === "1";
  const minTier = Math.max(1, Math.min(4, parseInt(sp.get("tier"), 10) || 2));
  const limit = Math.max(1, Math.min(120, parseInt(sp.get("limit"), 10) || 60));
  const offset = Math.max(0, parseInt(sp.get("offset"), 10) || 0);
  const ids = (sp.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 120);

  // Есть ли таблица (sql/046) и что в ней уже лежит.
  const probe = await supa.from("listing_geo").select("listing_id").limit(1);
  const hasTable = !probe.error;
  const done = hasTable ? await fetchAll("listing_geo", "listing_id, building_key, src_lat, src_lng, rough, osm_street, osm_house, method, dist_m") : [];
  const doneBy = new Map(done.map((r) => [String(r.listing_id), r]));

  const units = await getAllUnits();
  const unitBy = new Map(units.map((u) => [String(u.id), u]));

  if (sp.get("show") === "rough") {
    const rough = done.filter((r) => r.rough).map((r) => { const u = unitBy.get(String(r.listing_id)); return { id: r.listing_id, address: u?.building?.name || "", slug: u?.slug || "", lat: r.src_lat, lng: r.src_lng }; });
    return Response.json({ ok: true, hasTable, total: done.length, rough });
  }
  if (apply && !hasTable) return Response.json({ ok: false, error: "sql_needed", hint: "sql/046_listing_geo.sql" }, { status: 409 });

  // Точка объявления и что в ней стоит (все уровни, включая парсинг): для «общих точек».
  const pointOf = (u) => { const b = u.building || {}; const own = isValidCoord(u.lat, u.lng); const la = own ? u.lat : b.lat, ln = own ? u.lng : b.lng; return isValidCoord(la, ln) ? [la, ln] : null; };
  const atPt = new Map();
  for (const u of units) {
    const p = pointOf(u); if (!p) continue;
    const k = ptKey(p[0], p[1]);
    if (!atPt.has(k)) atPt.set(k, { n: 0, stems: new Set(), houses: new Set(), items: [] });
    const g = atPt.get(k), addr = (u.building || {}).name || "";
    const st = streetStem(addr), hs = houseFromAddress(addr);
    g.n++; if (st) g.stems.add(st); if (hs) g.houses.add(String(parseInt(hs, 10))); // «6» и «6а», «131» и «131a» = один дом
    g.items.push({ id: String(u.id), tier: u.tier || (u.building || {}).tier || 1, address: addr, complex: u.complex || (u.building || {}).complex || "", slug: u.slug || "" });
  }
  // Общая точка: в ней разные номера домов, либо номеров нет вовсе, а улицы разные («Шартава 10» и «Шаратава 10» = один дом, опечатка).
  const sharedG = (g) => !!g && (g.houses.size > 1 || (g.houses.size === 0 && g.stems.size > 1));
  const isSharedPt = (la, ln) => sharedG(atPt.get(ptKey(la, ln)));

  if (sp.get("show") === "clusters") {
    const clusters = [];
    for (const [k, g] of atPt) {
      if (g.n < 3 || !sharedG(g)) continue;
      const own = g.items.filter((x) => x.tier >= 2);
      clusters.push({ point: k, count: g.n, own: own.length, streets: g.stems.size, houses: g.houses.size, addresses: [...new Set(g.items.map((x) => x.address).filter(Boolean))].slice(0, 12), ownItems: own.slice(0, 20) });
    }
    clusters.sort((a, b) => b.own - a.own || b.count - a.count);
    return Response.json({ ok: true, total: clusters.length, withOwn: clusters.filter((c) => c.own).length, clusters }, { headers: { "Cache-Control": "no-store" } });
  }

  // Перегеокодирование и привязка вручную.
  const atParam = (sp.get("at") || "").split(",").map(Number);
  const manual = ids.length === 1 && atParam.length === 2 && isValidCoord(atParam[0], atParam[1]);
  if (sp.get("regeo") === "1" || manual) {
    const t0 = Date.now();
    const targets = [];
    for (const u of units) {
      const id = String(u.id);
      const prev = doneBy.get(id);
      if (ids.length ? !ids.includes(id) : !(prev && prev.rough)) continue;
      const p = pointOf(u); if (!p) continue;
      const b = u.building || {};
      targets.push({ id, tier: u.tier || b.tier || 1, address: b.name || "", complex: u.complex || b.complex || "", slug: u.slug, src: p });
    }
    const batch = targets.slice(offset, offset + Math.min(limit, 14));
    // дома уже привязанных объявлений: улица + номер → здание
    const sib = new Map();
    const own = new Set(batch.map((c) => c.id)); // само перепривязываемое объявление образцом не служит
    for (const r of done) {
      if (own.has(String(r.listing_id))) continue;
      if (r.rough || !r.building_key || !["house", "manual", "geocode"].includes(r.method)) continue;
      const u = unitBy.get(String(r.listing_id)); if (!u) continue;
      const addr = (u.building || {}).name || "", st = streetStem(addr), hs = houseFromAddress(addr);
      if (st && hs && !sib.has(st + "|" + hs)) sib.set(st + "|" + hs, r);
    }
    const full = hasTable ? await fetchAll("listing_geo", "listing_id, lat, lng") : [];
    const fullBy = new Map(full.map((r) => [String(r.listing_id), r]));
    let calls = 0;
    for (const c of batch) {
      const st = streetStem(c.address), hs = houseFromAddress(c.address);
      c.house = hs;
      if (manual) { c.cand = { lat: atParam[0], lng: atParam[1], by: "manual", name: "" }; continue; }
      const s = st && hs ? sib.get(st + "|" + hs) : null;
      const sg = s ? fullBy.get(String(s.listing_id)) : null;
      if (s && sg && isValidCoord(sg.lat, sg.lng)) { c.cand = { lat: sg.lat, lng: sg.lng, by: "sibling", name: s.osm_name || "", from: s.listing_id }; continue; }
      if (st && hs) {
        if (calls++) await sleep(1100);
        const lang = scriptLang(c.address);
        const r = await nominatim(cleanAddr(c.address), lang);
        if (r.error) c.err = r.error;
        const hit = r.list.find((x) => normHouse(x.address?.house_number) === hs && String(x.address?.road || "").toLowerCase().includes(st));
        if (hit) { c.cand = { lat: Number(hit.lat), lng: Number(hit.lon), by: "geocode", name: hit.name || "" }; continue; }
      }
      const cx = cleanCx(c.complex);
      if (normCx(cx).length >= 4) {
        if (calls++) await sleep(1100);
        const r = await nominatim(cx, scriptLang(c.address || cx) === "ru" ? "ru" : "en");
        if (r.error) c.err = r.error;
        const k = normCx(cx);
        const hit = r.list.find((x) => { const n = normCx(x.name); const road = String(x.address?.road || "").toLowerCase(); return n.length >= 4 && (n.includes(k) || k.includes(n)) && (!st || !road || road.includes(st.slice(0, 4))); }); // по названию ЖК улицу сверяем мягче: «Адлия» / «Адлиа»
        if (hit) { c.cand = { lat: Number(hit.lat), lng: Number(hit.lon), by: "geocode", name: hit.name || "", viaName: true }; continue; }
      }
      if (Date.now() - t0 > 42000) break;
    }
    const withCand = batch.filter((c) => c.cand && isValidCoord(c.cand.lat, c.cand.lng));
    let buildings = [];
    if (withCand.length) {
      const got = await buildingsForPoints(withCand.map((c) => [c.cand.lng, c.cand.lat]), { token: MAPBOX_TOKEN });
      if (!got.ok) return Response.json({ ok: false, error: "tiles", detail: got.error }, { status: 502 });
      buildings = got.buildings;
    }
    const rows = [], results = [];
    for (const c of batch) {
      let hit = null;
      if (c.cand && isValidCoord(c.cand.lat, c.cand.lng)) hit = snapPoint([c.cand.lng, c.cand.lat], buildings, { house: c.cand.viaName || manual ? "" : c.house });
      const prev = doneBy.get(c.id);
      if (!hit) {
        results.push({ id: c.id, tier: c.tier, address: c.address, complex: c.complex, slug: c.slug, from: c.src, to: null, rough: true, why: c.cand ? "no_building" : (c.err || "not_found") });
        // строки ещё нет → записываем как «на проверку»; уже есть (rough или привязка) → не трогаем
        if (!prev) rows.push({ listing_id: c.id, building_key: null, lat: null, lng: null, src_lat: c.src[0], src_lng: c.src[1], dist_m: null, method: isSharedPt(c.src[0], c.src[1]) ? "shared" : "none", rough: true, osm_street: null, osm_house: null, osm_name: null, updated_at: new Date().toISOString() });
        continue;
      }
      const b = hit.b, la = Math.round(b.center[1] * 1e6) / 1e6, ln = Math.round(b.center[0] * 1e6) / 1e6;
      const moved = metersBetween(c.src[0], c.src[1], la, ln);
      results.push({ id: c.id, tier: c.tier, address: c.address, complex: c.complex, slug: c.slug, from: c.src, to: [la, ln], key: b.key, by: c.cand.by, moved, osm: [b.housenumber, c.cand.name].filter(Boolean).join(", "), rough: false });
      rows.push({ listing_id: c.id, building_key: b.key, lat: la, lng: ln, src_lat: c.src[0], src_lng: c.src[1], dist_m: moved, method: c.cand.by, rough: false, osm_street: null, osm_house: b.housenumber || null, osm_name: c.cand.name || null, updated_at: new Date().toISOString() });
    }
    let written = 0, writeError = "";
    if (apply && rows.length) {
      const { error } = await supa.from("listing_geo").upsert(rows, { onConflict: "listing_id" });
      if (error) writeError = String(error.message || "db").slice(0, 200); else written = rows.length;
    }
    return Response.json({ ok: !writeError, apply, written, writeError: writeError || undefined, targets: targets.length, batch: batch.length, fixed: results.filter((r) => !r.rough).length, left: results.filter((r) => r.rough).length, calls, ms: Date.now() - t0, results }, { headers: { "Cache-Control": "no-store" } });
  }

  const complexes = await getPublishedComplexes().catch(() => []);
  const cxBy = new Map();
  for (const c of complexes || []) {
    const la = Number(c.lat), ln = Number(c.lng);
    if (!isValidCoord(la, ln)) continue;
    for (const nm of [c.name, c.name_ru, c.name_en, c.name_ka]) { const k = normCx(nm); if (k.length >= 3 && !cxBy.has(k)) cxBy.set(k, { lat: la, lng: ln, name: c.name }); }
  }

  // Кандидаты: уровень, координаты, ещё не привязаны (или точка объявления с тех пор изменилась).
  const cand = [];
  for (const u of units) {
    const b = u.building || {};
    const tier = u.tier || b.tier || 1;
    if (ids.length ? !ids.includes(String(u.id)) : tier < minTier) continue;
    const own = isValidCoord(u.lat, u.lng);
    const la = own ? u.lat : b.lat, ln = own ? u.lng : b.lng;
    if (!isValidCoord(la, ln)) continue;
    const cx = cxBy.get(normCx(u.complex || b.complex));
    const prev = doneBy.get(String(u.id));
    if (!force && prev && near(prev.src_lat, la) && near(prev.src_lng, ln)) continue;
    cand.push({ id: String(u.id), tier, address: b.name || "", complex: u.complex || b.complex || "", src_lat: la, src_lng: ln, lat: cx ? cx.lat : la, lng: cx ? cx.lng : ln, viaComplex: !!cx, slug: u.slug });
  }
  const batch = cand.slice(offset, offset + limit);
  if (!batch.length) return Response.json({ ok: true, hasTable, apply, pending: cand.length, linked: done.filter((r) => !r.rough).length, rough: done.filter((r) => r.rough).length, results: [] });

  const pts = [];
  const seenPt = new Set();
  for (const c of batch) { const k = c.lat.toFixed(5) + "," + c.lng.toFixed(5); if (!seenPt.has(k)) { seenPt.add(k); pts.push([c.lng, c.lat]); } }
  const t0 = Date.now();
  const osm = sp.get("src") === "osm";
  const got = osm ? await fetchBuildings(pts, { timeoutMs: 15000 }) : await buildingsForPoints(pts, { token: MAPBOX_TOKEN });
  if (!got.ok) return Response.json({ ok: false, error: osm ? "overpass" : "tiles", detail: got.error, pending: cand.length }, { status: 502 });

  const snapped = snapItems(batch.map((c) => ({ id: c.id, lat: c.lat, lng: c.lng, address: c.address, noHouse: c.viaComplex, src: [c.src_lat, c.src_lng] })), got.buildings);
  // «Общая точка» проверяется по всей базе, а не только внутри пачки (новые объявления приходят по одному).
  snapped.forEach((s, i) => {
    const c = batch[i];
    if (!s.rough && !c.viaComplex && isSharedPt(c.src_lat, c.src_lng)) Object.assign(s, { key: null, lat: c.lat, lng: c.lng, dist: null, inside: false, by: "", rough: true, why: "shared", street: "", housenumber: "", name: "" });
  });
  const results = snapped.map((s, i) => {
    const c = batch[i];
    return {
      id: c.id, tier: c.tier, address: c.address, complex: c.complex, slug: c.slug,
      from: [c.src_lat, c.src_lng], to: s.rough ? null : [s.lat, s.lng], key: s.key, by: s.rough ? "" : (c.viaComplex ? "complex" : s.by), dist: s.dist, rough: s.rough, why: s.why || undefined,
      osm: [s.street, s.housenumber, s.name].filter(Boolean).join(", "),
    };
  });

  let written = 0, writeError = "";
  if (apply) {
    const rows = snapped.map((s, i) => {
      const c = batch[i];
      return {
        listing_id: c.id, building_key: s.key, lat: s.rough ? null : s.lat, lng: s.rough ? null : s.lng, src_lat: c.src_lat, src_lng: c.src_lng,
        dist_m: s.dist, method: s.rough ? (s.why || "none") : (c.viaComplex ? "complex" : s.by), rough: s.rough,
        osm_street: s.street || null, osm_house: s.housenumber || null, osm_name: s.name || null, updated_at: new Date().toISOString(),
      };
    });
    const { error } = await supa.from("listing_geo").upsert(rows, { onConflict: "listing_id" });
    if (error) writeError = String(error.message || "db").slice(0, 200); else written = rows.length;
  }
  return Response.json({
    ok: !writeError, hasTable, apply, written, writeError: writeError || undefined,
    pending: cand.length - (apply && !writeError && !force ? batch.length : 0), batch: batch.length, buildings: got.buildings.length, ms: Date.now() - t0, via: got.via || "tiles:" + got.tiles,
    stat: { house: results.filter((r) => r.by === "house").length, inside: results.filter((r) => r.by === "inside").length, near: results.filter((r) => r.by === "near").length, complex: results.filter((r) => r.by === "complex").length, rough: results.filter((r) => r.rough).length, shared: results.filter((r) => r.why === "shared").length, mismatch: results.filter((r) => r.why === "mismatch").length, none: results.filter((r) => r.why === "none").length },
    results,
  }, { headers: { "Cache-Control": "no-store" } });
}
