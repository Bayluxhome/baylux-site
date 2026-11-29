// CRM -> сайт (T-20261129-16): выкладка объектов собственников в один клик и для агентов.
// Кто может: главный админ (сессия) или агент с токеном (Authorization: Bearer <CRM_AGENT_TOKEN>, переменная в Vercel).
// GET                                  → сухой подсчёт: сколько объектов, у скольких ссылка / фото / «готово» / подтверждение за 7 дней.
// POST { crm_id } | { ids: [...] }     → выложить (до 10 за вызов). Повтор обновляет объявление, дублей не делает.
//      { ..., dry: true }              → только проверка, в базу ничего не пишется.
//      { ..., photo_urls: [...] }      → фото по готовым адресам картинок (только для одного crm_id; myhome / korter).
//      { ..., force: true }            → только главный админ: без свежего подтверждения собственника / при найденном дубле.
//      { ..., action: "unpublish" }    → снять объявление объекта (не удаляется).
// Выкладываются только объекты, которые собственник подтвердил не позже 7 дней назад (поле «Подтверждено»).
// Контакты собственников в ответах не возвращаются.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { crmActor, rateOk, publishCrmObject, unpublishCrmObject, dryReport, isUuid, MAX_IDS } from "@/lib/crmPublish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const deny = (status, error) => Response.json({ ok: false, error }, { status, headers: { "Cache-Control": "no-store" } });
function actor(req) {
  const a = crmActor(req, cookies().get("bx_session")?.value);
  return a.level === "super" || a.level === "agent" ? a : null;
}

export async function GET(req) {
  const a = actor(req);
  if (!a) return deny(403, "forbidden");
  if (!supa) return deny(503, "not_configured");
  if (!rateOk("dry:" + a.who, 30, 60e3)) return deny(429, "limit");
  return Response.json(await dryReport(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req) {
  const a = actor(req);
  if (!a) return deny(403, "forbidden");
  if (!supa) return deny(503, "not_configured");
  const b = await req.json().catch(() => ({}));
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : b.crm_id ? [b.crm_id] : []).map(String))];
  if (!ids.length || ids.length > MAX_IDS || !ids.every(isUuid)) return deny(400, "bad_request");
  if (!rateOk("pub:" + a.who, 12, 60e3)) return deny(429, "limit");

  if (b.action === "unpublish") {
    const results = [];
    for (const id of ids) {
      const { data: obj } = await supa.from("crm_objects").select("*").eq("id", id).maybeSingle();
      if (!obj) { results.push({ ok: false, id, reason: "not_found" }); continue; }
      const u = await unpublishCrmObject(obj, "off");
      results.push({ ok: u.ok, id, unpublished: u.n });
    }
    return Response.json({ ok: true, results }, { headers: { "Cache-Control": "no-store" } });
  }

  const photoUrls = ids.length === 1 && Array.isArray(b.photo_urls) ? b.photo_urls.map(String).slice(0, 20) : null;
  const origin = new URL(req.url).origin;
  const cookie = a.level === "super" ? (req.headers.get("cookie") || "") : "";
  const t0 = Date.now();
  const results = [];
  for (const id of ids) {
    if (Date.now() - t0 > 230e3) { results.push({ ok: false, id, reason: "timeout" }); continue; } // остаток: повторить вызов
    try {
      results.push(await publishCrmObject(id, { level: a.level, who: a.who, force: b.force === true, dry: b.dry === true, photoUrls, origin, cookie }));
    } catch (e) {
      console.error("crm publish:", e?.message);
      results.push({ ok: false, id, reason: "error" });
    }
  }
  // Агенту строку объекта целиком не отдаём (в ней нет контактов, но лишнего тоже не нужно).
  if (a.level !== "super") results.forEach((r) => { delete r.row; });
  return Response.json({ ok: true, published: results.filter((r) => r.ok && !r.dry).length, results }, { headers: { "Cache-Control": "no-store" } });
}
