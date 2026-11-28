// CRM (T-20261128-02, часть Б): создание и правка собственников, объектов, показов.
// Право — «CRM» (crm). Удаления нет: записи только создаются и правятся.
// Таблицы создаёт sql/039_crm.sql; пока он не выполнен, отвечаем sql_needed.
import { cookies } from "next/headers";
import { verifySession, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { CRM, crmClean } from "@/lib/crm";
import { pushStaff, pushMsg } from "@/lib/push";
import { isoToWall } from "@/lib/calendar";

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

  // Показ: прежнее время нужно, чтобы уведомлять только о переносе, а не о любой правке (T-20261129-06).
  let showBefore = null;
  if (id && entity === "showings") { try { showBefore = (await supa.from(def.table).select("show_at").eq("id", id).maybeSingle()).data; } catch { /* без уведомления */ } }

  const q = id
    ? supa.from(def.table).update(patch).eq("id", id).select("*").maybeSingle()
    : supa.from(def.table).insert({ ...patch, created_by: who }).select("*").maybeSingle();
  const { data, error } = await q;
  if (error) {
    const noTable = /does not exist|schema cache|relation|could not find/i.test(String(error.message || ""));
    return Response.json({ ok: false, error: noTable ? "sql_needed" : "db" }, { status: noTable ? 409 : 500 });
  }
  if (!data) return Response.json({ ok: false, error: "not_found" }, { status: 404 });

  // Уведомление в приложение админки: назначен новый показ или изменено его время (только будущие показы).
  try {
    const ms = data.show_at ? new Date(data.show_at).getTime() : NaN;
    const moved = !id || (showBefore && new Date(showBefore.show_at || 0).getTime() !== ms);
    if (entity === "showings" && ms > Date.now() - 3600e3 && moved) {
      const w = isoToWall(data.show_at);
      const obj = data.object_id ? (await supa.from("crm_objects").select("address").eq("id", data.object_id).maybeSingle()).data : null;
      const cli = data.client_id ? (await supa.from("clients").select("name").eq("id", data.client_id).maybeSingle()).data : null;
      await pushStaff("crm", pushMsg.showing({ id: data.id, when: `${w.slice(8, 10)}.${w.slice(5, 7)} ${w.slice(11, 16)}`, address: obj?.address, client: cli?.name }, !id));
    }
  } catch (e) { console.error("crm push:", e?.message); }

  return Response.json({ ok: true, row: data });
}
