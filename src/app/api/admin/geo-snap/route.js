// Привязка объявлений к зданию (T-20261129-02, п. 2, 3, 8). Только супер-админ.
// GET ?tier=2&limit=25&offset=0            → проверка «всухую»: что будет привязано, в базу ничего не пишется;
// GET …&apply=1                            → то же и запись в listing_geo (sql/046). Таблица listings не меняется.
// Параметры: tier (минимальный уровень: 2 = агенты вручную, 3 = собственники, 4 = наши; по умолчанию 2; парсинг = 1 не берём),
//   force=1 (пересчитать уже привязанные), ids=a,b (только эти объявления), show=rough (список не привязанных из базы).
// Здания: векторные тайлы самой карты (Mapbox, данные OpenStreetMap), те же контуры, что на сайте; ?src=osm = запасной путь через Overpass.
// ЖК: если у объявления указан ЖК из раздела «Новостройки» с точкой, берём точку ЖК.
import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { supa, fetchAll } from "@/lib/supabase";
import { getAllUnits } from "@/data/source";
import { getPublishedComplexes } from "@/lib/complexes";
import { fetchBuildings, snapItems } from "@/lib/geo/buildings";
import { buildingsForPoints } from "@/lib/geo/tileBuildings";
import { MAPBOX_TOKEN } from "@/config";
import { isValidCoord } from "@/lib/geo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const normCx = (s) => String(s || "").toLowerCase().replace(/^\s*(жк|ж\.к\.|жилой комплекс|residential complex|complex)\s+/i, "").replace(/[^a-zа-яё0-9ა-ჿ]+/gi, "");
const near = (a, b) => Math.abs(a - b) < 3e-5; // ~3 м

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
