// T-20261130-01: фото из чатов (WhatsApp Web / Telegram Web) для агентов — по образцу /api/agent-audio.
//   GET  (админ-сессия)                         → {ok, token} — пропуск на 15 минут (тот же, что у /api/agent-audio: подходит к обоим)
//   POST multipart {photo: File (1–5), crm_id?}  доступ: админ-сессия ИЛИ заголовок x-agent-token (пропуск выше)
//        с crm_id  → фото сразу в карточку объекта CRM (хранилище фото сайта, до 15, дубли по SHA-256 не добавляются;
//                    отметка проверки водяного знака сбрасывается) → {ok, added, photos}
//        без crm_id → временный файл agent-photo/… для папки Контент/объекты → {ok, files:[{path, url}]}, url живёт 15 минут
//   DELETE ?path=agent-photo/…                  → удалить временный файл, как только он скачан в папку
// Только JPEG / PNG / WebP (по содержимому файла), каждый до 10 МБ. CORS — только web.whatsapp.com и web.telegram.org.
import crypto from "crypto";
import { cookies } from "next/headers";
import { verifySession, isAdmin } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { storeCrmPhoto, sniffImage, isUuid, noColumn, rateOk, MAX_PHOTOS } from "@/lib/crmPublish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const BUCKET = "listing-photos";
const ORIGINS = ["https://web.telegram.org", "https://web.whatsapp.com"];
const TTL_MS = 15 * 60 * 1000;
const MAX_BYTES = 10 * 1024 * 1024;

// Тот же ключ, что в /api/agent-audio: один пропуск на голосовые и фото.
function key() {
  return crypto.createHash("sha256").update("agent-audio:" + (process.env.TELEGRAM_BOT_TOKEN || "")).digest();
}
function makeToken() {
  const exp = String(Date.now() + TTL_MS);
  return exp + "." + crypto.createHmac("sha256", key()).update(exp).digest("hex");
}
function tokenOk(t) {
  if (!t || !process.env.TELEGRAM_BOT_TOKEN) return false;
  const [exp, sig] = String(t).split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = crypto.createHmac("sha256", key()).update(exp).digest("hex");
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function cors(req) {
  const o = req.headers.get("origin") || "";
  return ORIGINS.includes(o)
    ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "x-agent-token", "Vary": "Origin" }
    : {};
}
function sessionOk() {
  return isAdmin(verifySession(cookies().get("bx_session")?.value));
}
const allowed = (req) => sessionOk() || tokenOk(req.headers.get("x-agent-token"));
const json = (req, body, status = 200) => Response.json(body, { status, headers: { ...cors(req), "Cache-Control": "no-store" } });

export async function OPTIONS(req) {
  return new Response(null, { status: 204, headers: cors(req) });
}

export async function GET(req) {
  if (!sessionOk()) return json(req, { ok: false, error: "forbidden" }, 403);
  return json(req, { ok: true, token: makeToken() });
}

export async function POST(req) {
  if (!allowed(req)) return json(req, { ok: false, error: "forbidden" }, 403);
  if (!supa) return json(req, { ok: false, error: "not_configured" }, 503);
  if (!rateOk("agent-photo", 120, 60e3)) return json(req, { ok: false, error: "limit" }, 429);
  let form;
  try { form = await req.formData(); } catch { return json(req, { ok: false, error: "bad_request" }, 400); }
  const files = form.getAll("photo").filter((f) => f && typeof f.arrayBuffer === "function").slice(0, 5);
  if (!files.length) return json(req, { ok: false, error: "no_file" }, 400);
  const bufs = [];
  let bad = 0;
  for (const f of files) {
    if (typeof f.size === "number" && f.size > MAX_BYTES) { bad++; continue; }
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length > MAX_BYTES || !sniffImage(buf)) { bad++; continue; }
    bufs.push(buf);
  }
  if (!bufs.length) return json(req, { ok: false, error: "type" }, 415);

  const crmId = String(form.get("crm_id") || "");
  if (crmId) {
    if (!isUuid(crmId)) return json(req, { ok: false, error: "bad_request" }, 400);
    const { data: obj, error } = await supa.from("crm_objects").select("*").eq("id", crmId).maybeSingle();
    if (error) return json(req, { ok: false, error: "db" }, 500);
    if (!obj) return json(req, { ok: false, error: "not_found" }, 404);
    if (!("photos" in obj)) return json(req, { ok: false, error: "sql_needed" }, 409);
    const have = (Array.isArray(obj.photos) ? obj.photos : []).filter((p) => p && p.url);
    if (have.length >= MAX_PHOTOS) return json(req, { ok: false, error: "full", photos: have }, 409);
    const seen = new Set(have.map((p) => p.hash).filter(Boolean));
    const added = [];
    for (const buf of bufs) {
      if (have.length + added.length >= MAX_PHOTOS) break;
      const hash = crypto.createHash("sha256").update(buf).digest("hex");
      if (seen.has(hash)) continue; // повтор того же фото (агент мог отправить дважды)
      const saved = await storeCrmPhoto(buf, "chat");
      if (saved) { seen.add(saved.hash); added.push(saved); }
    }
    // Перечитываем перед записью: параллельно могли добавить фото из карточки.
    const fresh = (await supa.from("crm_objects").select("photos").eq("id", crmId).maybeSingle()).data;
    const base = (Array.isArray(fresh?.photos) ? fresh.photos : have).filter((p) => p && p.url);
    const photos = [...base, ...added.filter((x) => !base.some((p) => p.hash && p.hash === x.hash))].slice(0, MAX_PHOTOS);
    if (added.length) {
      const up = await supa.from("crm_objects").update({ photos, photo_note: null, updated_at: new Date().toISOString() }).eq("id", crmId);
      if (up.error) return json(req, { ok: false, error: noColumn(up.error) ? "sql_needed" : "db" }, 500);
    }
    return json(req, { ok: true, added: added.length, skipped: bad + (bufs.length - added.length), photos });
  }

  const out = [];
  for (const buf of bufs) {
    const kind = sniffImage(buf);
    const path = `agent-photo/${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${kind.ext}`;
    const up = await supa.storage.from(BUCKET).upload(path, buf, { contentType: kind.mime });
    if (up.error) return json(req, { ok: false, error: "upload", files: out }, 500);
    const sg = await supa.storage.from(BUCKET).createSignedUrl(path, 15 * 60);
    if (sg.error || !sg.data?.signedUrl) return json(req, { ok: false, error: "sign", files: out }, 500);
    out.push({ path, url: sg.data.signedUrl });
  }
  return json(req, { ok: true, files: out, skipped: bad, expires_in: 900 });
}

export async function DELETE(req) {
  if (!allowed(req)) return json(req, { ok: false, error: "forbidden" }, 403);
  if (!supa) return json(req, { ok: false, error: "not_configured" }, 503);
  const path = new URL(req.url).searchParams.get("path") || "";
  if (!/^agent-photo\/[\w.-]+$/.test(path) || path.includes("..")) return json(req, { ok: false, error: "path" }, 400);
  const { error } = await supa.storage.from(BUCKET).remove([path]);
  return json(req, { ok: !error, error: error ? "delete" : undefined });
}
