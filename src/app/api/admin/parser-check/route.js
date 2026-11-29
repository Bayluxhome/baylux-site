// Очередь «Парсинг: проверка актуальности» (T-20261129-01, решение Дмитрия 29.11 01:27, правило r65).
// Страница: /admin/parser-check. Этим же адресом пользуется агент «Риелтор» (из вкладки админки, вход уже есть).
//
// GET  /api/admin/parser-check            → { today: [до 20 контактов на сегодня], waiting, answered, stats, … }
// GET  /api/admin/parser-check?view=today → только сегодняшняя порция (короткий ответ для агента)
// POST { key, action, … }
//   action = "asked"         написали автору (channel: whatsapp|telegram|other, note). Один контакт = одно сообщение:
//                            повторная отметка → 409 already_asked; больше 20 контактов в день → 429 day_limit.
//   action = "actual_owner"  актуально, автор собственник → объявления «от собственника» (tier 3), запись в CRM.
//   action = "actual_agent"  актуально, автор риелтор → только отметка (решение 50/50 по r62 принимает Риелтор).
//   action = "off"           снять с публикации (НЕ удаление): kind = rented | sold | off, для rented срок months (1/3/6/12)
//                            или until (ГГГГ-ММ-ДД); ids — какие объявления контакта (по умолчанию все).
//   action = "note"          только комментарий.
// Право: «CRM» или «Модерация». Таблица и колонка: sql/051_parser_check.sql (нет → 409 sql_needed).
import { cookies } from "next/headers";
import { verifySession, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { revalidateListings } from "@/lib/cache";
import { loadParserQueue, unpublishParsed, DAY_LIMIT } from "@/lib/parserCheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const allowed = (s) => can(s, "crm") || can(s, "moderate");
const isoDay = (d) => d.toISOString().slice(0, 10);
function addMonthsIso(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return isoDay(d);
}

export async function GET(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!allowed(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const q = await loadParserQueue(supa);
  const { _groups, ...out } = q;
  const view = new URL(req.url).searchParams.get("view");
  if (view === "today") return Response.json({ ok: true, sql: out.sql, limit: out.limit, asked_today: out.asked_today, left_today: out.left_today, write_now: out.write_now, write_hours: out.write_hours, today: out.today, stats: out.stats });
  return Response.json({ ok: true, ...out });
}

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!allowed(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });
  const b = await req.json().catch(() => ({}));
  const key = String(b.key || "").slice(0, 80);
  const action = String(b.action || "");
  if (!/^[pt]:[a-z0-9_]{4,40}$/.test(key) || !["asked", "actual_owner", "actual_agent", "off", "note"].includes(action)) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const now = new Date();
  const nowIso = now.toISOString();
  const who = session.email || (session.id != null ? `tg:${session.id}` : "?");
  const note = b.note !== undefined ? (String(b.note || "").trim().slice(0, 2000) || null) : undefined;

  const q = await loadParserQueue(supa, now);
  if (!q.sql) return Response.json({ ok: false, error: "sql_needed" }, { status: 409 });
  const group = q._groups.find((g) => g.ids.includes(key)) || null;
  // Запись журнала по любому из ключей контакта.
  const keys = group ? group.ids : [key];
  const { data: found } = await supa.from("parser_checks").select("*").in("contact_key", keys).limit(5);
  let row = (found || [])[0] || null;
  if (!row) {
    const { data: alt } = await supa.from("parser_checks").select("*").contains("contact_ids", JSON.stringify([key])).limit(1);
    row = (alt || [])[0] || null;
  }
  if (!group && !row) return Response.json({ ok: false, error: "not_found" }, { status: 404 });

  const base = group ? {
    contact_key: group.key, contact_ids: group.ids, phone: group.phones[0] || null, tg: group.tgs[0] || null,
    name: group.name || null, lang: group.lang, listing_ids: group.listings.map((l) => String(l.id)),
  } : null;
  const save = async (patch) => {
    if (row) return supa.from("parser_checks").update({ ...patch, updated_at: nowIso }).eq("contact_key", row.contact_key);
    return supa.from("parser_checks").insert({ ...base, ...patch, updated_at: nowIso });
  };
  const fail = (e) => Response.json({ ok: false, error: /parser_check|schema cache|does not exist|column/i.test(String(e?.message || "")) ? "sql_needed" : "db" }, { status: 500 });

  if (action === "note") {
    if (!row) return Response.json({ ok: false, error: "not_asked" }, { status: 409 });
    const r = await save({ note: note ?? null });
    return r.error ? fail(r.error) : Response.json({ ok: true });
  }

  if (action === "asked") {
    if (!group && !row) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
    // Без спама: один контакт = одно сообщение, повторно не пишем.
    if (row) return Response.json({ ok: false, error: "already_asked", status: row.status, asked_at: row.asked_at }, { status: 409 });
    if (q.asked_today >= DAY_LIMIT) return Response.json({ ok: false, error: "day_limit", limit: DAY_LIMIT }, { status: 429 });
    const channel = ["whatsapp", "telegram", "other"].includes(b.channel) ? b.channel : null;
    const r = await supa.from("parser_checks").insert({ ...base, status: "asked", channel, asked_at: nowIso, asked_by: who, note: note ?? null, updated_at: nowIso });
    if (r.error) return /duplicate|unique/i.test(String(r.error.message || "")) ? Response.json({ ok: false, error: "already_asked" }, { status: 409 }) : fail(r.error);
    return Response.json({ ok: true, status: "asked", asked_today: q.asked_today + 1, left_today: Math.max(0, DAY_LIMIT - q.asked_today - 1), listings: base.listing_ids.length });
  }

  const liveIds = group ? group.listings.map((l) => String(l.id)) : [];

  if (action === "actual_owner" || action === "actual_agent") {
    const mark = action === "actual_owner" ? "owner" : "agent";
    let changed = 0, crm = "skip";
    if (liveIds.length) {
      const upd = { parser_check: mark, actual_answer: "yes", actual_answered_at: nowIso, ...(mark === "owner" ? { seller_type: "owner" } : {}) };
      const r = await supa.from("listings").update(upd).in("id", liveIds).select("id");
      if (r.error) return fail(r.error);
      changed = (r.data || []).length;
    }
    const patch = { status: action, answered_at: nowIso, answered_by: who, ...(note !== undefined ? { note } : {}) };
    const r2 = await save(row ? patch : { ...patch, asked_at: null });
    if (r2.error) return fail(r2.error);
    if (mark === "owner" && group) crm = await toCrm(group, who).catch(() => "error");
    revalidateListings();
    return Response.json({ ok: true, status: action, listings: changed, crm });
  }

  // action === "off": снять с публикации (не удаляя)
  const kind = ["rented", "sold", "off"].includes(b.kind) ? b.kind : "off";
  const today = isoDay(new Date(now.getTime() + 4 * 3600e3));
  let until = null;
  if (kind === "rented") {
    const n = Number(b.months || 0);
    if ([1, 3, 6, 12].includes(n)) until = addMonthsIso(today, n);
    else if (b.until != null && b.until !== "") {
      const u = String(b.until);
      const d = /^\d{4}-\d{2}-\d{2}$/.test(u) ? new Date(u + "T00:00:00Z") : null;
      if (!d || isNaN(d.getTime()) || isoDay(d) !== u || u <= today || u > addMonthsIso(today, 120)) return Response.json({ ok: false, error: "date" }, { status: 400 });
      until = u;
    }
  }
  const want = Array.isArray(b.ids) && b.ids.length ? b.ids.map(String).filter((x) => liveIds.includes(x)) : liveIds;
  if (!want.length) return Response.json({ ok: false, error: "no_listings" }, { status: 400 });
  const u = await unpublishParsed(supa, want, kind, until, nowIso);
  if (!u.ok) return Response.json({ ok: false, error: "db" }, { status: 500 });
  const removed = [...new Set([...(Array.isArray(row?.removed_ids) ? row.removed_ids : []), ...(u.ids || [])])];
  const allGone = liveIds.every((x) => removed.includes(x));
  const patch = { status: allGone ? "gone" : "partial", answered_at: nowIso, answered_by: who, removed_ids: removed, ...(until ? { rented_until: until } : {}), ...(note !== undefined ? { note } : {}) };
  const r3 = await save(row ? patch : { ...patch, asked_at: null });
  revalidateListings();
  if (r3.error) return fail(r3.error);
  return Response.json({ ok: true, status: patch.status, removed: u.n, rented_until: until });
}

// «Актуально (собственник)» → база собственников CRM (r64): crm_owners + crm_objects. Ничего не перезаписывает:
// собственник ищется по номеру, объект по listing_id; есть → пропускаем.
async function toCrm(g, who) {
  const phone = g.phones[0] || "";
  const tg = g.tgs[0] || "";
  let ownerId = null;
  if (phone) {
    const { data, error } = await supa.from("crm_owners").select("id").eq("phone", phone).limit(1);
    if (error) return "no_crm";
    ownerId = data?.[0]?.id || null;
  }
  if (!ownerId && tg) {
    const { data, error } = await supa.from("crm_owners").select("id").eq("contact", "@" + tg).limit(1);
    if (error) return "no_crm";
    ownerId = data?.[0]?.id || null;
  }
  if (!ownerId) {
    const { data, error } = await supa.from("crm_owners").insert({
      name: g.name || (tg ? "@" + tg : "+" + phone), phone: phone || null, contact: tg ? "@" + tg : null,
      channel: phone ? "whatsapp" : "telegram", lang: g.lang, notes: "Из парсинга: автор подтвердил, что объявление актуально и он собственник (очередь «Парсинг: проверка»).", created_by: who,
    }).select("id").single();
    if (error) return "error";
    ownerId = data.id;
  }
  const ids = g.listings.map((l) => String(l.id));
  const { data: have } = await supa.from("crm_objects").select("listing_id").in("listing_id", ids);
  const got = new Set((have || []).map((x) => String(x.listing_id)));
  const rows = g.listings.filter((l) => !got.has(String(l.id))).map((l) => ({
    owner_id: ownerId, listing_id: String(l.id), address: (l.title || "—").slice(0, 300),
    status: "free", vykladka: "published", notes: [l.price, l.source_url].filter(Boolean).join(" · ").slice(0, 4000) || null, created_by: who,
  }));
  if (rows.length) { const { error } = await supa.from("crm_objects").insert(rows); if (error) return "error"; }
  return "ok";
}
