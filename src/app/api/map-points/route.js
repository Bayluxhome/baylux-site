// Точки объявлений для карты на главной (T-20261128-06, п. H).
// GET ?lang=ru|en|ka → { ok, rate, pts: [[id, slug, lat, lng, deal, priceNum, cur, price, type, rooms, area, img, tier, name, city, kind, bkey, rough, verified], …] }
// T-20261129-02: если объявление привязано к зданию (таблица listing_geo, sql/046), lat/lng = центр здания, bkey = ключ здания
// (метки одного дома собираются в одну); rough = 1, если здание для точки не нашлось. Нет таблицы или строки → точка как раньше.
// Только публичные поля (то же, что видно в каталоге). Компактные массивы: карта грузит это один раз,
// когда блок карты подходит к экрану. Кэш на CDN 5 минут, как у снимка базы.
import { getAllUnits } from "@/data/source";
import { getUsdGel } from "@/lib/rate";
import { fetchAll } from "@/lib/supabase";
import { verifiedDays } from "@/lib/verified";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEAL = { rent: 1, sale: 2, daily: 3 };
const ok = (la, ln) => Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0);
const r5 = (x) => Math.round(x * 1e5) / 1e5;

export async function GET(req) {
  try {
    const q = new URL(req.url).searchParams.get("lang");
    const lang = ["ru", "en", "ka"].includes(q) ? q : "ru";
    const [units, rate, geo] = await Promise.all([
      getAllUnits(), getUsdGel().catch(() => 2.7),
      fetchAll("listing_geo", "listing_id, building_key, lat, lng, src_lat, src_lng, rough").catch(() => []),
    ]);
    const geoBy = new Map((geo || []).map((g) => [String(g.listing_id), g]));
    const same = (a, b) => Math.abs(a - b) < 3e-5; // привязка действует, пока точку объявления не меняли (~3 м)
    const pts = [];
    for (const u of units) {
      const b = u.building || {};
      let la = ok(u.lat, u.lng) ? u.lat : b.lat, ln = ok(u.lat, u.lng) ? u.lng : b.lng;
      if (!ok(la, ln) || !DEAL[u.deal] || !u.slug) continue;
      const g = geoBy.get(String(u.id));
      let bkey = "", rough = 0;
      if (g && same(g.src_lat, la) && same(g.src_lng, ln)) {
        if (g.rough) rough = 1;
        else if (g.building_key && ok(g.lat, g.lng)) { bkey = g.building_key; la = g.lat; ln = g.lng; }
      }
      pts.push([
        String(u.id), u.slug, r5(la), r5(ln), DEAL[u.deal], u.priceNum || 0, u.currency === "GEL" ? 1 : 0, String(u.price || ""),
        u.type || "", u.rooms || 0, u.area || 0, u.unit_image || (u.photos && u.photos[0]) || b.image || "",
        u.tier || b.tier || 1, b["name_" + lang] || b.name || "", b.district || "", b.kind === "complex" ? 1 : 0, bkey, rough,
        verifiedDays(u) != null ? 1 : 0, // [18] «Проверено Baylux» (T-20261129-08)
      ]);
    }
    return Response.json({ ok: true, rate: Number(rate) || 2.7, pts }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
  } catch (e) {
    console.error("map-points:", e?.message || e);
    return Response.json({ ok: false, pts: [] }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
