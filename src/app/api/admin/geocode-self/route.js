// Узкий прогон точек на карте (T-20261205-01 п.4, вариант Б, Дмитрий 05.12).
// Только объявления, которые выложили сами собственники/агенты или мы вручную (source self_owner / self_agent / team),
// статус approved или pending, и только БЕЗ точки (lat или lng пусто). Точка ищется по адресу (geocodeInCity: проверка города).
// Ничего не обнуляет, существующие точки и кластеры не трогает: запись только если у объявления всё ещё нет точки.
// GET → dry-run (ничего не пишет). POST ?live=1 → пишет lat/lng/geo_ok=true там, где адрес найден. Только суперадмин.
import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { supa, fetchAll } from "@/lib/supabase";
import { translitAddress } from "@/lib/dict";
import { cleanAddress } from "@/data/sheet";
import { revalidateListings } from "@/lib/cache";
import { geocodeInCity } from "@/lib/geocode";
import { sourceOf } from "@/lib/adminListings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SELF = new Set(["self_owner", "self_agent", "team"]);

async function run(req, write) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa || !process.env.NEXT_PUBLIC_MAPTILER_KEY) return Response.json({ ok: false, error: "not_configured" });
  const url = new URL(req.url);
  const live = write && url.searchParams.get("live") === "1";
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "40", 10) || 40, 80);
  const skip = new Set(String(url.searchParams.get("skip") || "").split(",").filter(Boolean)); // уже не найденные в прошлых вызовах

  const rows = await fetchAll("listings", "id, status, building_name, name_ru, district, kind, lat, lng, owner_email, seller_type, batch_id, source_url",
    (q) => q.in("status", ["approved", "pending"]).or("lat.is.null,lng.is.null"));
  const self = rows.filter((r) => SELF.has(sourceOf(r)));
  const todo = self.filter((r) => !skip.has(String(r.id)));
  const targets = todo.slice(0, limit);

  const found = [], notFound = [];
  let updated = 0;
  const CONC = 5;
  for (let i = 0; i < targets.length; i += CONC) {
    const res = await Promise.all(targets.slice(i, i + CONC).map(async (r) => {
      const addrRu = cleanAddress(r.building_name || r.name_ru || "");
      if (!addrRu) return { r, addrRu, g: null };
      const g = await geocodeInCity(translitAddress(addrRu, "en", r.kind), r.district || "Батуми").catch(() => null);
      return { r, addrRu, g };
    }));
    for (const x of res) {
      const base = { id: x.r.id, src: sourceOf(x.r), status: x.r.status, city: x.r.district || "", addr: x.addrRu || "(адреса нет)" };
      if (!x.g) { notFound.push(base); continue; }
      found.push({ ...base, lat: Number(x.g.lat.toFixed(5)), lng: Number(x.g.lng.toFixed(5)), type: x.g.type, place: x.g.placeName });
      if (live) {
        const { data, error } = await supa.from("listings").update({ lat: x.g.lat, lng: x.g.lng, geo_ok: true }).eq("id", x.r.id).is("lat", null).select("id");
        if (!error && data && data.length) updated++;
      }
    }
  }
  if (live && updated > 0) revalidateListings();
  return Response.json({
    ok: true, mode: live ? "LIVE (записано)" : "dry-run (ничего не записано)",
    withoutPointAll: rows.length, withoutPointSelf: self.length, left: todo.length, processed: targets.length,
    found: found.length, notFoundCount: notFound.length, updated, foundList: found, notFound,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(req) { return run(req, false); }
export async function POST(req) { return run(req, true); }
