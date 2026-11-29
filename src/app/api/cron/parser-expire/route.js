// Отказ от парсинга (T-20261129-01, п. 3): спарсенные объявления старше 30 дней.
// С сайта их скрывает показ (data/source.js) при PARSER_MAX_DAYS=30. Этот cron переводит их в базе в статус
// «expired» (не удаляет). ВЫКЛЮЧЕНО, пока в Vercel нет PARSER_EXPIRE=on: первое массовое снятие только после
// подтверждения Мозга. Счёт без изменений (супер-админ, в браузере): /api/cron/parser-expire?dry=1
// Вернуть снятые: update listings set status='approved' where status='expired' (файлом, через Мозга).
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { parserMaxDays } from "@/lib/tier";
import { invalidateBuildings } from "@/data/source";
import { runSilenceOff } from "@/lib/parserCheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function count(q) { const { count: n, error } = await q; return error ? null : (n || 0); }

async function run(req) {
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const secret = process.env.CRON_SECRET;
  const byCron = !!secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`;
  if (dry) { if (!isSuperAdmin(verifySession(cookies().get("bx_session")?.value))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 }); }
  else if (!byCron) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const days = parserMaxDays() || 30;
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const base = () => supa.from("listings").select("id", { count: "exact", head: true }).eq("status", "approved");
  const parsed = (q) => q.not("source_url", "is", null).neq("source_url", "").or("managed_by_baylux.is.null,managed_by_baylux.eq.false");
  const stats = {
    approved: await count(base()),
    parsed: await count(parsed(base())),
    parsed_old: await count(parsed(base()).lt("created_at", cutoff)),
    parsed_fresh: await count(parsed(base()).gte("created_at", cutoff)),
  };
  if (dry) return Response.json({ ok: true, dry: true, days, cutoff, ...stats, hide_on_site: parserMaxDays() > 0, on: String(process.env.PARSER_EXPIRE || "").toLowerCase() === "on" });
  // Очередь «Парсинг: проверка» (решение Дмитрия 29.11 01:27): 7 дней тишины после «Написали» → объявления контакта
  // снимаются с публикации (status = rejected, не удаляются). Выключить: PARSER_CHECK_AUTO=off в Vercel.
  let silence = { skipped: "off" };
  if (String(process.env.PARSER_CHECK_AUTO || "on").toLowerCase() !== "off") {
    try { silence = await runSilenceOff(supa); } catch (e) { silence = { ok: false, error: String(e?.message || e).slice(0, 120) }; }
    if (silence.removed) invalidateBuildings();
  }
  if (String(process.env.PARSER_EXPIRE || "").toLowerCase() !== "on") return Response.json({ ok: true, skipped: "off", days, silence, ...stats });

  // Снимаем порциями (не больше 2000 за запуск), ничего не удаляя.
  let changed = 0, err = "";
  for (let i = 0; i < 4; i++) {
    const { data: ids, error: e1 } = await parsed(supa.from("listings").select("id").eq("status", "approved")).lt("created_at", cutoff).limit(500);
    if (e1) { err = e1.message; break; }
    if (!ids || !ids.length) break;
    const { error: e2 } = await supa.from("listings").update({ status: "expired" }).in("id", ids.map((x) => x.id));
    if (e2) { err = e2.message; break; }
    changed += ids.length;
  }
  if (changed) invalidateBuildings();
  if (err) console.error("parser-expire:", err);
  return Response.json({ ok: !err, changed, days, ...(err ? { error: err.slice(0, 200) } : {}), ...stats });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
