// Бот для собственника (T-20261128-06, этап 2):
//  1) подтверждение номера кнопкой «Поделиться номером»: сайт даёт ссылку «/start loginp_<token>»,
//     бот просит контакт, проверяет, что контакт свой (contact.user_id = id отправителя),
//     пишет номер в site_users.phone_verified и только потом завершает вход на сайте (login_tokens);
//  2) актуальность: раз в неделю вопрос «Объявление актуально?» [Да / Сдана / Снять],
//     «Сдана» → «до какого числа?» → listings.available_from и напоминание за 14 дней (решение Дмитрия r64, 29.11),
//     плюс в календарь Baylux (calendar_events): событие «Освобождается: адрес · собственник» на эту дату
//     и задача-напоминание сотрудникам за 14 дней (T-20261129-09),
//     нет ответа 7 дней → объявление снимается с публикации (status = rejected), не удаляется.
// Колонки: sql/043_owner_actual.sql. Без них проверка актуальности отвечает need_sql и никому не пишет.
//
// Модуль без серверных импортов: база (db), отправка в Telegram (tg) и состояние диалога
// (getDraft/saveDraft/clearDraft) передаются параметрами, поэтому его можно прогнать тестом.

export const PHONE_START = "loginp_";
const LANGS = ["ru", "en", "ka"];
const DAY = 864e5;
export const ASK_EVERY_DAYS = 7;   // спрашиваем раз в неделю
export const SILENCE_DAYS = 7;     // нет ответа столько дней → снимаем с публикации
export const REMIND_DAYS = 14;     // за сколько дней до «свободна с» напоминаем (r64: за 2 недели, было 7)
export const CAL_BY = "bot:actual-check"; // created_by у событий календаря, которые ставит бот
const MAX_PER_OWNER = 5;           // не больше вопросов одному человеку за один запуск
const SITE = "https://bayluxhome.com";

const TXT = {
  ru: {
    ph_ask: "Чтобы подтвердить номер, нажмите кнопку «Поделиться номером» внизу. Номер получит только Baylux, он станет контактом в вашем объявлении.",
    ph_btn: "📱 Поделиться номером", cancel: "Отмена",
    ph_ok: (p) => `✅ Номер ${p} подтверждён. Вернитесь на сайт: вход выполнен, объявление можно публиковать.`,
    ph_ok_foreign: (p) => `✅ Вход выполнен. Номер ${p} не грузинский: на сайте укажите грузинский номер (+995) для связи по объявлению.`,
    ph_alien: "Это не ваш контакт. Нажмите кнопку «Поделиться номером», чтобы отправить свой номер.",
    ph_expired: "Ссылка устарела. Вернитесь на сайт и нажмите кнопку подтверждения ещё раз.",
    ph_cancelled: "Подтверждение отменено.",
    q: (t) => `Здравствуйте! Ваше объявление «${t}» ещё актуально?`,
    yes: "✅ Да, актуально", rented: "🔑 Сдана", sold: "🤝 Продано", off: "Снять",
    yes_ok: "Спасибо! Объявление остаётся на сайте. Спрошу снова через неделю.",
    rented_q: "Поздравляю! До какого числа сдана? Нажмите кнопку или напишите дату, например 15.03.2027.",
    m1: "1 месяц", m3: "3 месяца", m6: "6 месяцев", m12: "12 месяцев", m0: "Не знаю",
    rented_ok: (d) => `Записала: свободна с ${d}. Объявление скрыто с сайта. За 14 дней до этой даты напомню и предложу вернуть его.`,
    rented_nodate: `Объявление скрыто с сайта. Вернуть его можно в кабинете: ${SITE}/my/objects`,
    off_ok: `Объявление снято с публикации, оно не удалено. Вернуть его можно в кабинете: ${SITE}/my/objects`,
    sold_ok: "Поздравляю! Объявление снято с публикации.",
    auto_off: (t) => `Ответа не было 7 дней, поэтому объявление «${t}» снято с публикации. Оно не удалено: вернуть можно кнопкой ниже или в кабинете ${SITE}/my/objects`,
    back: "↩️ Вернуть на сайт",
    remind: (t, d) => `Объявление «${t}»: квартира освобождается ${d}. Вернуть объявление на сайт?`,
    back_yes: "✅ Да, опубликовать", still: "🔑 Ещё сдана", back_no: "Не публиковать",
    back_ok: "Готово, объявление снова на сайте.",
    back_wait: "Объявление отправлено на проверку и появится на сайте после неё.",
    back_no_ok: "Хорошо, объявление остаётся скрытым.",
    date_bad: "Не поняла дату. Напишите в виде 15.03.2027.",
    date_past: "Эта дата уже прошла. Напишите будущую дату, например 15.03.2027.",
    not_yours: "Объявление не найдено среди ваших.",
    done: "Принято",
  },
  en: {
    ph_ask: "To confirm your number, tap “Share my number” below. Only Baylux receives it; it becomes the contact in your listing.",
    ph_btn: "📱 Share my number", cancel: "Cancel",
    ph_ok: (p) => `✅ Number ${p} confirmed. Go back to the site: you are logged in and can publish the listing.`,
    ph_ok_foreign: (p) => `✅ You are logged in. Number ${p} is not Georgian: on the site, enter a Georgian number (+995) for the listing.`,
    ph_alien: "This is not your contact. Tap “Share my number” to send your own number.",
    ph_expired: "The link has expired. Go back to the site and tap the confirm button again.",
    ph_cancelled: "Confirmation cancelled.",
    q: (t) => `Hello! Is your listing “${t}” still available?`,
    yes: "✅ Yes, available", rented: "🔑 Rented", sold: "🤝 Sold", off: "Take down",
    yes_ok: "Thank you! The listing stays on the site. I will ask again in a week.",
    rented_q: "Congratulations! Until what date is it rented? Tap a button or type a date, e.g. 15.03.2027.",
    m1: "1 month", m3: "3 months", m6: "6 months", m12: "12 months", m0: "Not sure",
    rented_ok: (d) => `Noted: available from ${d}. The listing is hidden from the site. I will remind you 14 days before that date and offer to bring it back.`,
    rented_nodate: `The listing is hidden from the site. You can bring it back in your cabinet: ${SITE}/en/my/objects`,
    off_ok: `The listing is taken down, not deleted. You can bring it back in your cabinet: ${SITE}/en/my/objects`,
    sold_ok: "Congratulations! The listing is taken down.",
    auto_off: (t) => `There was no answer for 7 days, so the listing “${t}” is taken down. It is not deleted: bring it back with the button below or in your cabinet ${SITE}/en/my/objects`,
    back: "↩️ Bring back to the site",
    remind: (t, d) => `Listing “${t}”: the property becomes available on ${d}. Bring the listing back to the site?`,
    back_yes: "✅ Yes, publish", still: "🔑 Still rented", back_no: "Do not publish",
    back_ok: "Done, the listing is on the site again.",
    back_wait: "The listing is sent for review and will appear on the site after it.",
    back_no_ok: "OK, the listing stays hidden.",
    date_bad: "I did not understand the date. Type it like 15.03.2027.",
    date_past: "This date has already passed. Type a future date, e.g. 15.03.2027.",
    not_yours: "The listing was not found among yours.",
    done: "Saved",
  },
  ka: {
    ph_ask: "ნომრის დასადასტურებლად დააჭირეთ ქვემოთ ღილაკს „ნომრის გაზიარება“. ნომერს მხოლოდ Baylux მიიღებს, ის თქვენი განცხადების კონტაქტი გახდება.",
    ph_btn: "📱 ნომრის გაზიარება", cancel: "გაუქმება",
    ph_ok: (p) => `✅ ნომერი ${p} დადასტურებულია. დაბრუნდით საიტზე: შესვლა შესრულდა, განცხადების გამოქვეყნება შეგიძლიათ.`,
    ph_ok_foreign: (p) => `✅ შესვლა შესრულდა. ნომერი ${p} ქართული არ არის: საიტზე მიუთითეთ ქართული ნომერი (+995) განცხადებისთვის.`,
    ph_alien: "ეს თქვენი კონტაქტი არ არის. დააჭირეთ ღილაკს „ნომრის გაზიარება“, რომ საკუთარი ნომერი გამოგზავნოთ.",
    ph_expired: "ბმული ვადაგასულია. დაბრუნდით საიტზე და ხელახლა დააჭირეთ დადასტურების ღილაკს.",
    ph_cancelled: "დადასტურება გაუქმდა.",
    q: (t) => `გამარჯობა! თქვენი განცხადება „${t}“ ისევ აქტუალურია?`,
    yes: "✅ დიახ, აქტუალურია", rented: "🔑 გაქირავდა", sold: "🤝 გაიყიდა", off: "მოხსნა",
    yes_ok: "გმადლობთ! განცხადება საიტზე რჩება. ერთ კვირაში ისევ გკითხავთ.",
    rented_q: "გილოცავთ! რა თარიღამდეა გაქირავებული? დააჭირეთ ღილაკს ან დაწერეთ თარიღი, მაგ. 15.03.2027.",
    m1: "1 თვე", m3: "3 თვე", m6: "6 თვე", m12: "12 თვე", m0: "არ ვიცი",
    rented_ok: (d) => `ჩავინიშნე: თავისუფალია ${d}-დან. განცხადება საიტიდან დამალულია. ამ თარიღამდე 14 დღით ადრე შეგახსენებთ და შემოგთავაზებთ დაბრუნებას.`,
    rented_nodate: `განცხადება საიტიდან დამალულია. დაბრუნება შეგიძლიათ კაბინეტში: ${SITE}/ka/my/objects`,
    off_ok: `განცხადება მოხსნილია, წაშლილი არ არის. დაბრუნება შეგიძლიათ კაბინეტში: ${SITE}/ka/my/objects`,
    sold_ok: "გილოცავთ! განცხადება მოხსნილია.",
    auto_off: (t) => `7 დღე პასუხი არ იყო, ამიტომ განცხადება „${t}“ მოხსნილია. ის წაშლილი არ არის: დააბრუნეთ ქვემოთ ღილაკით ან კაბინეტში ${SITE}/ka/my/objects`,
    back: "↩️ საიტზე დაბრუნება",
    remind: (t, d) => `განცხადება „${t}“: ბინა თავისუფლდება ${d}. დავაბრუნოთ განცხადება საიტზე?`,
    back_yes: "✅ დიახ, გამოქვეყნება", still: "🔑 ისევ გაქირავებულია", back_no: "არ გამოქვეყნდეს",
    back_ok: "მზადაა, განცხადება ისევ საიტზეა.",
    back_wait: "განცხადება გაიგზავნა შემოწმებაზე და მის შემდეგ გამოჩნდება საიტზე.",
    back_no_ok: "კარგი, განცხადება დამალული რჩება.",
    date_bad: "თარიღი ვერ გავიგე. დაწერეთ ასე: 15.03.2027.",
    date_past: "ეს თარიღი უკვე გავიდა. დაწერეთ მომავალი თარიღი, მაგ. 15.03.2027.",
    not_yours: "განცხადება თქვენს განცხადებებში ვერ მოიძებნა.",
    done: "მიღებულია",
  },
};
const L = (lang) => TXT[LANGS.includes(lang) ? lang : "ru"];
const tgLang = (from) => { const c = String(from?.language_code || "").slice(0, 2); return c === "ka" ? "ka" : c === "en" ? "en" : "ru"; };

export function normIntlPhone(raw) {
  const s = String(raw || "").replace(/[^\d]/g, "");
  return s.length >= 8 && s.length <= 15 ? "+" + s : null;
}
export const isGePhone = (p) => /^\+995\d{9}$/.test(String(p || ""));
export function fmtDate(iso) { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; }
const isoDay = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
// «Сегодня» по времени Грузии (UTC+4, без перевода часов).
export function todayGe(now = new Date()) { return isoDay(new Date(now.getTime() + 4 * 3600e3)); }
export function hourGe(now = new Date()) { return new Date(now.getTime() + 4 * 3600e3).getUTCHours(); }
export function addMonthsIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return isoDay(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))));
}
const MONTHS = [
  ["янв", "jan", "იან"], ["фев", "feb", "თებ"], ["мар", "mar", "მარ"], ["апр", "apr", "აპრ"], ["ма", "may", "მაი"], ["июн", "jun", "ივნ"],
  ["июл", "jul", "ივლ"], ["авг", "aug", "აგვ"], ["сен", "sep", "სექ"], ["окт", "oct", "ოქტ"], ["ноя", "nov", "ნოე"], ["дек", "dec", "დეკ"],
];
/** Дата из текста: 15.03.2027, 15.03, 15/03/27, 2027-03-15, «15 марта», «до 1 июня 2027». Возвращает YYYY-MM-DD или null. */
export function parseDate(text, today = todayGe()) {
  const s = String(text || "").toLowerCase().trim();
  const [ty] = today.split("-").map(Number);
  let y, m, d;
  let r = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = s.match(/(\d{1,2})\s*[./-]\s*(\d{1,2})(?:\s*[./-]\s*(\d{2,4}))?/))) { d = +r[1]; m = +r[2]; y = r[3] ? (+r[3] < 100 ? 2000 + +r[3] : +r[3]) : 0; }
  else if ((r = s.match(/(\d{1,2})\s+([^\s\d.,]+)(?:\s+(\d{4}))?/))) {
    const w = r[2];
    // «мар» (март) проверяем раньше «ма» (май): идём по списку и берём самое длинное совпадение.
    let best = -1, bestLen = 0;
    MONTHS.forEach((names, i) => names.forEach((n) => { if (w.startsWith(n) && n.length > bestLen) { best = i; bestLen = n.length; } }));
    if (best < 0) return null;
    d = +r[1]; m = best + 1; y = r[3] ? +r[3] : 0;
  } else return null;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const mk = (yy) => { const t = new Date(Date.UTC(yy, m - 1, d)); return t.getUTCMonth() === m - 1 ? isoDay(t) : null; };
  if (y) return y >= ty && y <= ty + 10 ? mk(y) : null;
  const a = mk(ty);
  return a && a >= today ? a : mk(ty + 1); // без года: ближайшая будущая дата
}

const addDaysIso = (iso, n) => isoDay(new Date(Date.parse(iso + "T00:00:00Z") + n * DAY));

// ───────── Календарь Baylux: освобождение квартиры (T-20261129-09) ─────────
// Событие «Освобождается: адрес · собственник» на дату available_from и задача сотрудникам за REMIND_DAYS дней.
// Метка в note: «listing:<id>:free» / «listing:<id>:remind», по ней событие находится и переносится при смене даты.
// Ошибки календаря (нет таблицы sql/041 и т. п.) боту не мешают: возвращаем код, собственнику отвечаем как обычно.
const calTag = (id, what) => `listing:${id}:${what}`;
async function calRows(db, id) {
  const { data, error } = await db.from("calendar_events").select("id,note,kind,start_at,title,done").eq("created_by", CAL_BY).is("deleted_at", null).like("note", `listing:${id}:%`).limit(10);
  return error ? null : (data || []);
}
/** row: объявление (id, building_name, owner_name?, tg_user_id, is_test); iso: дата «свободна с»; who: имя собственника из Telegram. */
export async function syncFreeingCalendar(deps, row, iso, who, createOnly = false) {
  try {
    const { db } = deps;
    if (!row || !row.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return "skip";
    const now = deps.now ? deps.now() : new Date();
    const today = todayGe(now);
    const addr = String(row.building_name || "").replace(/^\[ТЕСТ\]\s*/, "").trim() || "адрес не указан";
    const owner = String(who || row.owner_name || "").trim() || `Telegram ${row.tg_user_id || ""}`.trim();
    const pre = row.is_test ? "[ТЕСТ] " : "";
    const remindDay = addDaysIso(iso, -REMIND_DAYS) > today ? addDaysIso(iso, -REMIND_DAYS) : today;
    const day = (d) => ({ start_at: `${d}T00:00:00+04:00`, end_at: `${addDaysIso(d, 1)}T00:00:00+04:00`, all_day: true });
    const link = `${SITE}/ru/admin/listings`;
    const want = [
      { what: "free", kind: "event", title: `${pre}Освобождается: ${addr} · ${owner}`.slice(0, 200), ...day(iso), remind_min: null,
        note: `${calTag(row.id, "free")}\nПоставил бот: собственник ответил «сдана до ${fmtDate(iso)}». Объявление скрыто с сайта, за ${REMIND_DAYS} дней бот сам спросит собственника, вернуть ли его.\n${link}` },
      { what: "remind", kind: "task", title: `${pre}Скоро освобождается: связаться с собственником · ${addr} · ${owner} (свободна с ${fmtDate(iso)})`.slice(0, 200), ...day(remindDay), remind_min: 0,
        note: `${calTag(row.id, "remind")}\nБот в этот день пишет собственнику «освобождается ${fmtDate(iso)}, вернуть объявление на сайт?». Проверить, что ответил; объект снова на сайт за 1–2 недели до освобождения.\n${link}` },
    ];
    const have = await calRows(db, row.id);
    if (have === null) return "error";
    const nowIso = now.toISOString();
    let made = 0, moved = 0;
    for (const w of want) {
      const { what, ...fields } = w;
      const old = have.find((r) => String(r.note || "").startsWith(calTag(row.id, what)));
      if (old) {
        if (createOnly) continue; // ежедневный обход только досоздаёт недостающее, имя и дату не переписывает
        if (String(old.title || "") === fields.title && new Date(old.start_at).getTime() === new Date(fields.start_at).getTime()) continue;
        const r = await db.from("calendar_events").update({ ...fields, done: false, updated_at: nowIso }).eq("id", old.id);
        if (r?.error) return "error";
        moved++;
      } else {
        const r = await db.from("calendar_events").insert({ ...fields, location: addr, assignee: "agent", created_by: CAL_BY, updated_at: nowIso });
        if (r?.error) return "error";
        made++;
      }
    }
    return made ? "created" : moved ? "updated" : "same";
  } catch { return "error"; }
}
/** Срок аренды стал неизвестен («ещё сдана», «не знаю») → события бота по этому объявлению скрываются (пометка deleted_at, строки остаются). */
export async function clearFreeingCalendar(deps, id) {
  try {
    const have = await calRows(deps.db, id);
    if (!have || !have.length) return 0;
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    for (const r of have) await deps.db.from("calendar_events").update({ deleted_at: nowIso, updated_at: nowIso }).eq("id", r.id);
    return have.length;
  } catch { return 0; }
}
/** Объявление вернули на сайт → задача-напоминание выполнена (событие «Освобождается» остаётся в календаре). */
async function doneFreeingTask(deps, id) {
  try {
    const have = await calRows(deps.db, id);
    const t = (have || []).find((r) => r.kind === "task" && !r.done);
    if (t) await deps.db.from("calendar_events").update({ done: true, updated_at: (deps.now ? deps.now() : new Date()).toISOString() }).eq("id", t.id);
  } catch { /* календарь не критичен */ }
}
const tgName = (from) => [from?.first_name, from?.last_name].filter(Boolean).join(" ").trim() + (from?.username ? ` @${from.username}` : "");
async function rowForCalendar(db, id) {
  let r = await db.from("listings").select("id,building_name,owner_name,tg_user_id,is_test").eq("id", id).maybeSingle();
  if (r?.error) r = await db.from("listings").select("id,building_name,tg_user_id").eq("id", id).maybeSingle();
  return r?.data || null;
}

export function listingTitle(row) {
  return [row.type, String(row.building_name || "").replace(/^\[ТЕСТ\]\s*/, ""), row.price].filter(Boolean).join(", ").slice(0, 120);
}
const kb = (rows) => ({ inline_keyboard: rows });
function askKeyboard(row, t) {
  const second = row.deal === "sale" ? { text: t.sold, callback_data: `as:${row.id}` } : { text: t.rented, callback_data: `ar:${row.id}` };
  return kb([[{ text: t.yes, callback_data: `ay:${row.id}` }], [second, { text: t.off, callback_data: `ao:${row.id}` }]]);
}

// ───────── 1. Подтверждение номера ─────────
/** «/start loginp_<token>»: просим контакт. Вход на сайте завершится только после контакта. */
export async function startPhoneLogin(deps, msg, token) {
  const { db, tg, getDraft, saveDraft } = deps;
  const uid = msg.from.id, chat = msg.chat.id;
  const lang = deps.lang || tgLang(msg.from);
  const t = L(lang);
  if (!/^[a-f0-9]{16,64}$/i.test(String(token || ""))) { await tg("sendMessage", { chat_id: chat, text: t.ph_expired }); return { ok: false }; }
  const { data: lt } = await db.from("login_tokens").select("token").eq("token", token).maybeSingle();
  if (!lt) { await tg("sendMessage", { chat_id: chat, text: t.ph_expired }); return { ok: false }; }
  const cur = await getDraft(uid);
  const prev = cur && cur.step && cur.step !== "verify_phone" && cur.step !== "actual_date" ? { step: cur.step, data: cur.data || {} } : (cur?.data?.prev || null);
  await saveDraft(uid, "verify_phone", { ltoken: token, lang, prev });
  await tg("sendMessage", {
    chat_id: chat, text: t.ph_ask,
    reply_markup: { keyboard: [[{ text: t.ph_btn, request_contact: true }], [{ text: t.cancel }]], resize_keyboard: true, one_time_keyboard: true },
  });
  return { ok: true };
}

async function restoreDraft(deps, uid, data) {
  if (data?.prev?.step) await deps.saveDraft(uid, data.prev.step, data.prev.data || {});
  else await deps.clearDraft(uid);
}

/**
 * Сообщение в личном чате: контакт для подтверждения номера или дата «сдана до».
 * Возвращает true, если сообщение обработано здесь (остальной бот его не трогает).
 */
export async function handleOwnerMessage(deps, msg) {
  const { db, tg, getDraft } = deps;
  if (msg.chat?.type && msg.chat.type !== "private") return false;
  const uid = msg.from.id, chat = msg.chat.id;
  const text = String(msg.text || "").trim();
  const d = await getDraft(uid);
  if (!d || (d.step !== "verify_phone" && d.step !== "actual_date")) return false;
  const data = d.data || {};
  const t = L(data.lang || tgLang(msg.from));
  const rm = { remove_keyboard: true };
  const cancel = text === "/cancel" || /^(отмена|cancel|გაუქმება)$/i.test(text) || text.startsWith("❌");
  // Любая другая команда бота важнее: выходим из шага и отдаём сообщение основному боту.
  if (text.startsWith("/") && !cancel) { await restoreDraft(deps, uid, data); return false; }

  if (d.step === "verify_phone") {
    if (cancel) { await restoreDraft(deps, uid, data); await tg("sendMessage", { chat_id: chat, text: t.ph_cancelled, reply_markup: rm }); return true; }
    const c = msg.contact;
    if (!c || !c.phone_number) {
      await tg("sendMessage", { chat_id: chat, text: t.ph_ask, reply_markup: { keyboard: [[{ text: t.ph_btn, request_contact: true }], [{ text: t.cancel }]], resize_keyboard: true, one_time_keyboard: true } });
      return true;
    }
    if (Number(c.user_id) !== Number(uid)) { await tg("sendMessage", { chat_id: chat, text: t.ph_alien }); return true; }
    const phone = normIntlPhone(c.phone_number);
    const { data: lt } = await db.from("login_tokens").select("token").eq("token", data.ltoken).maybeSingle();
    if (!lt || !phone) { await restoreDraft(deps, uid, data); await tg("sendMessage", { chat_id: chat, text: t.ph_expired, reply_markup: rm }); return true; }
    const now = (deps.now ? deps.now() : new Date()).toISOString();
    const base = { tg_user_id: uid, username: msg.from.username || "", name: msg.from.first_name || "", last_login: now };
    // Подтверждённый номер: site_users.phone_verified (+ дата). Нет колонок (sql/043 не выполнен) → вход без отметки.
    const r1 = await db.from("site_users").upsert({ ...base, phone_verified: phone, phone_verified_at: now }, { onConflict: "tg_user_id" });
    if (r1?.error) await db.from("site_users").upsert(base, { onConflict: "tg_user_id" });
    await db.from("login_tokens").update({ tg_user_id: uid, name: msg.from.first_name || "", username: msg.from.username || "" }).eq("token", data.ltoken);
    await restoreDraft(deps, uid, data);
    await tg("sendMessage", { chat_id: chat, text: isGePhone(phone) ? t.ph_ok(phone) : t.ph_ok_foreign(phone), reply_markup: rm });
    return true;
  }

  // actual_date: ждём дату «сдана до»
  if (cancel) { await restoreDraft(deps, uid, data); await tg("sendMessage", { chat_id: chat, text: t.rented_nodate, disable_web_page_preview: true }); return true; }
  const today = todayGe(deps.now ? deps.now() : new Date());
  const iso = parseDate(text, today);
  if (!iso) { await tg("sendMessage", { chat_id: chat, text: t.date_bad }); return true; }
  if (iso <= today) { await tg("sendMessage", { chat_id: chat, text: t.date_past }); return true; }
  const { data: row } = await db.from("listings").select("id,tg_user_id,lang").eq("id", data.listing_id).maybeSingle();
  if (!row || Number(row.tg_user_id) !== Number(uid)) { await restoreDraft(deps, uid, data); await tg("sendMessage", { chat_id: chat, text: t.not_yours }); return true; }
  await db.from("listings").update({ available_from: iso, avail_reminded_at: null }).eq("id", row.id);
  await syncFreeingCalendar(deps, await rowForCalendar(db, row.id), iso, tgName(msg.from));
  await restoreDraft(deps, uid, data);
  await tg("sendMessage", { chat_id: chat, text: L(row.lang || data.lang).rented_ok(fmtDate(iso)) });
  return true;
}

// ───────── 2. Актуальность ─────────
const COLS = "id,lang,type,deal,building_name,price,status,tg_user_id,created_at,bumped_at,managed_by_baylux,is_test,batch_id,source_url,seller_type,actual_asked_at,actual_answered_at,actual_answer,available_from,avail_reminded_at,tg_post_id,tg_channel";

async function unpublish(deps, row, answer, extra = {}) {
  const now = (deps.now ? deps.now() : new Date()).toISOString();
  const upd = { status: "rejected", actual_answer: answer, actual_answered_at: now, ...extra };
  if (row.tg_post_id) {
    // пост в канале убираем так же, как при снятии модератором
    for (const mid of String(row.tg_post_id).split(",")) { try { await deps.tg("deleteMessage", { chat_id: row.tg_channel, message_id: Number(mid) }); } catch { /* пост уже удалён */ } }
    upd.tg_post_id = null;
  }
  const { error } = await deps.db.from("listings").update(upd).eq("id", row.id);
  return !error;
}

/** Нажатие кнопки в вопросе об актуальности. true — обработано здесь. */
export async function handleOwnerCallback(deps, cb) {
  const { db, tg } = deps;
  const m = String(cb.data || "").match(/^(ay|ar|as|ao|ab|an|ad):([A-Za-z0-9-]{1,40})(?::(\d{1,2}))?$/);
  if (!m) return false;
  const [, act, id, arg] = m;
  const uid = cb.from.id, chat = cb.message?.chat?.id ?? uid;
  const { data: row, error } = await db.from("listings").select(COLS).eq("id", id).maybeSingle();
  const t = L(row?.lang || tgLang(cb.from));
  if (error || !row || Number(row.tg_user_id) !== Number(uid)) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id, text: t.not_yours, show_alert: true });
    return true;
  }
  const now = deps.now ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const say = (text, reply_markup) => tg("sendMessage", { chat_id: chat, text, disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}) });
  await tg("answerCallbackQuery", { callback_query_id: cb.id, text: t.done });
  if (cb.message?.message_id && act !== "ad") { try { await tg("editMessageReplyMarkup", { chat_id: chat, message_id: cb.message.message_id, reply_markup: kb([]) }); } catch { /* кнопки уже убраны */ } }

  if (act === "ay") {
    await db.from("listings").update({ actual_answer: "yes", actual_answered_at: nowIso, ...(row.status === "approved" ? { bumped_at: nowIso, archive_notified: false } : {}) }).eq("id", id);
    await say(t.yes_ok);
  } else if (act === "ar") {
    await unpublish(deps, row, "rented", { available_from: null, avail_reminded_at: null });
    await clearFreeingCalendar(deps, id);
    const cur = await deps.getDraft(uid);
    const prev = cur && cur.step && cur.step !== "verify_phone" && cur.step !== "actual_date" ? { step: cur.step, data: cur.data || {} } : (cur?.data?.prev || null);
    await deps.saveDraft(uid, "actual_date", { listing_id: id, lang: row.lang || "ru", prev });
    await say(t.rented_q, kb([[1, 3].map((n) => ({ text: t["m" + n], callback_data: `ad:${id}:${n}` })), [6, 12].map((n) => ({ text: t["m" + n], callback_data: `ad:${id}:${n}` })), [{ text: t.m0, callback_data: `ad:${id}:0` }]]));
  } else if (act === "ad") {
    const n = Number(arg || 0);
    if (cb.message?.message_id) { try { await tg("editMessageReplyMarkup", { chat_id: chat, message_id: cb.message.message_id, reply_markup: kb([]) }); } catch { /* уже убраны */ } }
    const cur = await deps.getDraft(uid);
    if (cur?.step === "actual_date") await restoreDraft(deps, uid, cur.data || {});
    if ([1, 3, 6, 12].includes(n)) {
      const iso = addMonthsIso(todayGe(now), n);
      await db.from("listings").update({ available_from: iso, avail_reminded_at: null }).eq("id", id);
      await syncFreeingCalendar(deps, (await rowForCalendar(db, id)) || row, iso, tgName(cb.from));
      await say(t.rented_ok(fmtDate(iso)));
    } else await say(t.rented_nodate);
  } else if (act === "as") {
    await unpublish(deps, row, "sold");
    await say(t.sold_ok);
  } else if (act === "ao") {
    await unpublish(deps, row, "off");
    await say(t.off_ok);
  } else if (act === "an") {
    await db.from("listings").update({ actual_answered_at: nowIso }).eq("id", id);
    await say(t.back_no_ok);
  } else if (act === "ab") {
    // Вернуть на сайт. Тест остаётся тестом (pending, на сайт не попадает).
    // Возврат идёт через ту же автомодерацию, что и новое объявление (deps.reapprove): чисто → сразу на сайт, иначе на проверку.
    if (!["auto_off", "rented", "off", "sold"].includes(row.actual_answer) || row.status !== "rejected") { await say(t.back_no_ok); return true; }
    let status = "pending";
    if (!row.is_test) { try { status = deps.reapprove ? await deps.reapprove(id) : "approved"; } catch { status = "pending"; } }
    await db.from("listings").update({ status, actual_answer: "yes", actual_answered_at: nowIso, bumped_at: nowIso, archive_notified: false }).eq("id", id);
    await doneFreeingTask(deps, id);
    if (status === "approved" && deps.onPublish) { try { await deps.onPublish(id); } catch { /* перевод и канал не критичны */ } }
    await say(status === "approved" ? t.back_ok : t.back_wait);
  }
  return true;
}

/**
 * Обход объявлений собственников. opts:
 *   all     — true: все объявления собственников (ACTUAL_CHECK=on); false: только тестовые (is_test);
 *   forceId — одно объявление, шаг forceStep: "ask" | "off" | "remind" (проверка сотрудником, без ожидания недели);
 * Возвращает счётчики. Нет колонок sql/043 → { ok:false, error:"need_sql" }.
 */
export async function runActualCheck(deps, opts = {}) {
  const { db, tg } = deps;
  const now = deps.now ? deps.now() : new Date();
  const nowIso = now.toISOString();
  const today = todayGe(now);
  const out = { ok: true, asked: 0, removed: 0, reminded: 0, skipped: 0 };
  let q = db.from("listings").select(COLS).not("tg_user_id", "is", null);
  if (opts.forceId) q = q.eq("id", opts.forceId);
  else if (opts.all) q = q.eq("seller_type", "owner").in("status", ["approved", "rejected"]).is("batch_id", null);
  else q = q.eq("is_test", true);
  const { data, error } = await q.order("created_at", { ascending: true }).limit(1000);
  if (error) return { ok: false, error: /actual_|available_from|avail_reminded|is_test/i.test(error.message || "") ? "need_sql" : "db" };
  const perOwner = new Map();
  const send = async (row, text, reply_markup) => {
    const r = await tg("sendMessage", { chat_id: row.tg_user_id, text, disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}) });
    return !(r && r.ok === false);
  };
  for (const row of data || []) {
    if (!opts.forceId && (row.managed_by_baylux || row.source_url)) continue; // под управлением Baylux и парсинг не трогаем
    const t = L(row.lang);
    const title = listingTitle(row);
    const live = row.is_test ? row.status !== "rejected" : row.status === "approved";
    const asked = row.actual_asked_at ? new Date(row.actual_asked_at).getTime() : 0;
    const answered = row.actual_answered_at ? new Date(row.actual_answered_at).getTime() : 0;
    const pending = asked > 0 && answered < asked;
    let step = null;
    if (opts.forceId) step = ["ask", "off", "remind"].includes(opts.forceStep) ? opts.forceStep : "ask";
    else if (live && pending) { if (now.getTime() - asked >= SILENCE_DAYS * DAY) step = "off"; }
    else if (live) {
      const base = Math.max(new Date(row.created_at || 0).getTime() || 0, new Date(row.bumped_at || 0).getTime() || 0, answered);
      if (now.getTime() - base >= ASK_EVERY_DAYS * DAY) step = "ask";
    } else if (row.actual_answer === "rented" && row.available_from && !row.avail_reminded_at) {
      const until = String(row.available_from).slice(0, 10);
      if (until >= today) { const c = await syncFreeingCalendar(deps, row, until, "", true); if (c === "created") out.calendar = (out.calendar || 0) + 1; }
      const edge = isoDay(new Date(new Date(today + "T00:00:00Z").getTime() + REMIND_DAYS * DAY));
      if (until <= edge) step = "remind";
    }
    if (!step) continue;
    if (step === "off") {
      if (await unpublish(deps, row, "auto_off")) { out.removed++; await send(row, t.auto_off(title), kb([[{ text: t.back, callback_data: `ab:${row.id}` }]])); }
      continue;
    }
    const n = perOwner.get(row.tg_user_id) || 0;
    if (n >= MAX_PER_OWNER && !opts.forceId) { out.skipped++; continue; }
    perOwner.set(row.tg_user_id, n + 1);
    if (step === "ask") {
      if (await send(row, t.q(title), askKeyboard(row, t))) { await db.from("listings").update({ actual_asked_at: nowIso }).eq("id", row.id); out.asked++; }
      else out.skipped++;
    } else if (step === "remind") {
      const d = fmtDate(row.available_from) || fmtDate(today);
      const ok = await send(row, t.remind(title, d), kb([[{ text: t.back_yes, callback_data: `ab:${row.id}` }], [{ text: t.still, callback_data: `ar:${row.id}` }, { text: t.back_no, callback_data: `an:${row.id}` }]]));
      if (ok) { await db.from("listings").update({ avail_reminded_at: nowIso }).eq("id", row.id); out.reminded++; } else out.skipped++;
    }
  }
  return out;
}
