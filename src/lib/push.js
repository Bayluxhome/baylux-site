// Уведомления приложения админки (T-20261129-06): подписки сотрудников в Supabase и рассылка.
// Шифрование и подпись — lib/webpush.js. Таблицы — sql/048_push.sql. Ключи — переменные Vercel
// PUSH_VAPID_PUBLIC_KEY / PUSH_VAPID_PRIVATE_KEY / PUSH_VAPID_SUBJECT (пара: scripts/vapid-keys.mjs).
// Нет ключей или таблиц — функции тихо ничего не шлют: заявки, показы и календарь работают как раньше.
// Baylux на Vercel (функции по запросу): отправку надо ДОЖДАТЬСЯ (await) до ответа, фона после ответа нет.
import crypto from "crypto";
import { supa } from "@/lib/supabase";
import { isSuperAdmin, isAdmin, can } from "@/lib/session";
import { vapidConfig, sendPush, endpointOk } from "@/lib/webpush";
import { t as tr } from "@/lib/dict";

const T = "push_subscriptions";
export const MAX_DEVICES = 8;
const LANGS = ["ru", "en", "ka"];
const COLS = "id,user_key,endpoint,p256dh,auth,perms,lang";

export const pushUserKey = (s) => (s?.email ? String(s.email).toLowerCase() : s?.id != null ? `tg:${s.id}` : "");
export const noPushTable = (e) => /does not exist|schema cache|relation|could not find/i.test(String(e?.message || ""));
const cut = (s, n) => { const x = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n - 1) + "…" : x; };

// ───────────── Этап 2: одно приложение для всех ─────────────
// Владелец устройства: вошедший человек (e-mail или tg:<id>) либо, без входа, само устройство
// (anon:<код от адреса подписки>). Сотрудник = права из сессии + пометка staff.
export const anonKey = (endpoint) => "anon:" + crypto.createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 32);
const isStaffRow = (r) => { const p = r?.perms || {}; return p.staff === true || p.super === true || p.leads === true || p.crm === true || p.moderate === true; };
const subOk = (sub) => {
  const endpoint = String(sub?.endpoint || ""), p256dh = String(sub?.keys?.p256dh || ""), auth = String(sub?.keys?.auth || "");
  return endpointOk(endpoint) && /^[A-Za-z0-9_-]{86,88}=?$/.test(p256dh) && /^[A-Za-z0-9_-]{16,64}=*$/.test(auth) ? { endpoint, p256dh, auth } : null;
};

// Сохранить устройство. session может быть пустой (посетитель без входа).
// Права запоминаются на момент подписки и обновляются, когда приложение сверяет подписку (раз в 12 часов).
// Без входа уже известное устройство не трогаем: сотрудник, вышедший из кабинета, остаётся владельцем, как в этапе 1.
// oldEndpoint — прежний адрес подписки (браузер её сменил): владелец и подписки Tati переходят на новый адрес.
// Возвращает { ok, user_key } или { ok:false, error: "bad_subscription" | "sql_needed" | "db" }.
export async function saveDevice(session, sub, lang, ua, oldEndpoint) {
  const k = subOk(sub);
  if (!k) return { ok: false, error: "bad_subscription" };
  if (!supa) return { ok: false, error: "db" };
  const now = new Date().toISOString();
  const { data: found, error: e0 } = await supa.from(T).select("id,user_key,endpoint,revoked_at").in("endpoint", [k.endpoint, String(oldEndpoint || "")].filter(Boolean)).limit(2);
  if (e0) return { ok: false, error: noPushTable(e0) ? "sql_needed" : "db" };
  const cur = (found || []).find((r) => r.endpoint === k.endpoint) || null;
  const prev = (found || []).find((r) => r.endpoint !== k.endpoint && !r.revoked_at) || null;
  const mine = pushUserKey(session);
  if (!mine && cur && !cur.revoked_at) {
    const upd = { p256dh: k.p256dh, auth: k.auth, updated_at: now };
    if (LANGS.includes(lang)) upd.lang = lang;
    await supa.from(T).update(upd).eq("id", cur.id);
    return { ok: true, user_key: cur.user_key };
  }
  const user_key = mine || prev?.user_key || anonKey(k.endpoint);
  const perms = mine ? { staff: isAdmin(session), super: isSuperAdmin(session), leads: can(session, "leads"), crm: can(session, "crm"), moderate: can(session, "moderate") } : {};
  const row = { user_key, endpoint: k.endpoint, p256dh: k.p256dh, auth: k.auth, perms, ua: cut(ua, 300) || null, updated_at: now, revoked_at: null };
  if (LANGS.includes(lang)) row.lang = lang; // без языка (запрос из service worker) язык устройства не трогаем
  const { error } = await supa.from(T).upsert(row, { onConflict: "endpoint" });
  if (error) return { ok: false, error: noPushTable(error) ? "sql_needed" : "db" };
  if (prev && !mine) await supa.from(T).update({ revoked_at: now }).eq("id", prev.id);
  // Человек вошёл на устройстве, которое было «без входа»: его подписки Tati переходят к учётной записи.
  for (const old of [cur, prev]) {
    if (old && old.user_key !== user_key && String(old.user_key).startsWith("anon:")) {
      try { await supa.from("chat_subscriptions").update({ push_user: user_key }).eq("push_user", old.user_key); } catch { /* колонки ещё нет (sql/049) */ }
    }
  }
  // Не больше 8 устройств на человека: самые старые отключаются (пометка, строки не удаляются).
  const { data } = await supa.from(T).select("id").eq("user_key", user_key).is("revoked_at", null).order("updated_at", { ascending: false }).limit(50);
  const extra = (data || []).slice(MAX_DEVICES).map((r) => r.id);
  if (extra.length) await supa.from(T).update({ revoked_at: now }).in("id", extra);
  return { ok: true, user_key };
}
// Прежнее имя (админка, /api/admin/push): то же сохранение, владелец — сотрудник из сессии.
export async function saveSubscription(session, sub, lang, ua) {
  if (!pushUserKey(session)) return { ok: false, error: "db" };
  return saveDevice(session, sub, lang, ua);
}

// Устройство по адресу подписки (адрес знает только само устройство и сервер). null — нет или отключено.
export async function deviceByEndpoint(endpoint) {
  if (!supa || !endpointOk(endpoint)) return null;
  const { data } = await supa.from(T).select(COLS).eq("endpoint", String(endpoint)).is("revoked_at", null).maybeSingle();
  return data || null;
}
export async function revokeEndpoint(endpoint) {
  if (!supa || !endpointOk(endpoint)) return { ok: false, error: "db" };
  const { error } = await supa.from(T).update({ revoked_at: new Date().toISOString() }).eq("endpoint", String(endpoint));
  return error ? { ok: false, error: noPushTable(error) ? "sql_needed" : "db" } : { ok: true };
}

// Подписки Tati → уведомления в приложение (колонка chat_subscriptions.push_user, sql/049).
const noCol = (e) => /push_user|column|schema cache/i.test(String(e?.message || ""));
const SUB_TTL = 30 * 864e5; // как у ссылки в Telegram: кнопка из чата действует 30 дней
// Кнопка «Получать уведомления в приложении» под ответом Tati: token — из ссылки подписки в этом же чате.
export async function bindSubToken(userKey, token) {
  if (!supa || !userKey || !/^[A-Za-z0-9_-]{8,40}$/.test(String(token || ""))) return { ok: false, error: "bad_request" };
  const { data: sub, error } = await supa.from("chat_subscriptions").select("*").eq("token", token).maybeSingle();
  if (error || !sub) return { ok: false, error: "not_found" };
  if (!("push_user" in sub)) return { ok: false, error: "sql_needed" };
  if (sub.push_user && sub.push_user !== userKey) return { ok: false, error: "used" };
  const now = new Date();
  if (!sub.push_user && !sub.chat_id && now - new Date(sub.created_at) > SUB_TTL) return { ok: false, error: "expired" };
  const upd = { push_user: userKey, active: true, stopped_at: null };
  if (!sub.consent_at || !sub.active) upd.consent_at = now.toISOString(); // согласие = нажатие кнопки
  const { error: e2 } = await supa.from("chat_subscriptions").update(upd).eq("id", sub.id);
  return e2 ? { ok: false, error: noCol(e2) ? "sql_needed" : "db" } : { ok: true, id: sub.id };
}
// «Включить уведомления» в кабинете при входе через Telegram: действующие подписки этого Telegram
// начинают приходить и в приложение (в Telegram остаются, там они выключаются отдельно).
export async function bindTelegramSubs(userKey, tgId) {
  if (!supa || !userKey || !/^\d{3,15}$/.test(String(tgId ?? ""))) return { ok: false };
  const { error } = await supa.from("chat_subscriptions").update({ push_user: userKey }).eq("chat_id", Number(tgId)).eq("active", true).is("push_user", null);
  return error ? { ok: false, error: noCol(error) ? "sql_needed" : "db" } : { ok: true };
}
export async function listPushSubs(userKey) {
  if (!supa || !userKey) return { ok: true, rows: [] };
  const { data, error } = await supa.from("chat_subscriptions").select("*").eq("push_user", userKey).order("created_at", { ascending: false }).limit(20);
  if (error) return { ok: false, error: noCol(error) ? "sql_needed" : "db", rows: [] };
  return { ok: true, rows: data || [] };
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
    // Только сотрудники: с этапа 2 в таблице есть и устройства клиентов.
    const rows = (data || []).filter((r) => isStaffRow(r) && (!perm || r.perms?.super === true || r.perms?.[perm] === true));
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

// На все устройства владельца по ключу (клиент: подписки Tati; кнопка «Проверить» без входа).
export async function pushKey(userKey, build, opts) {
  try {
    if (!supa || !userKey) return { sent: 0, failed: 0, error: "db" };
    const { data, error } = await supa.from(T).select(COLS).eq("user_key", userKey).is("revoked_at", null).limit(MAX_DEVICES);
    if (error) return { sent: 0, failed: 0, error: noPushTable(error) ? "sql_needed" : "db" };
    return await fanout(data || [], build, opts);
  } catch (e) { console.error("push:", e?.message); return { sent: 0, failed: 0, error: "error" }; }
}
// На одно устройство (строка из deviceByEndpoint).
export async function pushDevice(row, build, opts) {
  try { return row ? await fanout([row], build, opts) : { sent: 0, failed: 0 }; }
  catch (e) { console.error("push:", e?.message); return { sent: 0, failed: 0, error: "error" }; }
}

// ───────────── Тексты уведомлений (на языке устройства) ─────────────
// В тексте нет телефонов и почты: уведомление видно на заблокированном экране.
const pathOf = (u) => { const p = String(u || "").replace(/^https?:\/\/[^/]+/, "").replace(/^\/(ru|en|ka)(?=\/|$)/, ""); return p.startsWith("/") ? p : "/"; };
export const pushMsg = {
  test: () => (lang) => ({ title: tr(lang, "push_test_t"), body: tr(lang, "push_test_b"), url: `/${lang}/admin/day`, tag: "bx-test" }),
  testClient: () => (lang) => ({ title: tr(lang, "push_test_t"), body: tr(lang, "push_test_b"), url: `/${lang}`, tag: "bx-test" }),
  // Подписка Tati: одно объявление / утренняя сводка. Карточки публичные (те же, что в чате и в Telegram).
  subOne: (card, img) => (lang) => ({ title: tr(lang, "push_sub_one"), body: cut([card.price, card.title, [card.address, card.city].filter(Boolean).join(", ")].filter(Boolean).join(" · "), 170), url: `/${lang}${pathOf(card.url)}`, tag: `bx-sub-${card.id}`, ...(img ? { image: img } : {}) }),
  subDigest: (cards) => (lang) => ({ title: tr(lang, "push_sub_many").replace("{n}", cards.length), body: cut(cards.map((c) => [c.price, c.title].filter(Boolean).join(" ")).join(" · "), 170), url: `/${lang}/new?ids=${cards.map((c) => encodeURIComponent(String(c.id))).join(",")}`, tag: "bx-sub-digest" }),
  lead: (lead) => (lang) => ({ title: tr(lang, "push_lead_t"), body: cut([lead.name, lead.object_title || lead.type].filter(Boolean).join(" · "), 160), url: `/${lang}/admin/leads`, tag: `bx-lead-${lead.id}` }),
  showing: (s, isNew) => (lang) => ({ title: tr(lang, isNew ? "push_show_new" : "push_show_upd"), body: cut([s.when, s.address, s.client].filter(Boolean).join(" · "), 160), url: `/${lang}/admin/crm/showings`, tag: `bx-show-${s.id}` }),
  moderation: (l) => (lang) => ({ title: tr(lang, "push_mod_t"), body: cut([l.building_name, l.price].filter(Boolean).join(" · "), 160), url: `/${lang}/admin`, tag: `bx-mod-${l.id}` }),
  calendar: (ev) => (lang) => ({ title: cut(`⏰ ${ev.title}`, 90), body: cut([ev.when, ev.location].filter(Boolean).join(" · ") || tr(lang, "push_cal_t"), 160), url: `/${lang}/admin/calendar`, tag: `bx-cal-${ev.id}` }),
};
