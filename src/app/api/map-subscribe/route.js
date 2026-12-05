// «Подписаться на эту область» на карте (T-20261129-08 п. 4).
// POST { area: "широта,долгота;…", deal?: rent|sale|daily, max?: число (цена до, $), lang } → { ok, url }
// url = ссылка на бота (t.me/<бот>?start=s_<token>): человек нажимает Start, и подписка включается так же, как подписка из чата Tati
// (lib/chat/subscribe.js: согласие, первая подборка, «пауза», «стоп», /podpiski). Рассылка: cron sub-notify, поиск учитывает область.
// Контактов здесь нет: до нажатия Start в боте подписка не активна и никому ничего не шлёт.
import { supa } from "@/lib/supabase";
import { createSubscription } from "@/lib/chat/subscribe";
import { parseArea } from "@/lib/geo/area";
import { utmFromReq, recordUtm } from "@/lib/utmEvents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const hits = new Map(); // ip → [время]: не больше 8 ссылок в час с одного адреса (память инстанса, защита от очевидного спама)
function allowed(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (arr.length >= 8) { hits.set(ip, arr); return false; }
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

export async function POST(req) {
  const no = (error, status = 400) => Response.json({ ok: false, error }, { status, headers: { "Cache-Control": "no-store" } });
  if (!supa) return no("not_available", 503);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return no("bad_request");
  const area = String(body.area || "").trim();
  if (!parseArea(area)) return no("bad_area");
  const ip = ((req.headers.get("x-forwarded-for") || "").split(",")[0] || req.headers.get("x-real-ip") || "unknown").trim();
  if (!allowed(ip)) return no("rate", 429);
  const deal = ["rent", "sale", "daily"].includes(body.deal) ? body.deal : "";
  const max = Math.round(Number(body.max) || 0);
  const lang = ["ru", "en", "ka"].includes(body.lang) ? body.lang : "ru";
  const ctx = { lang };
  const input = { area, ...(deal ? { deal } : {}), ...(deal && max > 0 && max < 1e8 ? { budget_max: max } : {}) };
  const res = await createSubscription(supa, input, ctx).catch(() => null);
  if (!res || !res.ok || !ctx.subscribeUrl) return no("not_available", 503);
  await recordUtm([{ kind: "subscription", ref: ctx.subscribeToken, utm: utmFromReq(req) }]); // T-20261205-01
  return Response.json({ ok: true, url: ctx.subscribeUrl }, { headers: { "Cache-Control": "no-store" } });
}
