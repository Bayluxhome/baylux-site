// Рассылка новых объявлений подписчикам (T-20261128-07 п. 3). Чистая логика, всё внешнее приходит в deps.
//
// Кому: активные подписки chat_subscriptions (человек сам нажал Start в боте, отписка /stop).
// Что: новые объявления, подходящие под сохранённый запрос (тот же поиск, что в чате, только точные совпадения),
//      и только «наши» и собственников (tier 3–4); парсинг и агенты не рассылаются.
// Лимит (решение Мозга 28.11): не больше 3 отдельных сообщений в день на человека; остальное одной сводкой
//      в 09:00 на следующий день; 22:00–09:00 не пишем (накопленное уходит утром).
// deps: { subs, sent, units, okIds: Set<id> объявлений tier 3–4, rate, siteUrl, now, dry,
//         sendOne(chatId, { photo, html, kb, item, sub }) → bool, sendText(chatId, html, kb, { items, sub }) → bool, mark(rows) }
// item / items = { card, unit }: данные карточек для каналов без HTML (уведомления в приложение, api/cron/sub-push).
import { searchUnits } from "./search.js";
import { subKeyboard } from "./subscribe.js";
import { titlePlus } from "../rooms.js";

export const DAILY_MAX = 3;
const DAY = 864e5, GE = 4 * 3600e3; // Грузия UTC+4, без перехода на летнее время
const geDay = (d) => new Date(new Date(d).getTime() + GE).toISOString().slice(0, 10);
export const geHour = (d = new Date()) => new Date(new Date(d).getTime() + GE).getUTCHours();
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const TXT = {
  ru: { one: "Новое объявление по вашему запросу", digest: "Новые объявления по вашему запросу", stop: "Отписаться: /stop", open: "Открыть" },
  en: { one: "New listing for your request", digest: "New listings for your request", stop: "Unsubscribe: /stop", open: "Open" },
  ka: { one: "ახალი განცხადება თქვენი მოთხოვნით", digest: "ახალი განცხადებები თქვენი მოთხოვნით", stop: "გამოწერის გაუქმება: /stop", open: "გახსნა" },
};
const T = (lang) => TXT[lang] || TXT.ru;

function cardLine(c, u) {
  const am = (Array.isArray(u?.amenities) ? u.amenities : []).slice(0, 6).join(", ");
  return [`<b>${esc(titlePlus(c.title))}</b> · ${esc(c.price)}`, esc([c.address, c.city, c.distance].filter(Boolean).join(", ")), am ? esc(am) : ""].filter(Boolean).join("\n");
}

/** Новые подходящие объявления для подписки: [{ card, unit }], не больше 5 за раз. */
export function pendingFor(sub, units, okIds, sentIds, { rate } = {}) {
  const since = String(sub.consent_at || sub.created_at || "");
  const fresh = units.filter((u) => okIds.has(String(u.id)) && !sentIds.has(String(u.id)) && String(u.created_at || "") > since);
  if (!fresh.length) return [];
  const res = searchUnits(fresh, { ...(sub.query || {}), sort: "newest", limit: 5 }, { rate, lang: sub.lang, widen: false });
  const byId = new Map(fresh.map((u) => [String(u.id), u]));
  return res.items.map((c) => ({ card: c, unit: byId.get(String(c.id)) }));
}

export async function runNotify(deps) {
  const now = deps.now || new Date();
  const h = geHour(now);
  const out = { ok: true, subs: 0, people: 0, one: 0, digest: 0, digest_items: 0, held: 0, errors: 0, dry: !!deps.dry };
  if (!deps.dry && (h < 9 || h >= 22)) return { ...out, skipped: "quiet_hours" };
  const today = geDay(now);
  // что уже отправлено: по людям
  const sentBy = new Map(); // chat → { ids:Set, todayOne:number, todayAny:boolean }
  const st = (chat) => { const k = String(chat); if (!sentBy.has(k)) sentBy.set(k, { ids: new Set(), todayOne: 0, todayAny: false }); return sentBy.get(k); };
  for (const r of deps.sent || []) {
    const s = st(r.chat_id);
    s.ids.add(String(r.listing_id));
    if (geDay(r.sent_at) === today) { s.todayAny = true; if (r.kind !== "digest") s.todayOne++; }
  }
  const people = new Set();
  for (const sub of deps.subs || []) {
    if (!sub.active || !sub.chat_id) continue;
    // «Пауза на 2 недели» (кнопка в рассылке): молчим до даты; накопленное за паузу придёт после неё.
    if (sub.paused_until && new Date(sub.paused_until).getTime() > new Date(now).getTime()) { out.paused = (out.paused || 0) + 1; continue; }
    out.subs++;
    const s = st(sub.chat_id);
    const pend = pendingFor(sub, deps.units, deps.okIds, s.ids, deps);
    if (!pend.length) continue;
    people.add(String(sub.chat_id));
    const t = T(sub.lang);
    const link = (c) => `${deps.siteUrl}${String(c.url || "").replace(/^https?:\/\/[^/]+/, "")}`;
    const kb = subKeyboard(sub.id, sub.lang, deps.siteUrl); // ⏸ пауза / ✅ нашёл, остановить / изменить запрос
    const rows = (list, kind) => list.map((p) => ({ sub_id: sub.id, chat_id: sub.chat_id, listing_id: String(p.card.id), kind }));
    // Утро (09:00–09:59), сегодня этому человеку ещё не писали, накопилось больше одного → одна сводка.
    if (h === 9 && !s.todayAny && pend.length > 1) {
      const html = [`<b>${esc(t.digest)}</b>`, "", ...pend.map((p, i) => `${i + 1}. ${cardLine(p.card, p.unit)}\n${link(p.card)}`), ""].join("\n").trim();
      const ok = deps.dry ? true : await deps.sendText(sub.chat_id, html, kb, { items: pend, sub });
      if (!ok) { out.errors++; continue; }
      if (!deps.dry) await deps.mark(rows(pend, "digest"));
      pend.forEach((p) => s.ids.add(String(p.card.id)));
      s.todayAny = true; out.digest++; out.digest_items += pend.length;
      continue;
    }
    const left = Math.max(0, DAILY_MAX - s.todayOne);
    const now_ = pend.slice(0, left);
    out.held += pend.length - now_.length; // сверх лимита: уйдёт завтра утренней сводкой
    for (const p of now_) {
      const html = [`<b>${esc(t.one)}</b>`, cardLine(p.card, p.unit), link(p.card)].join("\n");
      const photo = /^https?:\/\//.test(String(p.unit?.img || p.unit?.unit_image || "")) ? (p.unit.img || p.unit.unit_image) : "";
      const ok = deps.dry ? true : await deps.sendOne(sub.chat_id, { photo, html, kb, item: p, sub });
      if (!ok) { out.errors++; break; }
      if (!deps.dry) await deps.mark(rows([p], "one"));
      s.ids.add(String(p.card.id)); s.todayOne++; s.todayAny = true; out.one++;
    }
  }
  out.people = people.size;
  return out;
}
