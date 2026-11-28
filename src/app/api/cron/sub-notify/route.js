// Рассылка новых объявлений подписчикам Tati в Telegram (T-20261128-07 п. 3). Логика: lib/chat/notify.js.
// Каждые 20 минут (vercel.json). ВЫКЛЮЧЕНО, пока в Vercel нет SUB_NOTIFY=on: это сообщения людям,
// включать только после «да» Дмитрия. Нужна таблица из sql/045_sub_notify.sql.
// Проверка без отправки (только супер-админ, в браузере): /api/cron/sub-notify?dry=1 → сколько и чего ушло бы.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { getUnitsForSearch } from "@/data/source";
import { stripPrivate } from "@/lib/privacy";
import { getUsdGel } from "@/lib/rate";
import { SITE_URL } from "@/config";
import { runNotify } from "@/lib/chat/notify";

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
  const dry = url.searchParams.get("dry") === "1";
  if (dry) { if (!isSuperAdmin(verifySession(cookies().get("bx_session")?.value))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 }); }
  else {
    if (!byCron) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
    if (String(process.env.SUB_NOTIFY || "").toLowerCase() !== "on") return Response.json({ ok: true, skipped: "off" });
  }
  // paused_until — колонка из sql/047 (пауза на 2 недели); пока её нет, читаем без неё.
  const subQ = (cols) => supa.from("chat_subscriptions").select(cols).eq("active", true).not("chat_id", "is", null).limit(1000);
  let { data: subs, error: e1 } = await subQ("id,chat_id,query,lang,consent_at,created_at,active,paused_until");
  if (e1) ({ data: subs, error: e1 } = await subQ("id,chat_id,query,lang,consent_at,created_at,active"));
  if (e1) return Response.json({ ok: false, error: "no_subscriptions_table" });
  if (!subs || !subs.length) return Response.json({ ok: true, subs: 0 });
  const chats = [...new Set(subs.map((s) => s.chat_id))];
  const { data: sent, error: e2 } = await supa.from("chat_sub_sent").select("chat_id,listing_id,kind,sent_at").in("chat_id", chats).gte("sent_at", new Date(Date.now() - 90 * 864e5).toISOString()).limit(20000);
  if (e2) return Response.json({ ok: false, error: "sql_needed", hint: "sql/045_sub_notify.sql" });
  // Только «наши» и собственников (tier 3–4, формула как в data/source.js): не парсинг, не пачки, не агенты.
  const since = subs.map((s) => String(s.consent_at || s.created_at || "")).sort()[0] || new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: rows, error: e3 } = await supa.from("listings").select("id,managed_by_baylux,batch_id,source_url,owner_email,seller_type").eq("status", "approved").gte("created_at", since).limit(5000);
  if (e3) return Response.json({ ok: false, error: "db" });
  const okIds = new Set((rows || []).filter((r) => r.managed_by_baylux || (!r.batch_id && !r.source_url && (/^bayluxhome@/i.test(String(r.owner_email || "")) || r.seller_type !== "agent"))).map((r) => String(r.id)));
  if (!okIds.size) return Response.json({ ok: true, subs: subs.length, fresh: 0 });
  const { units, meta } = await getUnitsForSearch();
  if (meta.ok === false || meta.local) return Response.json({ ok: false, error: "catalog_unavailable" });
  const out = await runNotify({
    subs, sent: sent || [], units: units.map(stripPrivate), okIds, rate: await getUsdGel(), siteUrl: SITE_URL, dry,
    sendText: async (chat, html, kb) => (await tg("sendMessage", { chat_id: chat, text: html, parse_mode: "HTML", disable_web_page_preview: true, ...(kb ? { reply_markup: kb } : {}) })).ok === true,
    sendOne: async (chat, { photo, html, kb }) => {
      const rm = kb ? { reply_markup: kb } : {};
      if (photo) { const r = await tg("sendPhoto", { chat_id: chat, photo, caption: html.slice(0, 1000), parse_mode: "HTML", ...rm }); if (r.ok) return true; }
      return (await tg("sendMessage", { chat_id: chat, text: html, parse_mode: "HTML", ...rm })).ok === true;
    },
    mark: async (list) => { const { error } = await supa.from("chat_sub_sent").upsert(list, { onConflict: "chat_id,listing_id", ignoreDuplicates: true }); if (error) console.error("sub-notify mark:", error.message); },
  });
  return Response.json({ ...out, fresh: okIds.size });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
