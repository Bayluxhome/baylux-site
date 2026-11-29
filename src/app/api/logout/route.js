// Общий выход из аккаунта (T-20261129-17): одна точка для всех способов входа.
// Telegram, Google и вход по ссылке на почту дают одну и ту же cookie bx_session (отдельной
// Supabase-сессии в браузере у сайта нет), поэтому выход = снять её.
//   POST { endpoint? } — endpoint: адрес push-подписки этого устройства. Устройство отвязывается от
//   учётной записи (становится «без входа»): уведомления вышедшего человека на него больше не идут.
//   Сама подписка устройства не отключается и не удаляется; подписки Tati остаются за учётной записью.
// Только POST и только со страниц своего сайта: чужая страница не может разлогинить человека ссылкой.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession } from "@/lib/session";
import { pushUserKey, anonKey } from "@/lib/push";
import { endpointOk } from "@/lib/webpush";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CLEAR = "bx_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0";

function sameOrigin(req) {
  const o = req.headers.get("origin");
  if (!o) return true;
  try { return new URL(o).host === (req.headers.get("x-forwarded-host") || req.headers.get("host")); } catch { return false; }
}

export async function POST(req) {
  if (!sameOrigin(req)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const session = verifySession(cookies().get("bx_session")?.value);
  const b = await req.json().catch(() => ({}));
  const endpoint = String((b && b.endpoint) || "");
  const mine = pushUserKey(session);
  let push = "none";
  if (mine && endpoint && endpoint.length < 2000 && endpointOk(endpoint) && supa) {
    try {
      const { data, error } = await supa.from("push_subscriptions")
        .update({ user_key: anonKey(endpoint), perms: {}, updated_at: new Date().toISOString() })
        .eq("endpoint", endpoint).eq("user_key", mine).select("id");
      push = error ? "error" : data && data.length ? "unbound" : "none";
      if (error) console.error("logout push:", error.message);
    } catch (e) { console.error("logout push:", e?.message); push = "error"; }
  }
  return Response.json({ ok: true, push }, { headers: { "Set-Cookie": CLEAR, "Cache-Control": "no-store" } });
}
