// Приложение админки (T-20261129-06): подписка устройства на уведомления.
//   GET  — состояние: ключи внесены? открытый ключ, сколько устройств у сотрудника, нужна ли таблица.
//   POST { action } — subscribe { sub, lang } | unsubscribe { endpoint } | test («Проверить»).
// Доступ — любой сотрудник админки. Запросы, меняющие данные, принимаются только со страниц своего сайта.
import { cookies } from "next/headers";
import { verifySession, isAdmin } from "@/lib/session";
import { vapidConfig } from "@/lib/webpush";
import { saveSubscription, revokeSubscription, countDevices, pushUser, pushMsg } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function sameOrigin(req) {
  const o = req.headers.get("origin");
  if (!o) return true; // запрос из service worker или старого браузера: защищает cookie SameSite
  try { return new URL(o).host === (req.headers.get("x-forwarded-host") || req.headers.get("host")); } catch { return false; }
}

export async function GET() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) return json({ ok: false, error: "forbidden" }, 403);
  const cfg = vapidConfig();
  const dev = await countDevices(session);
  return json({ ok: true, configured: cfg.ok, problem: cfg.ok ? null : cfg.problem, publicKey: cfg.ok ? cfg.publicKey : null, devices: dev.n, sql: dev.sql });
}

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) return json({ ok: false, error: "forbidden" }, 403);
  if (!sameOrigin(req)) return json({ ok: false, error: "forbidden" }, 403);
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");

  if (action === "subscribe") {
    const r = await saveSubscription(session, b.sub, String(b.lang || ""), req.headers.get("user-agent") || "");
    return json(r, r.ok ? 200 : r.error === "bad_subscription" ? 400 : r.error === "sql_needed" ? 409 : 500);
  }
  if (action === "unsubscribe") {
    const r = await revokeSubscription(session, b.endpoint);
    return json(r, r.ok ? 200 : r.error === "sql_needed" ? 409 : 500);
  }
  if (action === "test") {
    const cfg = vapidConfig();
    if (!cfg.ok) return json({ ok: false, error: "not_configured", problem: cfg.problem }, 409);
    const r = await pushUser(session, pushMsg.test(), { mark: true, ttl: 600 });
    if (r.error) return json({ ok: false, error: r.error }, r.error === "sql_needed" ? 409 : 500);
    return json({ ok: r.sent > 0, sent: r.sent, failed: r.failed, statuses: r.statuses || [] });
  }
  return json({ ok: false, error: "bad_request" }, 400);
}
