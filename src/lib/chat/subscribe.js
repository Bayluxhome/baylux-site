// Подписка на подборки в Telegram из чата Hanna (T-20261118-02, дополнение 18.11).
//
// Поток: Hanna вызывает telegram_subscribe → createSubscription пишет строку в chat_subscriptions
// (active=false) и отдаёт deep link https://t.me/<бот>?start=s_<token>. Клиент жмёт кнопку в виджете →
// бот сайта (вебхук /api/tg) получает «/start s_<token>» → handleSubscribeStart привязывает chat_id,
// ставит consent_at и active=true и сразу присылает подборку (3–5 вариантов). «/stop» → handleStop.
// Рассылки новых вариантов здесь НЕТ (следующий шаг).
//
// Модуль без серверных импортов: база (db = supabase-клиент), выдача объектов и отправка
// передаются параметрами — так обработчики можно прогнать тестом без Telegram и без базы.
import { randomBytes } from "crypto";
import { searchUnits } from "./search.js";
import { AREA_RE } from "../geo/area.js";
import { condName } from "../condition.js";
import { titlePlus } from "../rooms.js";

// Бот сайта — тот же, что TELEGRAM_BOT_TOKEN и вебхук /api/tg (вход на сайт: /api/tg-login-init).
export const BOT_USERNAME = (process.env.TELEGRAM_BOT_USERNAME || "baylux_leads_bot").replace(/^@/, "");
export const START_PREFIX = "s_";
const TOKEN_RE = /^[A-Za-z0-9_-]{8,40}$/;
const LINK_TTL_DAYS = 30; // неактивированная ссылка живёт 30 дней

const LANGS = ["ru", "en", "ka"];
const QUERY_KEYS = ["city", "deal", "type", "rooms", "budget_min", "budget_max", "currency", "district", "near", "radius_m", "near_sea", "area_min", "area_max", "price_per_m2_min", "price_per_m2_max", "sort", "area", "condition", "verified_only"];

export function newSubToken() { return randomBytes(9).toString("base64url"); }
export function deepLink(token) { return `https://t.me/${BOT_USERNAME}?start=${START_PREFIX}${token}`; }

// Только известные параметры поиска, короткие значения.
export function cleanQuery(input) {
  const q = {};
  for (const k of QUERY_KEYS) {
    const v = input?.[k];
    if (v === undefined || v === null || v === "") continue;
    // область с карты (T-20261129-08): строка «широта,долгота;…», длиннее обычных значений
    if (k === "area") { const s = String(v); if (s.length <= 2000 && AREA_RE.test(s)) q.area = s; continue; }
    // «только проверенные Baylux» (T-20261129-13): храним только true, поиск подписки берёт его как verified_only
    if (k === "verified_only") { if (v === true || v === "true") q.verified_only = true; continue; }
    if (typeof v === "number" || typeof v === "boolean") q[k] = v;
    else q[k] = String(v).slice(0, 80);
  }
  return q;
}

// Токен подборки: из ctx (создана в этом ответе) или из ссылки /c/<token>, которую передала модель.
export function collectionTokenOf(input, ctx) {
  if (ctx?.collectionToken) return ctx.collectionToken;
  const raw = String(input?.collection_url || input?.collection_token || "");
  const m = raw.match(/\/c\/([A-Za-z0-9_-]{8,32})/) || raw.match(/^([A-Za-z0-9_-]{8,32})$/);
  return m ? m[1] : null;
}

/** Создать подписку (ещё не активную). Нет таблицы/базы → { ok:false }, кнопку не показываем. */
export async function createSubscription(db, input, ctx = {}) {
  if (!db) return { ok: false, error: "not_available" };
  const query = cleanQuery(input || {});
  if (!query.city && !query.deal && !query.area) return { ok: false, error: "need_city_or_deal" };
  const row = {
    token: newSubToken(),
    query,
    collection_token: collectionTokenOf(input, ctx),
    lang: LANGS.includes(ctx.lang) ? ctx.lang : "ru",
    active: false,
  };
  const { data, error } = await db.from("chat_subscriptions").insert(row).select("token").single();
  if (error || !data) return { ok: false, error: "not_available" }; // в т.ч. таблицы ещё нет
  const url = deepLink(data.token);
  ctx.subscribeUrl = url;
  ctx.subscribeToken = data.token; // T-20261205-01: метки первого захода к подписке
  return { ok: true, button_shown: true };
}

// ---------- Бот ----------
const TXT = {
  ru: {
    subscribed: "Вы подписались на подборки Baylux. Мои подписки, пауза и остановка: /podpiski. Отписаться от всего: /stop",
    ready: "Готово, вы подписаны:", will: "Пришлю новые квартиры, как появятся.", now: "Подходящие варианты сейчас:",
    none_now: "Сейчас точных совпадений нет.", manage: "Мои подписки: /podpiski. Отписаться от всего: /stop",
    channel: "Новые объявления собственников и наши объекты выходят в канале:",
    first: "Подборка по вашему запросу:",
    none: "Сейчас точных совпадений нет. Как только появятся подходящие варианты, пришлю их сюда.",
    coll: "Ваша подборка на сайте:",
    stopped: "Вы отписались от подборок Baylux. Больше сообщений о подборках не будет. Подписаться снова можно из чата на сайте.",
    not_sub: "У вас нет активных подписок на подборки Baylux.",
    bad: "Ссылка на подписку устарела или уже использована. Откройте чат на сайте bayluxhome.com и нажмите кнопку ещё раз.",
  },
  en: {
    subscribed: "You have subscribed to Baylux selections. My subscriptions, pause and stop: /podpiski. Unsubscribe from everything: /stop",
    ready: "Done, you are subscribed:", will: "I will send new flats as soon as they appear.", now: "Matching options right now:",
    none_now: "No exact matches right now.", manage: "My subscriptions: /podpiski. Unsubscribe from everything: /stop",
    channel: "New listings from owners and our own properties are posted in the channel:",
    first: "Selection for your request:",
    none: "No exact matches right now. As soon as suitable options appear, I will send them here.",
    coll: "Your selection on the website:",
    stopped: "You have unsubscribed from Baylux selections. No more selection messages will be sent. You can subscribe again from the chat on the website.",
    not_sub: "You have no active Baylux selection subscriptions.",
    bad: "This subscription link has expired or was already used. Open the chat on bayluxhome.com and tap the button again.",
  },
  ka: {
    subscribed: "თქვენ გამოიწერეთ Baylux-ის შერჩევები. ჩემი გამოწერები, პაუზა და გაჩერება: /podpiski. ყველაფრის გაუქმება: /stop",
    ready: "მზადაა, გამოწერა ჩართულია:", will: "ახალ ბინებს გამოჩენისთანავე გამოგიგზავნით.", now: "შესაფერისი ვარიანტები ახლა:",
    none_now: "ზუსტი შესაბამისობა ახლა არ არის.", manage: "ჩემი გამოწერები: /podpiski. ყველაფრის გაუქმება: /stop",
    channel: "მესაკუთრეების ახალი განცხადებები და ჩვენი ობიექტები ქვეყნდება არხზე:",
    first: "შერჩევა თქვენი მოთხოვნით:",
    none: "ზუსტი შესაბამისობა ახლა არ არის. შესაფერისი ვარიანტების გამოჩენისთანავე აქ გამოგიგზავნით.",
    coll: "თქვენი შერჩევა საიტზე:",
    stopped: "თქვენ გააუქმეთ Baylux-ის შერჩევების გამოწერა. შეტყობინებები აღარ მოგივათ. ხელახლა გამოწერა შეგიძლიათ საიტის ჩატიდან.",
    not_sub: "Baylux-ის შერჩევების აქტიური გამოწერა არ გაქვთ.",
    bad: "გამოწერის ბმული ვადაგასულია ან უკვე გამოყენებულია. გახსენით ჩატი bayluxhome.com-ზე და ხელახლა დააჭირეთ ღილაკს.",
  },
};
const L = (lang) => TXT[LANGS.includes(lang) ? lang : "ru"];
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Текст первой подборки (HTML для Telegram). units — публичная выдача (getAllUnits + stripPrivate). */
export function firstSelectionText(sub, units, { siteUrl, rate } = {}) {
  const t = L(sub.lang);
  const res = searchUnits(units, { ...(sub.query || {}), limit: 3 }, { rate, lang: sub.lang, widen: false }); // подписка: только точные совпадения, без «поиска шире»
  // Первое сообщение после «Старт» сразу подтверждает подписку и называет запрос (Дмитрий 29.11 04:22).
  const lines = [`✅ <b>${esc(t.ready)}</b> ${esc(subLabel(sub.query, sub.lang))}`, esc(t.will), ""];
  if (res.items.length) {
    lines.push(`<b>${esc(t.now)}</b>`);
    res.items.forEach((c, i) => {
      const where = [c.address, c.city].filter(Boolean).join(", ");
      lines.push(`${i + 1}. ${esc(titlePlus(c.title))} · ${esc(c.price)}${where ? ` · ${esc(where)}` : ""}\n${siteUrl}${c.url}`);
    });
  } else lines.push(esc(t.none_now));
  if (sub.collection_token) lines.push("", `${esc(t.coll)} ${siteUrl}/c/${sub.collection_token}`);
  lines.push("", esc(t.manage));
  return { text: lines.join("\n"), count: res.items.length };
}

/** Разбор «/start s_<token>». null — это не наша команда. */
export function parseStart(text) {
  const m = String(text || "").trim().match(/^\/start(?:@\w+)?\s+s_([A-Za-z0-9_-]+)$/);
  return m && TOKEN_RE.test(m[1]) ? m[1] : null;
}
export const isStop = (text) => /^\/stop(?:@\w+)?$/i.test(String(text || "").trim());

/**
 * «/start s_<token>»: привязать chat_id, сохранить дату согласия, прислать первую подборку.
 * deps: { db, loadUnits: async () => units, send: async (chat_id, html) => any, siteUrl, rate, now? }
 */
export async function handleSubscribeStart(deps, msg, token) {
  const { db, send } = deps;
  const chat = msg.chat?.id;
  if (msg.chat?.type && msg.chat.type !== "private") return { ok: false, error: "not_private" };
  const { data: sub, error } = await db.from("chat_subscriptions").select("*").eq("token", token).maybeSingle();
  const now = deps.now ? deps.now() : new Date();
  const expired = sub && !sub.chat_id && (now - new Date(sub.created_at)) > LINK_TTL_DAYS * 864e5;
  const foreign = sub && sub.chat_id && String(sub.chat_id) !== String(chat);
  if (error || !sub || expired || foreign) {
    await send(chat, esc(L(sub?.lang || guessTgLang(msg)).bad));
    return { ok: false, error: !sub ? "not_found" : expired ? "expired" : foreign ? "used" : "db" };
  }
  const upd = { chat_id: chat, tg_username: msg.from?.username || null, active: true, stopped_at: null };
  if (!sub.consent_at || !sub.active) upd.consent_at = now.toISOString(); // повторный /start после /stop — новое согласие
  const { error: e2 } = await db.from("chat_subscriptions").update(upd).eq("id", sub.id);
  if (e2) { await send(chat, esc(L(sub.lang).bad)); return { ok: false, error: "db" }; }
  const units = await deps.loadUnits();
  const { text, count } = firstSelectionText({ ...sub, ...upd }, units, deps);
  // Кнопки «Пауза / Остановить / Изменить запрос» сразу под подтверждением (send без третьего параметра их просто не покажет).
  await send(chat, text, subKeyboard(sub.id, sub.lang, deps.siteUrl));
  // Бот не может сам подписать человека на канал: даём ссылку (канал по городу запроса).
  try { const ch = deps.channelUrl ? deps.channelUrl(sub.query?.city) : ""; if (ch) await send(chat, esc(L(sub.lang).channel) + " " + ch); } catch { /* ссылка на канал не обязательна */ }
  return { ok: true, count };
}

/** «/stop»: отписать сразу все подписки этого чата. */
export async function handleStop(deps, msg) {
  const { db, send } = deps;
  const chat = msg.chat?.id;
  const { data } = await db.from("chat_subscriptions").update({ active: false, stopped_at: (deps.now ? deps.now() : new Date()).toISOString() })
    .eq("chat_id", chat).eq("active", true).select("lang");
  const lang = data?.[0]?.lang || guessTgLang(msg);
  await send(chat, esc(data?.length ? L(lang).stopped : L(lang).not_sub));
  return { ok: true, stopped: data?.length || 0 };
}

// ---------- Управление подпиской: кнопки в рассылке и команда /podpiski (T-20261129-03 п. 6) ----------
// Кнопки под каждым сообщением рассылки: sp:<id> пауза на 2 недели, ss:<id> «нашёл квартиру» = выключить ЭТУ
// подписку (бот, канал и другие подписки остаются), sr:<id> возобновить, «Изменить запрос» = ссылка на чат Tati.
export const PAUSE_DAYS = 14;
const MT = {
  ru: { pause: "⏸ Пауза на 2 недели", stop: "✅ Нашёл квартиру, остановить", change: "Изменить запрос", resume: "▶️ Возобновить",
    paused: (d) => `Пауза до ${d}. По этому запросу писать не буду, потом продолжу. Возобновить раньше: /podpiski`,
    stopped: "Поздравляю! Эту подписку остановила, сообщений по ней больше не будет. Бот и канал остаются с вами. Новый запрос можно оставить Tati на сайте bayluxhome.com",
    resumed: "Подписка снова работает: пришлю новые варианты, как появятся.",
    nopause: "Пауза скоро заработает. Пока можно остановить подписку кнопкой «Нашёл квартиру» и включить её снова в /podpiski.",
    foreign: "Это не ваша подписка.", done: "Готово",
    list: "Ваши подписки на подборки:", none: "Активных подписок нет. Оставьте запрос Tati на сайте bayluxhome.com и нажмите «Получать подборки в Telegram».",
    st_on: "работает", st_pause: (d) => `пауза до ${d}`, st_off: "остановлена",
    deal: { rent: "Аренда", sale: "Покупка", daily: "Посуточно" }, upto: "до", from: "от", rooms: "комн.", studio: "студия", near: "рядом:", any: "Любой запрос", area: "область на карте", more: "и больше", verified: "только проверенные" },
  en: { pause: "⏸ Pause for 2 weeks", stop: "✅ Found a flat, stop", change: "Change request", resume: "▶️ Resume",
    paused: (d) => `Paused until ${d}. I will not write about this request and will continue afterwards. Resume earlier: /podpiski`,
    stopped: "Congratulations! This subscription is stopped, no more messages for it. The bot and the channel stay with you. You can leave a new request to Tati on bayluxhome.com",
    resumed: "The subscription is active again: I will send new options as they appear.",
    nopause: "Pause will be available soon. For now you can stop the subscription and turn it on again in /podpiski.",
    foreign: "This is not your subscription.", done: "Done",
    list: "Your selection subscriptions:", none: "No active subscriptions. Leave a request to Tati on bayluxhome.com and tap “Get selections in Telegram”.",
    st_on: "active", st_pause: (d) => `paused until ${d}`, st_off: "stopped",
    deal: { rent: "Rent", sale: "Purchase", daily: "Daily rent" }, upto: "up to", from: "from", rooms: "rooms", studio: "studio", near: "near:", any: "Any request", area: "map area", more: "and more", verified: "verified only" },
  ka: { pause: "⏸ პაუზა 2 კვირით", stop: "✅ ბინა ვიპოვე, გაჩერება", change: "მოთხოვნის შეცვლა", resume: "▶️ განახლება",
    paused: (d) => `პაუზა ${d}-მდე. ამ მოთხოვნით არ მოგწერთ, შემდეგ გავაგრძელებ. უფრო ადრე განახლება: /podpiski`,
    stopped: "გილოცავთ! ეს გამოწერა გაჩერებულია, შეტყობინებები აღარ მოვა. ბოტი და არხი თქვენთან რჩება. ახალი მოთხოვნა შეგიძლიათ დაუტოვოთ Tati-ს საიტზე bayluxhome.com",
    resumed: "გამოწერა ისევ მუშაობს: ახალ ვარიანტებს გამოგიგზავნით.",
    nopause: "პაუზა მალე ამუშავდება. ახლა შეგიძლიათ გამოწერის გაჩერება და ხელახლა ჩართვა: /podpiski",
    foreign: "ეს თქვენი გამოწერა არ არის.", done: "მზადაა",
    list: "თქვენი გამოწერები:", none: "აქტიური გამოწერა არ გაქვთ. დაუტოვეთ მოთხოვნა Tati-ს საიტზე bayluxhome.com და დააჭირეთ ღილაკს „შერჩევების მიღება Telegram-ში“.",
    st_on: "მუშაობს", st_pause: (d) => `პაუზა ${d}-მდე`, st_off: "გაჩერებულია",
    deal: { rent: "ქირავდება", sale: "ყიდვა", daily: "დღიურად" }, upto: "მდე:", from: "დან:", rooms: "ოთახი", studio: "სტუდიო", near: "ახლოს:", any: "ნებისმიერი მოთხოვნა", area: "არეალი რუკაზე", more: "და მეტი", verified: "მხოლოდ შემოწმებული" },
};
const M = (lang) => MT[LANGS.includes(lang) ? lang : "ru"];
const fmtDay = (d) => { const x = new Date(new Date(d).getTime() + 4 * 3600e3); return `${String(x.getUTCDate()).padStart(2, "0")}.${String(x.getUTCMonth() + 1).padStart(2, "0")}.${x.getUTCFullYear()}`; };
const isPaused = (sub, now) => !!sub.paused_until && new Date(sub.paused_until).getTime() > now.getTime();

/** Кнопки под сообщением рассылки. siteUrl — для «Изменить запрос» (чат Tati на главной). */
export function subKeyboard(subId, lang, siteUrl) {
  const t = M(lang);
  const rows = [[{ text: t.pause, callback_data: `sp:${subId}` }], [{ text: t.stop, callback_data: `ss:${subId}` }]];
  if (siteUrl) rows.push([{ text: t.change, url: `${siteUrl}/${LANGS.includes(lang) && lang !== "ru" ? lang : ""}` }]);
  return { inline_keyboard: rows };
}
/** Запрос подписки одной строкой: «Аренда · Батуми · Старый город · 2+1 · до $800 · только проверенные» */
export function subLabel(query, lang) {
  const t = M(lang), q = query || {};
  const cur = String(q.currency || "").toUpperCase() === "GEL" ? "₾" : "$";
  const parts = [t.deal[q.deal] || "", q.city || "", q.district || "", q.area ? t.area : "", q.near ? `${t.near} ${q.near}` : "", condName(LANGS.includes(lang) ? lang : "ru", q.condition),
    roomsPart(q, t),
    q.budget_min ? `${t.from} ${cur}${q.budget_min}` : "", q.budget_max ? `${t.upto} ${cur}${q.budget_max}` : "", q.verified_only === true ? t.verified : ""].filter(Boolean);
  return parts.join(" · ") || t.any;
}

// Комнаты как в запросе: 1+1 / 2+1 / студия (rooms=N на сайте = N спален + гостиная; 4 = «4+1 и больше»).
function roomsPart(q, t) {
  if (q.rooms == null || q.rooms === "") return q.type === "studio" ? t.studio : "";
  const r = parseInt(q.rooms, 10);
  if (!Number.isFinite(r) || r < 0) return "";
  if (r === 0 || q.type === "studio") return t.studio;
  return r >= 4 ? `4+1 ${t.more}` : `${r}+1`;
}

/** Нажатие кнопки sp / ss / sr. true — обработано здесь. deps: { db, tg(method, body), now? } */
export async function handleSubCallback(deps, cb) {
  const m = String(cb?.data || "").match(/^(sp|ss|sr):(\d{1,12})$/);
  if (!m) return false;
  const { db, tg } = deps;
  const [, act, id] = m;
  const chat = cb.message?.chat?.id ?? cb.from?.id;
  const now = deps.now ? deps.now() : new Date();
  const { data: sub } = await db.from("chat_subscriptions").select("*").eq("id", Number(id)).maybeSingle();
  const t = M(sub?.lang || guessTgLang({ from: cb.from }));
  if (!sub || String(sub.chat_id) !== String(cb.from?.id)) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id, text: t.foreign, show_alert: true });
    return true;
  }
  let text = "";
  if (act === "sp") {
    const until = new Date(now.getTime() + PAUSE_DAYS * 864e5);
    const { error } = await db.from("chat_subscriptions").update({ paused_until: until.toISOString() }).eq("id", sub.id);
    text = error ? t.nopause : t.paused(fmtDay(until)); // нет колонки (sql/047 не выполнен) → честно говорим
  } else if (act === "ss") {
    await db.from("chat_subscriptions").update({ active: false, stopped_at: now.toISOString() }).eq("id", sub.id);
    text = t.stopped;
  } else {
    const upd = { active: true, stopped_at: null };
    const r = await db.from("chat_subscriptions").update({ ...upd, paused_until: null }).eq("id", sub.id);
    if (r?.error) await db.from("chat_subscriptions").update(upd).eq("id", sub.id);
    text = t.resumed;
  }
  await tg("answerCallbackQuery", { callback_query_id: cb.id, text: t.done });
  await tg("sendMessage", { chat_id: chat, text: `${text}\n${subLabel(sub.query, sub.lang)}`, disable_web_page_preview: true });
  return true;
}

export const isSubsList = (text) => /^\/(podpiski|subs|subscriptions)(?:@\w+)?$/i.test(String(text || "").trim());
/** «/podpiski»: список подписок этого чата (работающие, на паузе и остановленные за 60 дней) с кнопками. */
export async function handleSubsList(deps, msg) {
  const { db, tg } = deps;
  const chat = msg.chat?.id;
  if (msg.chat?.type && msg.chat.type !== "private") return { ok: false, error: "not_private" };
  const now = deps.now ? deps.now() : new Date();
  const { data } = await db.from("chat_subscriptions").select("*").eq("chat_id", chat).order("created_at", { ascending: false }).limit(20);
  const list = (data || []).filter((s) => s.active || (s.stopped_at && now - new Date(s.stopped_at) < 60 * 864e5)).slice(0, 8);
  const lang = list[0]?.lang || guessTgLang(msg);
  const t = M(lang);
  if (!list.length) { await tg("sendMessage", { chat_id: chat, text: t.none, disable_web_page_preview: true }); return { ok: true, count: 0 }; }
  await tg("sendMessage", { chat_id: chat, text: t.list });
  for (const s of list) {
    const tt = M(s.lang);
    const paused = s.active && isPaused(s, now);
    const state = !s.active ? tt.st_off : paused ? tt.st_pause(fmtDay(s.paused_until)) : tt.st_on;
    const rows = !s.active || paused
      ? [[{ text: tt.resume, callback_data: `sr:${s.id}` }], ...(s.active ? [[{ text: tt.stop, callback_data: `ss:${s.id}` }]] : [])]
      : [[{ text: tt.pause, callback_data: `sp:${s.id}` }], [{ text: tt.stop, callback_data: `ss:${s.id}` }]];
    await tg("sendMessage", { chat_id: chat, text: `${subLabel(s.query, s.lang)}\n${state}`, reply_markup: { inline_keyboard: rows }, disable_web_page_preview: true });
  }
  return { ok: true, count: list.length };
}

function guessTgLang(msg) {
  const c = String(msg?.from?.language_code || "").slice(0, 2);
  return c === "ka" ? "ka" : c === "en" ? "en" : "ru";
}
