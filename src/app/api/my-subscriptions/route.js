// Подписки на подборки Tati в личном кабинете (T-20261129-03 п. 6).
// GET  → { ok, items: [{ id, label, state: on|paused|off, until }] } — подписки Telegram-аккаунта, под которым вошли на сайт.
// POST { id, action: "pause" | "stop" | "resume" } → то же, что кнопки в боте (lib/chat/subscribe.js).
// Видит и меняет только свои подписки (chat_id подписки = Telegram-id сессии). Вход по почте: список пуст.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession } from "@/lib/session";
import { getLang } from "@/lib/serverLang";
import { subLabel, PAUSE_DAYS } from "@/lib/chat/subscribe";
import { pushUserKey } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function tgId() {
  const s = verifySession(cookies().get("bx_session")?.value);
  const id = s && /^\d{3,15}$/.test(String(s.id ?? "")) ? Number(s.id) : 0;
  return { session: s, id, key: pushUserKey(s) };
}
// Подписки человека: его Telegram (chat_id) и те, что приходят уведомлением в приложение (push_user, sql/049;
// так подписки видит и вошедший по почте или Google). Колонки push_user ещё нет → только Telegram, как раньше.
async function list(id, lang, key) {
  const q = () => supa.from("chat_subscriptions").select("*").order("created_at", { ascending: false }).limit(20);
  const a = id ? (await q().eq("chat_id", id)).data || [] : [];
  const b = key ? (await q().eq("push_user", key)).data || [] : [];
  const seen = new Set();
  const data = [...a, ...b].filter((s) => !seen.has(s.id) && seen.add(s.id)).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
  const now = Date.now();
  return (data || []).filter((s) => s.active || (s.stopped_at && now - new Date(s.stopped_at).getTime() < 60 * 864e5)).slice(0, 10).map((s) => {
    const paused = s.active && s.paused_until && new Date(s.paused_until).getTime() > now;
    return { id: s.id, label: subLabel(s.query, lang), state: !s.active ? "off" : paused ? "paused" : "on", until: paused ? s.paused_until : null };
  });
}

export async function GET() {
  const { session, id, key } = tgId();
  if (!session) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!supa || (!id && !key)) return Response.json({ ok: true, items: [] });
  return Response.json({ ok: true, items: await list(id, getLang(), key) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req) {
  const { session, id, key } = tgId();
  if (!session) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!supa || (!id && !key)) return Response.json({ ok: false, error: "no_telegram" }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  const subId = Number(body.id);
  const action = String(body.action || "");
  if (!Number.isInteger(subId) || !["pause", "stop", "resume"].includes(action)) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  const { data: sub } = await supa.from("chat_subscriptions").select("*").eq("id", subId).maybeSingle();
  const mine = sub && ((id && String(sub.chat_id) === String(id)) || (key && sub.push_user && sub.push_user === key));
  if (!mine) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  const now = new Date();
  let error = null;
  if (action === "pause") ({ error } = await supa.from("chat_subscriptions").update({ paused_until: new Date(now.getTime() + PAUSE_DAYS * 864e5).toISOString() }).eq("id", subId));
  else if (action === "stop") ({ error } = await supa.from("chat_subscriptions").update({ active: false, stopped_at: now.toISOString() }).eq("id", subId));
  else {
    ({ error } = await supa.from("chat_subscriptions").update({ active: true, stopped_at: null, paused_until: null }).eq("id", subId));
    if (error) ({ error } = await supa.from("chat_subscriptions").update({ active: true, stopped_at: null }).eq("id", subId));
  }
  if (error) return Response.json({ ok: false, error: action === "pause" ? "pause_unavailable" : "db" }, { status: 200 });
  return Response.json({ ok: true, items: await list(id, getLang(), key) });
}
