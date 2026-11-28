// Личная подписка на календарь Baylux для телефона (T-20261128-05): iPhone / Google Календарь.
// Адрес /api/calendar/ical/<секретный токен> — токен выдаётся сотруднику в /admin/calendar
// (кнопка «Подписка для телефона (iCal)») и хранится в calendar_tokens. Только чтение.
// Отдаём: свои события и задачи (с повторами RRULE/EXDATE), показы, освобождение квартир, заявки со сроком.
import { supa } from "@/lib/supabase";
import { t as tr } from "@/lib/dict";
import { DAY, wms, mswall, wallNow, compactDt, parseRule, buildRule, expandDt, wallToIso } from "@/lib/calendar";
import { loadOwn, loadShowings, loadFreeing, loadLeadsDue } from "@/lib/calendarData";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TZID = "Asia/Tbilisi";
const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utc = (wall) => wallToIso(wall).replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
// Перенос строк по 75 байт (RFC 5545).
function fold(line) {
  const out = []; let cur = "", bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 73) { out.push(cur); cur = " "; bytes = 1; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}

export async function GET(req, { params }) {
  const token = String(params.token || "").replace(/\.ics$/i, "");
  const notFound = () => new Response("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
  if (!supa || !/^[A-Za-z0-9_-]{24,64}$/.test(token)) return notFound();
  let tk = null;
  try { tk = (await supa.from("calendar_tokens").select("token, perms").eq("token", token).is("revoked_at", null).maybeSingle()).data; } catch { /* нет таблицы */ }
  if (!tk) return notFound();
  supa.from("calendar_tokens").update({ last_used_at: new Date().toISOString() }).eq("token", token).then(() => {}, () => {});

  // язык подписей — из ссылки (?lang=ru|en|ka), её выдаёт админка на языке сотрудника
  const lq = new URL(req.url).searchParams.get("lang");
  const lang = ["ru", "en", "ka"].includes(lq) ? lq : "ru";
  const t = (k) => tr(lang, k);
  const who = (w) => (w === "agent" ? t("cal_who_agent") : w ? t("al_who_" + w) : "");

  const today = wallNow().slice(0, 10);
  const from = mswall(wms(today) - 60 * DAY, true), to = mswall(wms(today) + 400 * DAY, true);
  const perms = tk.perms || {};
  const none = { rows: [] };
  const [own, showings, freeing, leads] = await Promise.all([
    loadOwn(from, to),
    perms.crm ? loadShowings(from, to) : none,
    perms.crm ? loadFreeing(mswall(wms(today) - 7 * DAY, true), to) : none,
    perms.leads ? loadLeadsDue(from, to) : none,
  ]);

  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const L = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Baylux Home//Calendar//RU", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Baylux", `X-WR-TIMEZONE:${TZID}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M",
    "BEGIN:VTIMEZONE", `TZID:${TZID}`, "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0400", "TZOFFSETTO:+0400", "TZNAME:+04", "END:STANDARD", "END:VTIMEZONE",
  ];
  const ev = (uid, lines) => { L.push("BEGIN:VEVENT", `UID:${uid}@bayluxhome.com`, `DTSTAMP:${stamp}`, ...lines.filter(Boolean), "END:VEVENT"); };
  const allDay = (start, end) => [`DTSTART;VALUE=DATE:${compactDt(start)}`, `DTEND;VALUE=DATE:${compactDt(end || mswall(wms(start) + DAY, true))}`];

  for (const r of own.rows) {
    const lines = [];
    const mark = r.kind === "task" ? (r.done ? "☑ " : "☐ ") : "";
    lines.push(`SUMMARY:${esc(mark + r.title)}`);
    if (r.all_day) lines.push(...allDay(r.start, r.end));
    else if (r.rrule) lines.push(`DTSTART;TZID=${TZID}:${compactDt(r.start)}`, `DTEND;TZID=${TZID}:${compactDt(r.end)}`);
    else lines.push(`DTSTART:${utc(r.start)}`, `DTEND:${utc(r.end)}`);
    if (r.rrule) {
      const p = parseRule(r.rrule);
      // UNTIL: для события со временем — в UTC, для «весь день» — дата
      if (p.UNTIL && !r.all_day) p.UNTIL = utc(expandDt(p.UNTIL.length === 8 ? p.UNTIL + "T235959" : p.UNTIL));
      if (p.UNTIL && r.all_day) p.UNTIL = p.UNTIL.slice(0, 8);
      lines.push(`RRULE:${buildRule(p)}`);
      for (const x of r.exdates || []) lines.push(r.all_day ? `EXDATE;VALUE=DATE:${compactDt(String(x).slice(0, 10))}` : `EXDATE;TZID=${TZID}:${compactDt(x)}`);
    }
    if (r.location) lines.push(`LOCATION:${esc(r.location)}`);
    const desc = [r.assignee ? `${t("al_f_who")}: ${who(r.assignee)}` : "", r.note].filter(Boolean).join("\n");
    if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
    if (r.remind_min !== "" && r.remind_min != null) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(r.title)}`, `TRIGGER:-PT${+r.remind_min}M`, "END:VALARM");
    ev(`own-${r.id}`, lines);
  }
  for (const s of showings.rows) ev(`show-${s.id}`, [`SUMMARY:${esc(t("cal_ics_show") + ": " + s.title)}`, `DTSTART:${utc(s.start)}`, `DTEND:${utc(s.end)}`, s.location && `LOCATION:${esc(s.location)}`, (s.who || s.note) && `DESCRIPTION:${esc([who(s.who), s.note].filter(Boolean).join("\n"))}`]);
  for (const o of freeing.rows) ev(`free-${o.id}-${o.date}`, [`SUMMARY:${esc(t("cal_ics_free") + ": " + o.title)}`, ...allDay(o.date), o.location && `LOCATION:${esc(o.location)}`]);
  for (const l of leads.rows) ev(`lead-${l.id}-${l.date}`, [`SUMMARY:${esc(t("cal_ics_lead") + ": " + l.title)}`, ...allDay(l.date), l.who && `DESCRIPTION:${esc(t("al_f_who") + ": " + who(l.who))}`]);
  L.push("END:VCALENDAR");

  return new Response(L.map(fold).join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="baylux.ics"', "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex, nofollow" },
  });
}
