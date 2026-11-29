// Статус подписки на подборки в Telegram для чата Tati на сайте (T-20261128-06, Дмитрий 29.11 04:22).
//
// GET ?t=<токен из ссылки https://t.me/<бот>?start=s_<токен>> → { ok:true, active:true|false }.
// active = человек нажал «Старт» в боте (у подписки есть chat_id и она включена). Больше ничего не отдаём.
// Токен случайный (72 бита) и известен только тому, кому Tati показала кнопку; лимит по IP как первый рубеж.
import { supa } from "@/lib/supabase";
import { ipOf } from "@/lib/chat/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_10MIN = 300; // проверок с одного IP за 10 минут (страница спрашивает раз в 3 с, пока ждёт «Старт»)
const hits = new Map();
const TOKEN_RE = /^[A-Za-z0-9_-]{8,40}$/;

function rateOk(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60e3);
  if (arr.length >= PER_10MIN) return false;
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

export async function GET(req) {
  const h = { "cache-control": "no-store" };
  const token = new URL(req.url).searchParams.get("t") || "";
  if (!TOKEN_RE.test(token)) return Response.json({ ok: false, error: "bad_request" }, { status: 400, headers: h });
  if (!supa) return Response.json({ ok: false, error: "not_available" }, { headers: h });
  if (!rateOk(ipOf(req))) return Response.json({ ok: false, error: "rate" }, { status: 429, headers: h });
  const { data, error } = await supa.from("chat_subscriptions").select("active, chat_id").eq("token", token).maybeSingle();
  if (error) return Response.json({ ok: false, error: "db" }, { headers: h });
  return Response.json({ ok: true, active: !!(data && data.active && data.chat_id) }, { headers: h });
}
