// Календарь Baylux (T-20261128-05): API админки.
//   GET  ?start=&end=[&refs=1] — все слои за период (+ справочники для формы).
//   POST { action } — create | update | detach («только это») | split («это и следующие») | delete | done | ical | ical_reset.
// Доступ — любой сотрудник админки (как у /admin); слои CRM и заявок — по правам crm / leads.
// Удаление — пометка deleted_at: строки из базы не удаляются. Таблицы создаёт sql/041_calendar.sql.
import crypto from "crypto";
import { cookies } from "next/headers";
import { verifySession, isAdmin, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { DAY, wms, mswall, cleanEvent, rowOut, ruleUntilBefore, isoToWall } from "@/lib/calendar";
import { loadOwn, loadShowings, loadFreeing, loadLeadsDue, loadGoogle } from "@/lib/calendarData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const UUID = /^[0-9a-f-]{36}$/i;
const OCC = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/;
const noTable = (e) => /does not exist|schema cache|relation|could not find|column/i.test(String(e?.message || ""));
const dbErr = (e) => json({ ok: false, error: noTable(e) ? "sql_needed" : "db" }, noTable(e) ? 409 : 500);
const userKey = (s) => s.email ? String(s.email).toLowerCase() : `tg:${s.id}`;

export async function GET(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) return json({ ok: false, error: "forbidden" }, 403);
  const sp = new URL(req.url).searchParams;
  const from = String(sp.get("start") || "").slice(0, 10), to = String(sp.get("end") || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ ok: false, error: "bad_request" }, 400);
  const span = (wms(to) - wms(from)) / DAY;
  if (!(span > 0) || span > 70) return json({ ok: false, error: "bad_request" }, 400);
  const canCrm = can(session, "crm"), canLeads = can(session, "leads");
  const none = { state: "forbidden", rows: [] };

  const [own, showings, freeing, leads, google] = await Promise.all([
    loadOwn(from, to),
    canCrm ? loadShowings(from, to) : none,
    canCrm ? loadFreeing(from, to) : none,
    canLeads ? loadLeadsDue(from, to) : none,
    loadGoogle(from, to),
  ]);

  let refs;
  if (sp.get("refs") === "1" && supa) {
    refs = { objects: [], clients: [], leads: [] };
    try {
      if (canCrm) {
        refs.objects = ((await supa.from("crm_objects").select("id, address, rooms").order("address").limit(1000)).data || []).map((o) => ({ id: o.id, label: [o.address, o.rooms].filter(Boolean).join(" · ") }));
        refs.clients = ((await supa.from("clients").select("id, name, phone").order("name").limit(1000)).data || []).map((c) => ({ id: c.id, label: (c.name || "—") + (c.phone ? ` · ${c.phone}` : "") }));
      }
      if (canLeads) refs.leads = ((await supa.from("leads").select("id, name, type, created_at").in("status", ["new", "in_work"]).order("created_at", { ascending: false }).limit(300)).data || []).map((l) => ({ id: l.id, label: `${isoToWall(l.created_at, true).slice(5).split("-").reverse().join(".")} · ${l.name || "—"}${l.type ? " · " + l.type : ""}` }));
    } catch { /* справочники не обязательны */ }
  }

  return json({
    ok: true,
    own: own.rows, showings: showings.rows, freeing: freeing.rows, leads: leads.rows, google: google.rows,
    sources: { own: own.state, showings: showings.state, freeing: freeing.state, leads: leads.state, google: google.state },
    refs,
  });
}

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) return json({ ok: false, error: "forbidden" }, 403);
  if (!supa) return json({ ok: false, error: "not_configured" }, 503);
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");
  const who = userKey(session);
  const now = new Date().toISOString();
  const T = "calendar_events";

  // ── личная ссылка iCal ──
  if (action === "ical" || action === "ical_reset") {
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "bayluxhome.com";
    const mk = (token) => json({ ok: true, url: `https://${host}/api/calendar/ical/${token}`, webcal: `webcal://${host}/api/calendar/ical/${token}` });
    if (action === "ical") {
      const { data, error } = await supa.from("calendar_tokens").select("token").eq("user_key", who).is("revoked_at", null).order("created_at", { ascending: false }).limit(1);
      if (error) return dbErr(error);
      if (data && data[0]) return mk(data[0].token);
    } else {
      const { error } = await supa.from("calendar_tokens").update({ revoked_at: now }).eq("user_key", who).is("revoked_at", null);
      if (error) return dbErr(error);
    }
    const token = crypto.randomBytes(24).toString("base64url");
    const { error } = await supa.from("calendar_tokens").insert({ token, user_key: who, perms: { crm: can(session, "crm"), leads: can(session, "leads") } });
    if (error) return dbErr(error);
    return mk(token);
  }

  const id = b.id ? String(b.id) : "";
  if (action !== "create" && !UUID.test(id)) return json({ ok: false, error: "bad_request" }, 400);
  const occ = b.occ ? String(b.occ) : "";
  if (occ && !OCC.test(occ)) return json({ ok: false, error: "bad_request" }, 400);

  const insert = async (row, seriesId) => {
    const { data, error } = await supa.from(T).insert({ ...row, series_id: seriesId || null, created_by: who, updated_at: now }).select("*").maybeSingle();
    return error ? { error } : { row: data };
  };
  const master = async () => {
    const { data, error } = await supa.from(T).select("*").eq("id", id).is("deleted_at", null).maybeSingle();
    return error ? { error } : { m: data };
  };

  if (action === "create") {
    const { row, error: field } = cleanEvent(b.data);
    if (field) return json({ ok: false, error: "bad_field", field }, 400);
    const r = await insert(row);
    if (r.error) return dbErr(r.error);
    return json({ ok: true, row: rowOut(r.row) });
  }

  const { m, error: mErr } = await master();
  if (mErr) return dbErr(mErr);
  if (!m) return json({ ok: false, error: "not_found" }, 404);

  if (action === "update") {
    const { row, error: field } = cleanEvent(b.data);
    if (field) return json({ ok: false, error: "bad_field", field }, 400);
    // правило сменили или сняли — старые исключения и отметки повторов теряют смысл только при снятии повтора
    const patch = { ...row, updated_at: now };
    if (!row.rrule) { patch.exdates = []; patch.done_dates = []; }
    else if (m.rrule) {
      // серию сдвинули по времени — исключения и отметки «выполнено» едут вместе с ней
      const delta = wms(isoToWall(row.start_at, row.all_day)) - wms(isoToWall(m.start_at, m.all_day));
      if (!!m.all_day !== row.all_day) { patch.exdates = []; patch.done_dates = []; }
      else if (delta) {
        const sh = (list) => (list || []).map((x) => mswall(wms(x) + delta, row.all_day));
        patch.exdates = sh(m.exdates); patch.done_dates = sh(m.done_dates);
      }
    }
    const { data, error } = await supa.from(T).update(patch).eq("id", id).select("*").maybeSingle();
    if (error) return dbErr(error);
    return json({ ok: true, row: rowOut(data) });
  }

  if (action === "detach" || action === "split") {
    if (!m.rrule || !occ) return json({ ok: false, error: "bad_request" }, 400);
    const { row, error: field } = cleanEvent(action === "detach" ? { ...b.data, rrule: "" } : b.data);
    if (field) return json({ ok: false, error: "bad_field", field }, 400);
    const r = await insert(row, m.series_id || m.id);
    if (r.error) return dbErr(r.error);
    const patch = action === "detach"
      ? { exdates: [...new Set([...(m.exdates || []), occ])], updated_at: now }
      : { rrule: ruleUntilBefore(m.rrule, occ, m.all_day), updated_at: now };
    const { error } = await supa.from(T).update(patch).eq("id", id);
    if (error) return dbErr(error);
    return json({ ok: true, row: rowOut(r.row) });
  }

  if (action === "delete") {
    const scope = String(b.scope || "all");
    let patch;
    if (!m.rrule || scope === "all" || !occ) patch = { deleted_at: now, updated_at: now };
    else if (scope === "one") patch = { exdates: [...new Set([...(m.exdates || []), occ])], updated_at: now };
    else if (scope === "following") {
      // «это и следующие» с первого повтора = вся серия
      const first = isoToWall(m.start_at, m.all_day);
      patch = occ <= first ? { deleted_at: now, updated_at: now } : { rrule: ruleUntilBefore(m.rrule, occ, m.all_day), updated_at: now };
    } else return json({ ok: false, error: "bad_request" }, 400);
    const { error } = await supa.from(T).update(patch).eq("id", id);
    if (error) return dbErr(error);
    return json({ ok: true });
  }

  if (action === "done") {
    const done = b.done === true;
    let patch;
    if (m.rrule && occ) {
      const set = new Set(m.done_dates || []);
      if (done) set.add(occ); else set.delete(occ);
      patch = { done_dates: [...set].slice(-2000), updated_at: now };
    } else patch = { done, updated_at: now };
    const { error } = await supa.from(T).update(patch).eq("id", id);
    if (error) return dbErr(error);
    return json({ ok: true });
  }

  return json({ ok: false, error: "bad_request" }, 400);
}
