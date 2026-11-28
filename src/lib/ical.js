// Календарь для «Мой день» (T-20261128-04): события из Google-календаря по секретной iCal-ссылке.
// Ссылка — только в переменной окружения BAYLUX_ICAL_URL (Vercel), в код и в браузер не попадает.
// Время Батуми: Asia/Tbilisi, UTC+4 круглый год.
const TZ = "Asia/Tbilisi";
const H4 = 4 * 3600e3;
const DAY = 864e5;
const WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

// Дата в Батуми (ГГГГ-ММ-ДД) со сдвигом в днях.
export function tbilisiDay(add = 0, now = Date.now()) {
  return new Date(now + H4 + add * DAY).toISOString().slice(0, 10);
}
// Начало суток в Батуми (мс UTC) для даты ГГГГ-ММ-ДД.
export function dayStartMs(day) {
  return Date.parse(day + "T00:00:00Z") - H4;
}

function tzOffsetMs(tz, utcMs) {
  try {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const p = Object.fromEntries(f.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(utcMs / 1000) * 1000;
  } catch { return H4; }
}

function parseDt(val, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(String(val || "").trim());
  if (!m) return null;
  if (!m[4]) return { allDay: true, ms: Date.UTC(+m[1], m[2] - 1, +m[3]) - H4 };
  const wall = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) return { allDay: false, ms: wall };
  const tz = (/TZID=([^;:]+)/.exec(params || "") || [])[1] || TZ;
  return { allDay: false, ms: wall - tzOffsetMs(tz, wall) };
}

const unesc = (s) => String(s || "").replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
const localDay = (ms) => new Date(ms + H4).toISOString().slice(0, 10);

export function parseIcal(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = { exdates: [] }; continue; }
    if (line === "END:VEVENT") { if (cur && cur.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const head = line.slice(0, i), val = line.slice(i + 1);
    const name = head.split(";")[0].toUpperCase(), params = head.slice(name.length);
    if (name === "SUMMARY") cur.title = unesc(val);
    else if (name === "LOCATION") cur.location = unesc(val);
    else if (name === "UID") cur.uid = val.trim();
    else if (name === "STATUS") cur.status = val.trim().toUpperCase();
    else if (name === "DTSTART") cur.start = parseDt(val, params);
    else if (name === "DTEND") cur.end = parseDt(val, params);
    else if (name === "RRULE") cur.rrule = Object.fromEntries(val.split(";").map((x) => x.split("=")));
    else if (name === "EXDATE") val.split(",").forEach((v) => { const d = parseDt(v, params); if (d) cur.exdates.push(localDay(d.ms)); });
    else if (name === "RECURRENCE-ID") { const d = parseDt(val, params); if (d) cur.recId = localDay(d.ms); }
  }
  return events;
}

// Попадает ли повторяющееся событие на день day (ГГГГ-ММ-ДД, Батуми). Простые правила Google:
// DAILY / WEEKLY (BYDAY) / MONTHLY (то же число) / YEARLY, INTERVAL, UNTIL, COUNT (только DAILY).
function recursOn(ev, day) {
  const r = ev.rrule, first = localDay(ev.start.ms);
  if (day < first) return false;
  const n = Math.round((Date.parse(day) - Date.parse(first)) / DAY);
  const iv = Math.max(1, parseInt(r.INTERVAL || "1", 10) || 1);
  const d = new Date(day + "T00:00:00Z"), f = new Date(first + "T00:00:00Z");
  if (r.FREQ === "DAILY") return n % iv === 0 && (!r.COUNT || n / iv < +r.COUNT);
  if (r.FREQ === "WEEKLY") {
    const days = r.BYDAY ? r.BYDAY.split(",").map((x) => x.slice(-2)) : [WD[f.getUTCDay()]];
    if (!days.includes(WD[d.getUTCDay()])) return false;
    const weekOf = (x) => Math.floor((x.getTime() / DAY + 3) / 7); // недели с понедельника
    return (weekOf(d) - weekOf(f)) % iv === 0;
  }
  if (r.FREQ === "MONTHLY") {
    if (r.BYDAY) return false; // «каждый 2-й вторник» не считаем, чтобы не показать неверное
    const months = (d.getUTCFullYear() - f.getUTCFullYear()) * 12 + d.getUTCMonth() - f.getUTCMonth();
    return d.getUTCDate() === f.getUTCDate() && months % iv === 0;
  }
  if (r.FREQ === "YEARLY") return d.getUTCDate() === f.getUTCDate() && d.getUTCMonth() === f.getUTCMonth() && (d.getUTCFullYear() - f.getUTCFullYear()) % iv === 0;
  return false;
}

// События на указанные дни (массив ГГГГ-ММ-ДД). Возвращает { day: [{title, location, allDay, ms, endMs}] }.
export function eventsForDays(events, days) {
  const out = Object.fromEntries(days.map((d) => [d, []]));
  const overridden = new Set(events.filter((e) => e.recId && e.uid).map((e) => e.uid + "|" + e.recId));
  for (const ev of events) {
    if (ev.status === "CANCELLED") continue;
    const dur = ev.end ? Math.max(0, ev.end.ms - ev.start.ms) : 0;
    for (const day of days) {
      const from = dayStartMs(day), to = from + DAY;
      let ms = null;
      if (ev.rrule && !ev.recId) {
        if (ev.exdates.includes(day) || overridden.has(ev.uid + "|" + day) || !recursOn(ev, day)) continue;
        ms = ev.start.allDay ? from : from + ((ev.start.ms + H4) % DAY + DAY) % DAY;
        if (ev.rrule.UNTIL) { const u = parseDt(ev.rrule.UNTIL, ""); if (u && ms > (u.allDay ? u.ms + DAY - 1 : u.ms)) continue; }
      } else {
        const end = ev.start.ms + (dur || 1);
        if (!(ev.start.ms < to && end > from)) continue;
        ms = ev.start.ms;
      }
      out[day].push({ title: ev.title || "", location: ev.location || "", allDay: !!ev.start.allDay, before: ms < from, ms, endMs: dur ? ms + dur : null });
    }
  }
  for (const d of days) out[d].sort((a, b) => (b.allDay - a.allDay) || a.ms - b.ms);
  return out;
}

// Причина сбоя для логов Vercel, БЕЗ самой ссылки (она секретная): код ответа, timeout, format, parse.
function icalWhy(e) {
  const m = String(e?.message || "");
  if (e?.name === "TimeoutError" || e?.name === "AbortError" || /timeout|aborted/i.test(m)) return "timeout 15s";
  if (/^ical (\d+|format)$/.test(m)) return m.slice(5);
  if (/fetch failed|ENOTFOUND|ECONN|network/i.test(m)) return "network";
  return "parse: " + (e?.name || "Error");
}
// { state: "off" | "error" | "ok", byDay }
export async function loadCalendar(days) {
  const url = process.env.BAYLUX_ICAL_URL;
  if (!url) return { state: "off", byDay: {} };
  try {
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error("ical " + r.status);
    const text = await r.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("ical format");
    return { state: "ok", byDay: eventsForDays(parseIcal(text), days) };
  } catch (e) { console.error("ical (my day):", icalWhy(e)); return { state: "error", byDay: {} }; }
}
