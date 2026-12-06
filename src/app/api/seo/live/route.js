import { NextResponse } from "next/server";
import { getBuildingsList, getUnitsForSearch } from "@/data/source";

// T-20261206-01: живые slug объявлений и домов для middleware (кому отвечать 301/410, не трогая живые страницы).
// Кэш CDN 5 мин. Неполный снимок базы (сбой Supabase) не отдаём: middleware тогда ничего не решает сам.
export const dynamic = "force-dynamic";

export async function GET() {
  const list = await getBuildingsList();
  const { meta } = await getUnitsForSearch();
  if ((meta && meta.ok === false) || !list.length) return NextResponse.json({ ok: false }, { headers: { "Cache-Control": "no-store" } });
  const b = [], u = [];
  for (const x of list) { b.push(x.slug); for (const y of x.units) u.push(y.slug); }
  return NextResponse.json({ ok: true, at: Date.now(), b, u }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600", "X-Robots-Tag": "noindex" } });
}
