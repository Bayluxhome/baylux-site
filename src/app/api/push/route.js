// Приложение Baylux для всех (T-20261129-06, этап 2): уведомления на устройстве клиента.
//   GET  → { ok, configured, publicKey, in } — можно ли включить уведомления и вошёл ли человек.
//   POST { action }:
//     subscribe   { sub, lang, token?, old? } — сохранить устройство; token (из кнопки подписки в чате Tati) привязывает
//                 эту подписку к устройству: новые квартиры по ней придут уведомлением.
//     unsubscribe { endpoint }               — выключить уведомления на этом устройстве.
//     test        { endpoint }               — тестовое уведомление на это устройство.
//     subs        { endpoint }               — подписки Tati, которые приходят на это устройство.
//     sub_stop | sub_resume { endpoint, id } — остановить / вернуть одну подписку.
// Вход не обязателен: без входа устройство узнаётся по адресу своей подписки (его знают только оно и сервер).
// Сотрудник админки при сохранении получает свои права, как в /api/admin/push.
// Запросы принимаются только со страниц своего сайта; с одного адреса не больше 40 за 10 минут.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession } from "@/lib/session";
import { vapidConfig } from "@/lib/webpush";
import { ipOf } from "@/lib/chat/guard";
import { subLabel } from "@/lib/chat/subscribe";
import { saveDevice, deviceByEndpoint, revokeEndpoint, bindSubToken, bindTelegramSubs, listPushSubs, pushDevice, pushMsg, pushUserKey } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const LANGS = ["ru", "en", "ka"];

function sameOrigin(req) {
  const o = req.headers.get("origin");
  if (!o) return true; // запрос из service worker или старого браузера
  try { return new URL(o).host === (req.headers.get("x-forwarded-host") || req.headers.get("host")); } catch { return false; }
}
const hits = new Map();
function rateOk(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60e3);
  if (arr.length >= 40) return false;
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}
const subItems = (rows, lang) => {
  const now = Date.now();
  return rows.filter((s) => s.active || (s.stopped_at && now - new Date(s.stopped_at).getTime() < 60 * 864e5)).slice(0, 10)
    .map((s) => ({ id: s.id, label: subLabel(s.query, LANGS.includes(lang) ? lang : s.lang), state: !s.active ? "off" : s.paused_until && new Date(s.paused_until).getTime() > now ? "paused" : "on" }));
};

export async function GET() {
  const session = verifySession(cookies().get("bx_session")?.value);
  const cfg = vapidConfig();
  return json({ ok: true, configured: cfg.ok, publicKey: cfg.ok ? cfg.publicKey : null, in: !!session });
}

export async function POST(req) {
  if (!sameOrigin(req)) return json({ ok: false, error: "forbidden" }, 403);
  if (!rateOk(ipOf(req))) return json({ ok: false, error: "rate" }, 429);
  const session = verifySession(cookies().get("bx_session")?.value);
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");
  const lang = LANGS.includes(String(b.lang || "")) ? String(b.lang) : "";

  if (action === "subscribe") {
    if (!vapidConfig().ok) return json({ ok: false, error: "not_configured" }, 409);
    const r = await saveDevice(session, b.sub, lang, req.headers.get("user-agent") || "", String(b.old || ""));
    if (!r.ok) return json(r, r.error === "bad_subscription" ? 400 : r.error === "sql_needed" ? 409 : 500);
    const out = { ok: true };
    if (b.token) { const x = await bindSubToken(r.user_key, String(b.token)); out.bound = x.ok; if (!x.ok) out.bind_error = x.error; }
    // Вход через Telegram: действующие подписки этого Telegram приходят и в приложение.
    if (session && session.id != null && pushUserKey(session) === r.user_key) { const x = await bindTelegramSubs(r.user_key, session.id); if (x.error === "sql_needed") out.subs_sql = true; }
    return json(out);
  }

  const endpoint = String(b.endpoint || "");
  if (action === "unsubscribe") {
    const r = await revokeEndpoint(endpoint);
    return json(r, r.ok ? 200 : 400);
  }
  const dev = await deviceByEndpoint(endpoint);
  if (!dev) return json({ ok: false, error: "no_device" }, 404);

  if (action === "test") {
    if (!vapidConfig().ok) return json({ ok: false, error: "not_configured" }, 409);
    const r = await pushDevice(dev, pushMsg.testClient(), { mark: true, ttl: 600 });
    return json({ ok: r.sent > 0, sent: r.sent || 0, statuses: r.statuses || [] });
  }
  if (action === "subs") {
    const r = await listPushSubs(dev.user_key);
    return json({ ok: true, sql: r.error === "sql_needed", items: subItems(r.rows, lang) });
  }
  if (action === "sub_stop" || action === "sub_resume") {
    const id = Number(b.id);
    if (!Number.isInteger(id) || !supa) return json({ ok: false, error: "bad_request" }, 400);
    const { data: sub } = await supa.from("chat_subscriptions").select("*").eq("id", id).maybeSingle();
    if (!sub || !sub.push_user || sub.push_user !== dev.user_key) return json({ ok: false, error: "not_found" }, 404);
    const upd = action === "sub_stop" ? { active: false, stopped_at: new Date().toISOString() } : { active: true, stopped_at: null };
    const { error } = await supa.from("chat_subscriptions").update(upd).eq("id", id);
    if (error) return json({ ok: false, error: "db" }, 500);
    const r = await listPushSubs(dev.user_key);
    return json({ ok: true, items: subItems(r.rows, lang) });
  }
  return json({ ok: false, error: "bad_request" }, 400);
}
