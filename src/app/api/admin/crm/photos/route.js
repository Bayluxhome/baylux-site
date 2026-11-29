// Фото объекта CRM (T-20261129-16): загрузка пачкой из карточки (по одному файлу на запрос, клиент шлёт их по очереди)
// и подтягивание по ссылке myhome.ge / korter.ge. Право «CRM», главный админ или агент с токеном.
// POST multipart: crm_id + photo (один или несколько файлов, каждый до 10 МБ, JPEG / PNG / WebP)
// POST JSON { crm_id, fetch: true }            → скачать фото по ссылкам объекта (до 15)
// POST JSON { crm_id, photo_urls: [...] }      → скачать по готовым адресам картинок (только myhome / korter)
// POST JSON { crm_id, remove: "<url>" }        → убрать фото из карточки (сам файл в хранилище не удаляется)
// Смена набора фото сбрасывает отметку проверки водяного знака: перед выкладкой фото проверятся заново.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { crmActor, rateOk, importPhotos, storeCrmPhoto, isUuid, noColumn, MAX_PHOTOS } from "@/lib/crmPublish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const out = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req) {
  const a = crmActor(req, cookies().get("bx_session")?.value);
  if (!a.level) return out({ ok: false, error: "forbidden" }, 403);
  if (!supa) return out({ ok: false, error: "not_configured" }, 503);
  if (!rateOk("ph:" + a.who, 90, 60e3)) return out({ ok: false, error: "limit" }, 429);

  const isForm = (req.headers.get("content-type") || "").includes("multipart/form-data");
  let form = null, b = {};
  if (isForm) { try { form = await req.formData(); } catch { return out({ ok: false, error: "bad_request" }, 400); } }
  else b = await req.json().catch(() => ({}));
  const id = String((form ? form.get("crm_id") : b.crm_id) || "");
  if (!isUuid(id)) return out({ ok: false, error: "bad_request" }, 400);
  const { data: obj, error } = await supa.from("crm_objects").select("*").eq("id", id).maybeSingle();
  if (error) return out({ ok: false, error: "db" }, 500);
  if (!obj) return out({ ok: false, error: "not_found" }, 404);
  if (!("photos" in obj)) return out({ ok: false, error: "sql_needed", hint: "sql/052_crm_publish.sql" }, 409);
  const have = (Array.isArray(obj.photos) ? obj.photos : []).filter((p) => p && p.url);

  if (form) {
    const files = form.getAll("photo").filter((f) => f && typeof f.arrayBuffer === "function").slice(0, 5);
    if (!files.length) return out({ ok: false, error: "bad_request" }, 400);
    if (have.length >= MAX_PHOTOS) return out({ ok: false, error: "full", photos: have }, 409);
    const added = [];
    const seen = new Set(have.map((p) => p.hash).filter(Boolean));
    for (const f of files) {
      if (have.length + added.length >= MAX_PHOTOS) break;
      if (typeof f.size === "number" && f.size > 10 * 1024 * 1024) continue;
      const saved = await storeCrmPhoto(Buffer.from(await f.arrayBuffer()), "upload");
      if (saved && !seen.has(saved.hash)) { seen.add(saved.hash); added.push(saved); }
    }
    if (!added.length) return out({ ok: false, error: "type" }, 415);
    // Перечитываем список перед записью: файлы приходят параллельными запросами.
    const fresh = (await supa.from("crm_objects").select("photos").eq("id", id).maybeSingle()).data;
    const base = (Array.isArray(fresh?.photos) ? fresh.photos : have).filter((p) => p && p.url);
    const photos = [...base, ...added.filter((x) => !base.some((p) => p.hash && p.hash === x.hash))].slice(0, MAX_PHOTOS);
    const up = await supa.from("crm_objects").update({ photos, photo_note: null, updated_at: new Date().toISOString() }).eq("id", id);
    if (up.error) return out({ ok: false, error: noColumn(up.error) ? "sql_needed" : "db" }, 500);
    return out({ ok: true, added: added.length, photos });
  }

  if (typeof b.remove === "string") {
    const photos = have.filter((p) => p.url !== b.remove);
    if (photos.length === have.length) return out({ ok: false, error: "not_found" }, 404);
    const up = await supa.from("crm_objects").update({ photos, photo_note: null, updated_at: new Date().toISOString() }).eq("id", id);
    if (up.error) return out({ ok: false, error: "db" }, 500);
    return out({ ok: true, photos });
  }

  if (b.fetch === true || Array.isArray(b.photo_urls)) {
    if (!rateOk("phf:" + a.who, 20, 60e3)) return out({ ok: false, error: "limit" }, 429);
    const r = await importPhotos(obj, { urls: Array.isArray(b.photo_urls) ? b.photo_urls.map(String).slice(0, 20) : null });
    return out({ ok: r.ok, added: r.added, photos: r.photos, error: r.error }, r.ok ? 200 : 422);
  }
  return out({ ok: false, error: "bad_request" }, 400);
}
