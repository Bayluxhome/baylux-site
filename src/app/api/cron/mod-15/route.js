// T-20261201-02 (Дмитрий 01.12 20:52): объявления людей на сайте не позже 15 минут.
// Vercel Cron каждые 5 мин (vercel.json, вместо прежней автомодерации раз в 20 мин).
// Берёт pending, поданные людьми (не парсинг, не пачка, не тест), старше 5 минут, и проверяет заново:
//   фото (чужие знаки, обнажёнка, совпадение фото с чужим объявлением), текст (мат, ссылки, чужие контакты, мусор),
//   повторные отказы автора. Та же квартира того же владельца с другой сделкой не дубль (lib/autoModeration).
//   Дубль чужого объявления только по адресу (фото не совпадают) = пометка в чате модерации, но публикуем.
// Чисто → approved + перевод + пост в канал (publishApproved) + сообщение автору в Telegram.
// Мусор, чужой знак, совпадение фото → остаётся pending + push сотрудникам с правом «Модерация» (Дмитрий, Татьяна).
// Сбой проверки фото (ai_error) → не публикуем, пробуем на следующем запуске.
// Ничего не удаляет и не отклоняет. Выключатель: MOD15=off.
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, can } from "@/lib/session";
import { moderationVerdict, publishApproved, reasonsText } from "@/lib/autoModeration";
import { reviewListingText, aiFlagsText } from "@/lib/haikuListing";
import { notifyOwnerPublished } from "@/lib/ownerNotify";
import { pushStaff } from "@/lib/push";
import { t as tr } from "@/lib/dict";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN = process.env.TELEGRAM_CHAT_ID;
const SITE = "https://bayluxhome.com";
const MIN_AGE = 5;        // минут: свежие разбирает проверка при подаче, cron добирает остальное
const MAX_DAYS = 3;       // старше — только человек
const PER_RUN = 8;        // фото-проверка до ~22 с на объявление
const HOLD = new Set(["nsfw", "foreign_wm", "bad_text", "repeat", "dup_photo"]);      // держит объявление
const AI_HOLD = new Set(["junk", "foreign_contacts", "foreign_brand", "prompt_injection"]); // мусор, чужие контакты и знаки
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`) return true;
  const session = verifySession(cookies().get("bx_session")?.value);
  return !!session && can(session, "moderate");
}

async function run(req) {
  if (!(await authorized(req))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  if (process.env.MOD15 === "off") return Response.json({ ok: true, mode: "off" });
  const dry = new URL(req.url).searchParams.get("dry") === "1"; // только посчитать, статусы не менять

  const probe = await supa.from("auto_mod_log").select("id", { head: true, count: "exact" }).limit(1);
  const hasLog = !probe.error;
  const now = Date.now();
  const { data: rows, error } = await supa.from("listings").select("*")
    .eq("status", "pending").is("batch_id", null).is("source_url", null)
    .gte("created_at", new Date(now - MAX_DAYS * 864e5).toISOString())
    .lte("created_at", new Date(now - MIN_AGE * 6e4).toISOString())
    .order("created_at", { ascending: true }).limit(200);
  if (error) return Response.json({ ok: false, error: error.message });
  let todo = (rows || []).filter((r) => r.is_test !== true);
  const ageMin = (r) => Math.floor((now - Date.parse(r.created_at)) / 6e4);
  if (hasLog && todo.length) {
    // Уже задержанные этим cron ждут человека; ai_error (retry) проверяем снова.
    const { data: done } = await supa.from("auto_mod_log").select("listing_id").eq("mode", "mod15").eq("decision", "hold").in("listing_id", todo.map((r) => r.id));
    const held = new Set((done || []).map((d) => String(d.listing_id)));
    todo = todo.filter((r) => !held.has(String(r.id)));
  } else if (!hasLog) {
    // Без журнала (sql/036 не выполнен): свежие (до 30 мин) на каждом запуске, задержанные раз в час.
    todo = todo.filter((r) => ageMin(r) <= 30 || ageMin(r) % 60 < 5);
  }
  todo = todo.slice(0, PER_RUN);

  const results = [];
  for (const row of todo) {
    let reasons = [];
    try { reasons = (await moderationVerdict(row, row.id)).reasons; } catch (e) { reasons = ["ai_error"]; }
    const ai = await reviewListingText(row);
    const hold = reasons.filter((r) => HOLD.has(r)).concat(ai.flags.filter((f) => AI_HOLD.has(f)).map((f) => "ИИ: " + aiFlagsText([f])));
    const retry = !hold.length && reasons.includes("ai_error");
    const notes = reasons.filter((r) => !HOLD.has(r) && r !== "ai_error").map((r) => reasonsText([r]))
      .concat(ai.flags.filter((f) => !AI_HOLD.has(f) && f !== "ai_error").map((f) => "ИИ: " + aiFlagsText([f])));
    let decision = hold.length ? "hold" : retry ? "retry" : "publish";
    if (decision === "publish" && !dry) {
      const { data: upd, error: ue } = await supa.from("listings").update({ status: "approved" }).eq("id", row.id).eq("status", "pending").select("id");
      if (ue || !upd || !upd.length) decision = "skipped"; // успел разобрать человек
      else {
        try { await publishApproved(row.id); } catch (e) { console.error("mod15 publish:", e?.message); }
        await notifyOwnerPublished(row.id);
      }
    }
    if (decision === "hold" && !dry) {
      await pushStaff("moderate", (lang) => ({ title: tr(lang, "push_mod_hold_t"), body: [row.building_name, row.price, hold.map((r) => reasonsText([r])).join("; ")].filter(Boolean).join(" · ").slice(0, 170), url: `/${lang}/admin`, tag: `bx-mod-${row.id}` }));
    }
    if (hasLog && !dry && decision !== "skipped") {
      await supa.from("auto_mod_log").insert({ listing_id: row.id, mode: "mod15", decision, reasons: [...hold.map((r) => (HOLD.has(r) ? reasonsText([r]) : r)), ...notes], ai: { ok: ai.ok, flags: ai.flags, note: ai.note } })
        .then(({ error: le }) => le && console.error("auto_mod_log mod15:", le.message));
    }
    console.log("mod15", row.id, decision, ageMin(row), JSON.stringify({ hold, notes }));
    results.push({ id: row.id, title: row.building_name, price: row.price, age: ageMin(row), decision, hold: hold.map((r) => (HOLD.has(r) ? reasonsText([r]) : r)), notes });
  }

  if (ADMIN && TOKEN && !dry && results.some((r) => r.decision === "publish" || r.decision === "hold")) {
    const line = (r) => `• ${esc(r.title)} · ${esc(r.price)} (${r.age} мин)`;
    const pub = results.filter((r) => r.decision === "publish");
    const held = results.filter((r) => r.decision === "hold");
    const text = `⏱ <b>Модерация 15 минут</b>\n` +
      (pub.length ? `\n✅ Опубликованы:\n${pub.map((r) => line(r) + (r.notes.length ? ` · ⚠️ ${esc(r.notes.join("; "))}` : "")).join("\n")}\n` : "") +
      (held.length ? `\n⛔ Не опубликованы, нужен человек:\n${held.map((r) => `${line(r)} — ${esc(r.hold.join("; "))}`).join("\n")}\n` : "") +
      `\n🔗 <a href="${SITE}/ru/admin">Админка</a>`;
    await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: ADMIN, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true }),
    }).catch(() => {});
  }
  return Response.json({ ok: true, hasLog, dry, pending: (rows || []).length, checked: results.length, results: results.map(({ id, age, decision, hold, notes }) => ({ id, age, decision, hold, notes })) });
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
