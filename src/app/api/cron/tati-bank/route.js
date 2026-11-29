// Ночной прогон банка проверок Tati (T-20261129-04, этап 4).
// Расписание (vercel.json): каждую минуту с 23:00 до 23:59 UTC = 03:00–03:59 по Тбилиси; минута = номер куска (0–59),
// один вызов = один кусок (~9 сценариев, ~10 запросов в чат). Весь банк проходит за час.
// Включение: переменная TATI_BANK=on в Vercel (по умолчанию выключено: прогон тратит токены Anthropic, нужно «да» Дмитрия).
// Тестовый режим чата: заголовок x-hanna-test = HANNA_TEST_TOKEN (без него ночной прогон не стартует).
// Вручную (только супер-админ, в браузере): /api/cron/tati-bank?slice=0..59&run=<метка>   → прогнать один кусок сейчас;
//                                          /api/cron/tati-bank?info=1                     → размер банка и состояние.
// Итог: строка в chat_logs (conversation_id = bank-<прогон>), сводка в «Журнал Tati» → «Проверки».
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { BANK, SECTIONS, SLICES, runSlice, tbilisiDay, bankRequests } from "@/lib/tatiBank";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req) {
  const url = new URL(req.url), sp = url.searchParams;
  const secret = process.env.CRON_SECRET;
  const byCron = !!secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`;
  const admin = !byCron && isSuperAdmin(verifySession(cookies().get("bx_session")?.value));
  if (!byCron && !admin) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const on = String(process.env.TATI_BANK || "").toLowerCase() === "on";
  const token = String(process.env.HANNA_TEST_TOKEN || "");
  if (sp.get("info") === "1") return Response.json({ ok: true, on, token: token.length >= 16, items: BANK.length, requests: bankRequests(), slices: SLICES, sections: SECTIONS });
  if (byCron && !on) return Response.json({ ok: true, skipped: "off" });
  if (!supa) return Response.json({ ok: false, error: "not_configured" });

  // Кусок: по расписанию = текущая минута часа; вручную = параметр slice.
  const manual = sp.get("slice");
  const n = manual != null && manual !== "" ? parseInt(manual, 10) : new Date().getUTCMinutes();
  if (!Number.isInteger(n) || n < 0 || n >= SLICES) return Response.json({ ok: false, error: "bad_slice" }, { status: 400 });
  const label = String(sp.get("run") || "");
  const run = admin && /^[A-Za-z0-9_-]{3,24}$/.test(label) ? label : tbilisiDay() + (admin ? "-hand" : "");

  // Тестовый режим: по расписанию только токен; у супер-админа без токена подойдёт его сессия (x-tati-eval, как у /admin/tati-eval).
  let headers = null;
  if (token.length >= 16) headers = { "x-hanna-test": token };
  else if (admin) headers = { "x-tati-eval": "1", cookie: req.headers.get("cookie") || "" };
  if (!headers) return Response.json({ ok: false, error: "no_test_token", hint: "HANNA_TEST_TOKEN" });

  const out = await runSlice(n, { base: url.origin, headers, run, budgetMs: 50000 });
  if (out.notTest) return Response.json({ ok: false, error: "not_test_mode", hint: "сайт не подтвердил тестовый режим, прогон остановлен", requests: out.requests });
  const body = { v: 1, run, slice: n, rows: out.rows, skipped: out.skipped, usage: out.usage, requests: out.requests };
  const row = { conversation_id: `bank-${run}`, lang: null, user_text: `slice ${n}`, reply: JSON.stringify(body), tools: ["test", "bank"], error: null };
  const { error: e1 } = await supa.from("chat_logs").insert({ ...row, test: true, ms: out.ms });
  if (e1) { const { error: e2 } = await supa.from("chat_logs").insert(row); if (e2) return Response.json({ ok: false, error: "log_failed", pass: out.rows.filter((r) => r.p).length, done: out.rows.length }); }
  return Response.json({ ok: true, run, slice: n, done: out.rows.length, pass: out.rows.filter((r) => r.p).length, skipped: out.skipped.length, requests: out.requests, ms: out.ms, usage: out.usage, fails: out.rows.filter((r) => !r.p).map((r) => ({ id: r.id, f: r.f })) });
}
