import { NextResponse } from "next/server";
import { resolveDead } from "@/lib/deadUrl";

// T-20261206-01: что делать с адресом объявления/дома, которого нет в каталоге (спрашивает middleware).
// GET ?k=property|building&s=<slug> → {action:"live"|"redirect"|"gone", to?}. Ответ кэшируется на CDN 5 мин.
export const dynamic = "force-dynamic";

export async function GET(req) {
  const sp = req.nextUrl.searchParams;
  const k = sp.get("k") === "building" ? "building" : "property";
  const s = String(sp.get("s") || "").slice(0, 300);
  try {
    const r = await resolveDead(k, s);
    return NextResponse.json(r, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600", "X-Robots-Tag": "noindex" } });
  } catch (e) {
    // Сбой базы: «live» — страница ответит сама (301 на дом или 404), как до этой правки.
    return NextResponse.json({ action: "live", error: true }, { headers: { "Cache-Control": "no-store" } });
  }
}
