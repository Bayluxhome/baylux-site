// Уведомления приложения админки (T-20261129-06): подписки сотрудников в Supabase и рассылка.
// Шифрование и подпись — lib/webpush.js. Таблицы — sql/048_push.sql. Ключи — переменные Vercel
// PUSH_VAPID_PUBLIC_KEY / PUSH_VAPID_PRIVATE_KEY / PUSH_VAPID_SUBJECT (пара: scripts/vapid-keys.mjs).
// Нет ключей или таблиц — функции тихо ничего не шлют: заявки, показы и календарь работают как раньше.
// Baylux на Vercel (функции по запросу): отправку надо ДОЖДАТЬСЯ (await) до ответа, фона после ответа нет.
import { supa } from "@/lib/supabase";
import { isSuperAdmin, can } from "@/lib/session";
import { vapidConfig, sendPush, endpointOk } from "@/lib/webpush";
import { t as tr } from "@/lib/dict";

const T = "push_subscriptions";
export const MAX_DEVICES = 8;
const LANGS = ["ru", "en", "ka"];
const COLS = "id,user_key,endpoint,p256dh,auth,perms,lang";

export const pushUserKey = (s) => (s?.email ? String(s.email).toLowerCase() : s?.id != null ? `tg:${s.id}` : "");
export const noPushTable = (e) => /does not exist|schema cache|relation|could not find/i.test(String(e?.message || ""));
const cut = (s, n) => { const x = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n - 1) + "…" : x; };

// Сохранить подписку устройства за сотрудником. Права запоминаются на момент подписки и обновляются,
// когда приложение сверяет подписку (раз в 12 часов при открытии админки).
// Возвращает { ok } или { ok:false, error: "bad_subscription" | "sql_needed" | "db" }.
export async function saveSubscription(session, sub, lang, ua) {
  const endpoint = String(sub?.endpoint || ""), p256dh = String(sub?.keys?.p256dh || ""), auth = String(sub?.keys?.auth || "");
  if (!endpointOk(endpoint) || !/^[A-Za-z0-9_-]{86,88}=?$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,64}=*$/.test(auth)) return { ok: false, error: "bad_subscription" };
  const user_key = pushUserKey(session);
  if (!user_key || !supa) return { ok: false, error: "db" };
  const now = new Date().toISOString();
  const perms = { super: isSuperAdmin(session), leads: can(session, "leads"), crm: can(session, "crm"), moderate: can(session, "moderate") };
  const row = { user_key, endpoint, p256dh, auth, perms, ua: cut(ua, 300) || null, updated_at: now, revoked_at: null };
  if (LANGS.includes(lang)) row.lang = lang; // без языка (запрос из service worker) язык устройства не трогаем
  const { error } = await supa.from(T).upsert(row, { onConflict: "endpoint" });
  if (error) return { ok: false, error: noPushTable(error) ? "sql_needed" : "db" };
  // Не больше 8 устройств на человека: самые старые отключаются (пометка, строки не удаляются).
  const { data } = await supa.from(T).select("id").eq("user_key", user_key).is("revoked_at", null).order("updated_at", { ascending: false }).limit(50);
  const extra = (data || []).slice(MAX_DEVICES).map((r) => r.id);
  if (extra.length) await supa.from(T).update({ revoked_at: now }).in("id", extra);
  return { ok: true };
}

export async function revokeSubscription(session, endpoint) {
  if (!supa) return { ok: false, error: "db" };
  const { error } = await supa.from(T).update({ revoked_at: new Date().toISOString() }).eq("user_key", pushUserKey(session)).eq("endpoint", String(endpoint || ""));
  return error ? { ok: false, error: noPushTable(error) ? "sql_needed" : "db" } : { ok: true };
}

export async function countDevices(session) {
  if (!supa) return { n: 0, sql: false };
  // Обычный запрос, не head: у head-запроса нет текста ошибки, и «таблицы нет» было не отличить от «0 устройств».
  const { data, error } = await supa.from(T).select("id").eq("user_key", pushUserKey(session)).is("revoked_at", null).limit(MAX_DEVICES);
  return { n: (data || []).length, sql: !!error };
}

// Рассылка по списку устройств. build(lang) → { title, body, url, tag }. Служба ответила 404/410 —
// подписка отключается. Ничего не бросает.
async function fanout(rows, build, opts) {
  const cfg = vapidConfig();
  if (!cfg.ok) return { sent: 0, failed: 0, off: cfg.problem };
  const now = new Date().toISOString();
  const res = await Promise.all(rows.map(async (r) => {
    let out;
    try { out = await sendPush(cfg, r, build(LANGS.includes(r.lang) ? r.lang : "ru"), opts); }
    catch { out = { ok: false, status: 0 }; }
    try {
      if (out.gone) await supa.from(T).update({ revoked_at: now }).eq("id", r.id);
      else if (out.ok && opts?.mark) await supa.from(T).update({ last_ok_at: now }).eq("id", r.id);
    } catch { /* отметка не обязательна */ }
    return out;
  }));
  return { sent: res.filter((x) => x.ok).length, failed: res.filter((x) => !x.ok).length, statuses: res.map((x) => x.status) };
}

// Всем сотрудникам с правом perm ("leads" | "crm" | "moderate"; null — всем сотрудникам с приложением).
export async function pushStaff(perm, build, opts) {
  try {
    if (!supa || !vapidConfig().ok) return { sent: 0, failed: 0, off: true };
    const { data, error } = await supa.from(T).select(COLS).is("revoked_at", null).limit(200);
    if (error) return { sent: 0, failed: 0, error: noPushTable(error) ? "sql_needed" : "db" };
    const rows = (data || []).filter((r) => !perm || r.perms?.super === true || r.perms?.[perm] === true);
    return rows.length ? await fanout(rows, build, opts) : { sent: 0, failed: 0 };
  } catch (e) { console.error("push:", e?.message); return { sent: 0, failed: 0, error: "error" }; }
}

// На все устройства одного сотрудника (кнопка «Проверить»).
export async function pushUser(session, build, opts) {
  try {
    if (!supa) return { sent: 0, failed: 0, error: "db" };
    const { data, error } = await supa.from(T).select(COLS).eq("user_key", pushUserKey(session)).is("revoked_at", null).limit(MAX_DEVICES);
    if (error) return { sent: 0, failed: 0, error: noPushTable(error) ? "sql_needed" : "db" };
    return await fanout(data || [], build, opts);
  } catch (e) { console.error("push:", e?.message); return { sent: 0, failed: 0, error: "error" }; }
}

// ───────────── Тексты уведомлений (на языке устройства) ─────────────
// В тексте нет телефонов и почты: уведомление видно на заблокированном экране.
export const pushMsg = {
  test: () => (lang) => ({ title: tr(lang, "push_test_t"), body: tr(lang, "push_test_b"), url: `/${lang}/admin/day`, tag: "bx-test" }),
  lead: (lead) => (lang) => ({ title: tr(lang, "push_lead_t"), body: cut([lead.name, lead.object_title || lead.type].filter(Boolean).join(" · "), 160), url: `/${lang}/admin/leads`, tag: `bx-lead-${lead.id}` }),
  showing: (s, isNew) => (lang) => ({ title: tr(lang, isNew ? "push_show_new" : "push_show_upd"), body: cut([s.when, s.address, s.client].filter(Boolean).join(" · "), 160), url: `/${lang}/admin/crm/showings`, tag: `bx-show-${s.id}` }),
  moderation: (l) => (lang) => ({ title: tr(lang, "push_mod_t"), body: cut([l.building_name, l.price].filter(Boolean).join(" · "), 160), url: `/${lang}/admin`, tag: `bx-mod-${l.id}` }),
  calendar: (ev) => (lang) => ({ title: cut(`⏰ ${ev.title}`, 90), body: cut([ev.when, ev.location].filter(Boolean).join(" · ") || tr(lang, "push_cal_t"), 160), url: `/${lang}/admin/calendar`, tag: `bx-cal-${ev.id}` }),
};
