// Рассылка новых объявлений подписчикам Tati уведомлением в приложение (T-20261129-06, этап 2).
// То же, что /api/cron/sub-notify для Telegram, с тем же правилом (lib/chat/notify.js): только точные совпадения,
// только «наши» и собственников, не больше 3 уведомлений в день на человека, остальное одной сводкой в 09:00,
// 22:00–09:00 не слать. Кому: подписки, у которых человек сам нажал «Получать уведомления в приложении»
// (chat_subscriptions.push_user, sql/049) и у которых есть включённое устройство.
// Включено тем же переключателем, что рассылка в Telegram: SUB_NOTIFY=on («да» Дмитрия 29.11 01:49).
// Отдельно выключить только уведомления: SUB_PUSH=off. Каждые 20 минут (vercel.json).
// Проверка без отправки (только супер-админ, в браузере): /api/cron/sub-push?dry=1.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { getUnitsForSearch } from "@/data/source";
import { stripPrivate } from "@/lib/privacy";
import { getUsdGel } from "@/lib/rate";
import { SITE_URL } from "@/config";
import { runNotify } from "@/lib/chat/notify";
import { vapidConfig } from "@/lib/webpush";
import { pushKey, pushMsg } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req) {
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  const url = new URL(req.url);
  const secret = process.env.CRON_SECRET;
  const byCron = !!secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`;
  const dry = url.searchParams.get("dry") === "1";
  if (dry) { if (!isSuperAdmin(verifySession(cookies().get("bx_session")?.value))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 }); }
  else {
    if (!byCron) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
    if (String(process.env.SUB_NOTIFY || "").toLowerCase() !== "on" || String(process.env.SUB_PUSH || "").toLowerCase() === "off") return Response.json({ ok: true, skipped: "off" });
  }
  if (!vapidConfig().ok) return Response.json({ ok: true, skipped: "no_keys" });
  const { data: all, error: e1 } = await supa.from("chat_subscriptions").select("id,push_user,query,lang,consent_at,created_at,active,paused_until").eq("active", true).not("push_user", "is", null).limit(1000);
  if (e1) return Response.json({ ok: false, error: "sql_needed", hint: "sql/049_push_clients.sql" });
  if (!all || !all.length) return Response.json({ ok: true, subs: 0 });
  // Только те, у кого есть включённое устройство: иначе объявление отметилось бы отправленным, хотя его никто не получил.
  const keys = [...new Set(all.map((s) => s.push_user))];
  const { data: devs, error: e0 } = await supa.from("push_subscriptions").select("user_key").in("user_key", keys).is("revoked_at", null).limit(5000);
  if (e0) return Response.json({ ok: false, error: "sql_needed", hint: "sql/048_push.sql" });
  const live = new Set((devs || []).map((d) => d.user_key));
  const subs = all.filter((s) => live.has(s.push_user)).map((s) => ({ ...s, chat_id: s.push_user })); // у runNotify получатель = chat_id
  if (!subs.length) return Response.json({ ok: true, subs: 0, no_devices: all.length });
  const { data: sentRows, error: e2 } = await supa.from("push_sub_sent").select("user_key,listing_id,kind,sent_at").in("user_key", [...live]).gte("sent_at", new Date(Date.now() - 90 * 864e5).toISOString()).limit(20000);
  if (e2) return Response.json({ ok: false, error: "sql_needed", hint: "sql/049_push_clients.sql" });
  const sent = (sentRows || []).map((r) => ({ chat_id: r.user_key, listing_id: r.listing_id, kind: r.kind, sent_at: r.sent_at }));
  // Только «наши» и собственников (tier 3–4, формула как в sub-notify): не парсинг, не пачки, не агенты.
  const since = subs.map((s) => String(s.consent_at || s.created_at || "")).sort()[0] || new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: rows, error: e3 } = await supa.from("listings").select("id,managed_by_baylux,batch_id,source_url,owner_email,seller_type").eq("status", "approved").gte("created_at", since).limit(5000);
  if (e3) return Response.json({ ok: false, error: "db" });
  const okIds = new Set((rows || []).filter((r) => r.managed_by_baylux || (!r.batch_id && !r.source_url && (/^bayluxhome@/i.test(String(r.owner_email || "")) || r.seller_type !== "agent"))).map((r) => String(r.id)));
  if (!okIds.size) return Response.json({ ok: true, subs: subs.length, fresh: 0 });
  const { units, meta } = await getUnitsForSearch();
  if (meta.ok === false || meta.local) return Response.json({ ok: false, error: "catalog_unavailable" });
  const img = (u) => { const x = String(u?.img || u?.unit_image || ""); return /^https:\/\//.test(x) ? x : ""; };
  const out = await runNotify({
    subs, sent, units: units.map(stripPrivate), okIds, rate: await getUsdGel(), siteUrl: SITE_URL, dry,
    // 4-й аргумент и поля item — данные карточек (lib/chat/notify.js): уведомлению нужен не HTML, а заголовок и адрес.
    sendText: async (key, _html, _kb, extra) => (await pushKey(key, pushMsg.subDigest((extra?.items || []).map((p) => p.card)), { mark: true, ttl: 43200, urgency: "normal" })).sent > 0,
    sendOne: async (key, { item }) => !!item && (await pushKey(key, pushMsg.subOne(item.card, img(item.unit)), { mark: true, ttl: 43200, urgency: "normal" })).sent > 0,
    mark: async (list) => {
      const { error } = await supa.from("push_sub_sent").upsert(list.map((r) => ({ sub_id: r.sub_id, user_key: String(r.chat_id), listing_id: r.listing_id, kind: r.kind })), { onConflict: "user_key,listing_id", ignoreDuplicates: true });
      if (error) console.error("sub-push mark:", error.message);
    },
  });
  return Response.json({ ...out, fresh: okIds.size });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
