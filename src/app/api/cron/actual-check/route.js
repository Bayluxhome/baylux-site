// Актуальность объявлений собственников (T-20261128-06, этап 2, п. 6). Логика: lib/ownerBot.js.
// Раз в день (vercel.json, 11:00 по Грузии): вопрос «Объявление актуально?» раз в неделю, напоминание за 14 дней
// до «свободна с» (r64, T-20261129-09) + событие «Освобождается» и задача за 14 дней в календаре Baylux,
// снятие с публикации (не удаление) после 7 дней без ответа.
// ACTUAL_CHECK=on в Vercel — для всех объявлений собственников (включать после «да» Дмитрия: это сообщения людям).
// Без переменной обход идёт только по тестовым объявлениям (is_test, со страницы /admin/tati-lab).
// Проверка сотрудником без ожидания недели: /api/cron/actual-check?id=<id объявления>&step=ask|off|remind
// (только супер-админ; объявление должно быть тестовым или его собственным).
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { runActualCheck, hourGe } from "@/lib/ownerBot";
import { revalidateListings } from "@/lib/cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;

async function tg(method, body) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch { return { ok: false }; }
}

async function run(req) {
  if (!supa || !TOKEN) return Response.json({ ok: false, error: "not_configured" });
  const url = new URL(req.url);
  const secret = process.env.CRON_SECRET;
  const byCron = !!secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`;
  const deps = { db: supa, tg };
  const forceId = url.searchParams.get("id");
  if (forceId) {
    const s = verifySession(cookies().get("bx_session")?.value);
    if (!isSuperAdmin(s)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
    if (!/^[A-Za-z0-9-]{1,40}$/.test(forceId)) return Response.json({ ok: false, error: "bad_id" }, { status: 400 });
    const { data: row } = await supa.from("listings").select("id,tg_user_id,is_test").eq("id", forceId).maybeSingle();
    if (!row) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    if (!row.tg_user_id) return Response.json({ ok: false, error: "no_telegram_owner" });
    if (row.is_test !== true && Number(row.tg_user_id) !== Number(s.id)) return Response.json({ ok: false, error: "only_test_or_own" }, { status: 403 });
    const out = await runActualCheck(deps, { forceId, forceStep: url.searchParams.get("step") || "ask" });
    revalidateListings();
    return Response.json(out);
  }
  if (!byCron) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  // Людям пишем только днём (правило: 22:00–09:00 не писать).
  const h = hourGe();
  if (h < 9 || h >= 22) return Response.json({ ok: true, skipped: "quiet_hours" });
  const all = String(process.env.ACTUAL_CHECK || "").toLowerCase() === "on";
  const out = await runActualCheck(deps, { all });
  if (out.removed) revalidateListings();
  return Response.json({ ...out, mode: all ? "all" : "test_only" });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
