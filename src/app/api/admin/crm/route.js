// CRM (T-20261128-02, часть Б): создание и правка собственников, объектов, показов.
// Право — «CRM» (crm). Удаления нет: записи только создаются и правятся.
// Таблицы создаёт sql/039_crm.sql; пока он не выполнен, отвечаем sql_needed.
import { cookies } from "next/headers";
import { verifySession, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { CRM, crmClean } from "@/lib/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!can(session, "crm")) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });

  const b = await req.json().catch(() => ({}));
  const entity = String(b.entity || "");
  const def = CRM[entity];
  if (!def) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  const id = b.id ? String(b.id) : "";
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });

  const { patch, error: field } = crmClean(entity, b.data || {}, { partial: !!id });
  if (field) return Response.json({ ok: false, error: "bad_field", field }, { status: 400 });
  if (!Object.keys(patch).length) return Response.json({ ok: false, error: "bad_request" }, { status: 400 });

  const who = session.email || (session.id != null ? `tg:${session.id}` : "?");
  patch.updated_at = new Date().toISOString();

  const q = id
    ? supa.from(def.table).update(patch).eq("id", id).select("*").maybeSingle()
    : supa.from(def.table).insert({ ...patch, created_by: who }).select("*").maybeSingle();
  const { data, error } = await q;
  if (error) {
    const noTable = /does not exist|schema cache|relation|could not find/i.test(String(error.message || ""));
    return Response.json({ ok: false, error: noTable ? "sql_needed" : "db" }, { status: noTable ? 409 : 500 });
  }
  if (!data) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  return Response.json({ ok: true, row: data });
}
