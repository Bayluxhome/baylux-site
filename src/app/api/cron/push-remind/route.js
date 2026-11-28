// Напоминания календаря в приложение админки (T-20261129-06). Каждые 5 минут (vercel.json).
// Берёт свои события и задачи календаря (calendar_events) с напоминанием «за N минут» и шлёт уведомление
// всем сотрудникам с включёнными уведомлениями. Повторяющиеся события разворачиваются по RRULE.
// «Весь день»: напоминание считается от 09:00 Батуми этого дня. Дважды не приходит: ключ в push_sent.
// Нет ключей VAPID или таблиц sql/048_push.sql — ничего не делает.
// Проверка без отправки (только супер-админ, в браузере): /api/cron/push-remind?dry=1
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { vapidConfig } from "@/lib/webpush";
import { pushStaff, pushMsg, noPushTable } from "@/lib/push";
import { H4 } from "@/lib/calendar";
import { dueOccurrences, WINDOW, ALLDAY_AT, MAX_REMIND } from "@/lib/pushRemind";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req) {
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const secret = process.env.CRON_SECRET;
  if (dry) { if (!isSuperAdmin(verifySession(cookies().get("bx_session")?.value))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 }); }
  else if (!secret || (req.headers.get("authorization") || "") !== `Bearer ${secret}`) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  const cfg = vapidConfig();
  if (!cfg.ok && !dry) return Response.json({ ok: true, skipped: cfg.problem });

  const now = Date.now(), nowW = now + H4;
  const q = () => supa.from("calendar_events").select("id,title,kind,done,done_dates,start_at,all_day,location,remind_min,rrule,exdates").is("deleted_at", null).not("remind_min", "is", null);
  const a = await q().is("rrule", null).gt("start_at", new Date(now - WINDOW - ALLDAY_AT).toISOString()).lte("start_at", new Date(now + MAX_REMIND).toISOString()).limit(2000);
  if (a.error) return Response.json({ ok: false, error: noPushTable(a.error) || /column/i.test(a.error.message || "") ? "sql_needed" : "db", hint: "sql/041_calendar.sql" });
  const b = await q().not("rrule", "is", null).lte("start_at", new Date(now + MAX_REMIND).toISOString()).limit(1000);
  if (b.error) return Response.json({ ok: false, error: "db" });

  const due = [];
  for (const r of [...(a.data || []), ...(b.data || [])]) {
    if (!r.rrule && r.kind === "task" && r.done) continue;
    for (const occ of dueOccurrences(r, nowW)) due.push({ r, occ });
  }
  if (dry) return Response.json({ ok: true, dry: true, keys: cfg.ok ? "ok" : cfg.problem, due: due.map((d) => ({ title: d.r.title, start: d.occ, remind_min: d.r.remind_min })) });

  let sent = 0, skipped = 0;
  for (const { r, occ } of due.slice(0, 50)) {
    // Сначала отметка «отправлено» (уникальный ключ): параллельный или повторный запуск второй раз не пошлёт.
    const { error } = await supa.from("push_sent").insert({ key: `cal:${r.id}:${occ}:${r.remind_min}` });
    if (error) {
      if (noPushTable(error)) return Response.json({ ok: false, error: "sql_needed", hint: "sql/048_push.sql" });
      skipped++; continue;
    }
    const when = r.all_day ? occ.slice(8, 10) + "." + occ.slice(5, 7) : `${occ.slice(8, 10)}.${occ.slice(5, 7)} ${occ.slice(11, 16)}`;
    const res = await pushStaff(null, pushMsg.calendar({ id: r.id, title: r.title, when, location: r.location }), { ttl: 3600 });
    sent += res.sent || 0;
  }
  return Response.json({ ok: true, due: due.length, sent, skipped });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
