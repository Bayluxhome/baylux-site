import { cookies } from "next/headers";
import { verifySession, owns } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { revalidateListings } from "@/lib/cache";
import { syncFreeingCalendar, clearFreeingCalendar, addMonthsIso, todayGe } from "@/lib/ownerBot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
async function tg(method, body) {
  if (!TG_TOKEN) return { ok: false };
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await r.json();
  } catch { return { ok: false }; }
}

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) return Response.json({ ok: false, error: "auth" }, { status: 401 });
  if (!supa) return Response.json({ ok: false }, { status: 500 });

  let body;
  try { body = await req.json(); } catch { return Response.json({ ok: false }); }
  const { id, ids, action } = body || {};

  // Пакетное удаление: ids[] — удаляем только то, что принадлежит вошедшему пользователю.
  if (action === "delete" && Array.isArray(ids) && ids.length) {
    const list = ids.slice(0, 500);
    const { data: rows } = await supa.from("listings").select("id,tg_user_id,owner_email,photos").in("id", list);
    const owned = (rows || []).filter((r) => owns(session, r));
    const ownedIds = owned.map((r) => r.id);
    if (!ownedIds.length) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
    try {
      const names = owned.flatMap((r) => (r.photos || []).map((u) => String(u).split("/listing-photos/")[1]).filter(Boolean));
      if (names.length) await supa.storage.from("listing-photos").remove(names);
    } catch (e) { /* ignore */ }
    await supa.from("listings").delete().in("id", ownedIds);
    revalidateListings();
    return Response.json({ ok: true, deleted: ownedIds });
  }

  if (!id) return Response.json({ ok: false });

  // проверяем, что объявление принадлежит вошедшему пользователю
  const { data: row } = await supa.from("listings").select("id,tg_user_id,owner_email,photos").eq("id", id).maybeSingle();
  // 29.11: объявления уже нет (удалено прошлым нажатием, ответ не дошёл) — для удаления это успех, а не «Не удалось».
  if (!row && action === "delete") return Response.json({ ok: true, gone: true });
  if (!owns(session, row)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });

  if (action === "delete") {
    try {
      const names = (row.photos || []).map((u) => String(u).split("/listing-photos/")[1]).filter(Boolean);
      if (names.length) await supa.storage.from("listing-photos").remove(names);
    } catch (e) { /* ignore */ }
    const { error: delErr } = await supa.from("listings").delete().eq("id", id);
    if (delErr) { console.error("my-listing delete:", delErr.message); return Response.json({ ok: false, error: "db" }); }
  } else if (action === "unpublish") {
    await supa.from("listings").update({ status: "rejected" }).eq("id", id);
  } else if (action === "off") {
    // «Сдана / продана» из кабинета (T-20261129-06 П.9): то же, что делает бот (lib/ownerBot.js) —
    // объявление скрывается (status = rejected, НЕ удаляется), пишутся actual_answer / actual_answered_at,
    // для «сдана до даты» — available_from + событие «Освобождается» и задача за 14 дней в календаре Baylux,
    // пост в Telegram-канале убирается. Колонки: sql/043.
    const full = await supa.from("listings").select("id,deal,building_name,owner_name,tg_user_id,is_test,tg_post_id,tg_channel").eq("id", id).maybeSingle();
    const cur = full?.data || row;
    const kind = body.kind === "sold" || body.kind === "rented" ? body.kind : (cur.deal === "sale" ? "sold" : "rented");
    const now = new Date();
    const today = todayGe(now);
    let iso = null;
    if (kind === "rented") {
      const n = Number(body.months || 0);
      if ([1, 3, 6, 12].includes(n)) iso = addMonthsIso(today, n);
      else if (body.until != null && body.until !== "") {
        const u = String(body.until);
        const d = /^\d{4}-\d{2}-\d{2}$/.test(u) ? new Date(u + "T00:00:00Z") : null;
        if (!d || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== u || u <= today || u > addMonthsIso(today, 120)) {
          return Response.json({ ok: false, error: "date" }, { status: 400 });
        }
        iso = u;
      }
    }
    const upd = { status: "rejected", actual_answer: kind, actual_answered_at: now.toISOString() };
    if (kind === "rented") { upd.available_from = iso; upd.avail_reminded_at = null; }
    const ch = cur.tg_channel || process.env.TELEGRAM_CHANNEL || "";
    if (cur.tg_post_id && ch && TG_TOKEN) {
      for (const mid of String(cur.tg_post_id).split(",")) await tg("deleteMessage", { chat_id: ch, message_id: Number(mid) });
      upd.tg_post_id = null;
    }
    let saved = true;
    let r = await supa.from("listings").update(upd).eq("id", id);
    if (r?.error) {
      // нет колонок sql/043 → хотя бы скрываем объявление, как «unpublish»
      saved = false;
      r = await supa.from("listings").update({ status: "rejected" }).eq("id", id);
      if (r?.error) return Response.json({ ok: false, error: "db" }, { status: 500 });
    }
    let calendar = "skip";
    if (saved) {
      const who = [session.name, session.username ? "@" + session.username : ""].filter(Boolean).join(" ").trim() || session.email || "";
      if (kind === "rented" && iso) calendar = await syncFreeingCalendar({ db: supa }, cur, iso, who);
      else await clearFreeingCalendar({ db: supa }, id);
    }
    revalidateListings();
    return Response.json({ ok: true, kind, available_from: saved ? iso : null, saved, calendar });
  } else if (action === "bump") {
    // «Поднять» — обновляем дату свежести: объявление снова висит 60 дней. Сбрасываем флаг уведомления.
    await supa.from("listings").update({ bumped_at: new Date().toISOString(), archive_notified: false }).eq("id", id);
  } else {
    return Response.json({ ok: false, error: "bad_action" });
  }
  revalidateListings();
  return Response.json({ ok: true });
}
