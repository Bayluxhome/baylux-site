// Журнал Tati (T-20261128-08): оценка ответа помощника и заметка «как надо было».
// POST { id, rating: 1 | -1 | 0 (снять), note? } → { ok }. Только супер-админ.
// Колонки rating / staff_note / rated_by / rated_at добавляет sql/044_chat_logs_rating.sql;
// пока он не выполнен, отвечаем sql_needed. Строки журнала не удаляются и текст диалога не меняется.
import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { supa } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const b = await req.json().catch(() => ({}));
  const id = parseInt(b.id, 10);
  if (!Number.isFinite(id) || id <= 0) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  const patch = {};
  if (b.rating !== undefined) {
    const r = Number(b.rating);
    if (![1, -1, 0].includes(r)) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
    patch.rating = r === 0 ? null : r;
  }
  if (b.note !== undefined) patch.staff_note = String(b.note || "").trim().slice(0, 2000) || null;
  if (!Object.keys(patch).length) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  patch.rated_by = session.email || (session.id != null ? `tg:${session.id}` : "?");
  patch.rated_at = new Date().toISOString();
  const { data, error } = await supa.from("chat_logs").update(patch).eq("id", id).select("id");
  if (error) {
    const missing = /rating|staff_note|rated_by|rated_at|column|schema cache/i.test(String(error.message || ""));
    return Response.json({ ok: false, error: missing ? "sql_needed" : "db" }, { status: missing ? 409 : 500 });
  }
  if (!data || !data.length) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  return Response.json({ ok: true });
}
