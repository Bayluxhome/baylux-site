// T-20261201-02 (Дмитрий 01.12): собственнику сообщение в Telegram-боте, когда его объявление опубликовано
// после проверки (cron «15 минут» или кнопка «Опубликовать» в админке). Объявления, опубликованные сразу
// при подаче, сообщение не получают: человек уже видел «уже на сайте».
import { supa } from "@/lib/supabase";
import { t } from "@/lib/dict";
import { withLang } from "@/lib/i18nPath";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SITE = "https://bayluxhome.com";

export async function notifyOwnerPublished(id) {
  if (!TOKEN || !supa || !id) return false;
  try {
    const { data: row } = await supa.from("listings").select("*").eq("id", id).maybeSingle();
    // Только живое объявление человека: не тест, не парсинг и не массовая загрузка, есть Telegram автора.
    if (!row || row.status !== "approved" || row.is_test === true || row.batch_id || row.source_url || row.tg_user_id == null) return false;
    const lang = ["ru", "en", "ka"].includes(row.lang) ? row.lang : "ru";
    const text = t(lang, "own_pub_msg").replace("{name}", String(row.building_name || "")).replace("{url}", SITE + withLang(lang, "/my/objects"));
    const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: Number(row.tg_user_id), text, disable_web_page_preview: true }),
    }).then((x) => x.json()).catch(() => ({}));
    if (!r.ok) console.error("owner notify:", r.description || "fail", id);
    return !!r.ok;
  } catch (e) { console.error("owner notify:", e?.message); return false; }
}
