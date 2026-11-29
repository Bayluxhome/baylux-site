// Импорт собственников и объектов в CRM сайта из Штаба (T-20261129-16): главный админ или агент с токеном.
// POST { items: [{ ext_id, owner: {...}, object: {...} }] } — до 20 за вызов. Запись ищется по ext_id (у собственника ещё по телефону):
// есть → обновляется, нет → создаётся. Ничего не удаляется. Связь с объявлением ставит только выкладка (/api/admin/crm/publish).
// В ответе: id объекта в CRM и его состояние, без контактов собственника.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { crmClean } from "@/lib/crm";
import { crmActor, rateOk, importCrmItem } from "@/lib/crmPublish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req) {
  const a = crmActor(req, cookies().get("bx_session")?.value);
  if (a.level !== "super" && a.level !== "agent") return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  if (!rateOk("imp:" + a.who, 10, 60e3)) return Response.json({ ok: false, error: "limit" }, { status: 429 });
  const b = await req.json().catch(() => ({}));
  const items = Array.isArray(b.items) ? b.items.slice(0, 20) : [];
  if (!items.length) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  const cleanOwner = (d) => crmClean("owners", d, { partial: true });
  const cleanObject = (d) => crmClean("objects", d, { partial: true });
  const results = [];
  for (const it of items) {
    try { results.push(await importCrmItem(it, "import:" + a.who, cleanOwner, cleanObject)); }
    catch (e) { console.error("crm import:", e?.message); results.push({ ok: false, ext_id: String(it?.ext_id || ""), reason: "error" }); }
  }
  return Response.json({ ok: true, saved: results.filter((r) => r.ok).length, results }, { headers: { "Cache-Control": "no-store" } });
}
