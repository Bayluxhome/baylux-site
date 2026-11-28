// Календарь Baylux (T-20261128-05): общее для сервера и браузера, без серверных зависимостей.
// Время: Батуми (Asia/Tbilisi) = UTC+4 круглый год. В API и в браузере время ходит «локальной строкой»
// без пояса: 'ГГГГ-ММ-ДДTЧЧ:ММ:СС' (или 'ГГГГ-ММ-ДД' для «весь день»). FullCalendar работает в режиме UTC
// и считает эти строки как есть, поэтому календарь одинаков в любом часовом поясе телефона.
// В базе start_at / end_at — обычные timestamptz. Повтор — RRULE без DTSTART, исключения — EXDATE (exdates).
export const H4 = 4 * 3600e3;
export const DAY = 864e5;
export const WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
export const WD_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
export const CAL_ASSIGNEES = ["dmitry", "tatiana", "agent"];
export const CAL_KINDS = ["event", "task"];
export const CAL_REMIND = [0, 10, 30, 60, 1440];
export const CAL_COLORS = ["#01274B", "#B5923D", "#1F7A4D", "#B42318", "#6B3FA0", "#1F5C99", "#D9730D", "#5B6470"];
export const CAL_LAYERS = { own: "#01274B", showings: "#1F7A4D", freeing: "#D9730D", leads: "#B42318", google: "#1F5C99" };
export const LAYER_KEYS = Object.keys(CAL_LAYERS);

export const WALL_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const WALL_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

// локальная строка → миллисекунды «как будто UTC» (для арифметики) и обратно
export const wms = (w) => { const s = String(w || ""); return Date.parse(s.length <= 10 ? s + "T00:00:00Z" : (s.length === 16 ? s + ":00" : s.slice(0, 19)) + "Z"); };
export const mswall = (ms, allDay) => new Date(ms).toISOString().slice(0, allDay ? 10 : 19);
// локальная строка Батуми ↔ настоящий момент времени (ISO, UTC)
export const wallToIso = (w) => new Date(wms(w) - H4).toISOString();
export const isoToWall = (iso, allDay) => mswall(Date.parse(iso) + H4, allDay);
export const wallNow = () => mswall(Date.now() + H4, false);
export const compactDt = (w) => String(w).replace(/[-:]/g, "");                       // 2026-11-28T10:00:00 → 20261128T100000
export const expandDt = (c) => { const s = String(c).replace(/Z$/, ""); const d = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; return s.length >= 15 ? `${d}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}` : d; };

// ───────────── RRULE ─────────────
export function parseRule(rule) {
  const p = {};
  String(rule || "").replace(/^RRULE:/i, "").split(";").forEach((kv) => { const i = kv.indexOf("="); if (i > 0) p[kv.slice(0, i).toUpperCase()] = kv.slice(i + 1); });
  p.BYDAY = p.BYDAY ? p.BYDAY.toUpperCase().split(",").filter(Boolean) : [];
  return p;
}
export function buildRule(p) {
  const out = [`FREQ=${p.FREQ}`];
  if (p.INTERVAL && +p.INTERVAL > 1) out.push(`INTERVAL=${+p.INTERVAL}`);
  if (p.BYDAY && p.BYDAY.length) out.push(`BYDAY=${WD_ORDER.filter((d) => p.BYDAY.includes(d)).join(",")}`);
  if (p.BYMONTHDAY) out.push(`BYMONTHDAY=${+p.BYMONTHDAY}`);
  if (p.BYSETPOS) out.push(`BYSETPOS=${+p.BYSETPOS}`);
  if (p.COUNT) out.push(`COUNT=${+p.COUNT}`);
  else if (p.UNTIL) out.push(`UNTIL=${p.UNTIL}`);
  return out.join(";");
}
// Проверка и нормализация правила от клиента. null = нет повтора; false = правило неверное.
export function cleanRule(rule) {
  if (rule == null || rule === "") return null;
  const p = parseRule(rule);
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(p.FREQ)) return false;
  const int = (v, min, max) => /^-?\d{1,4}$/.test(String(v)) && +v >= min && +v <= max;
  if (p.INTERVAL != null && !int(p.INTERVAL, 1, 999)) return false;
  if (p.BYDAY.some((d) => !WD.includes(d))) return false;
  if (p.BYMONTHDAY != null && !int(p.BYMONTHDAY, 1, 31)) return false;
  if (p.BYSETPOS != null && !(int(p.BYSETPOS, -1, 5) && +p.BYSETPOS !== 0)) return false;
  if (p.COUNT != null && !int(p.COUNT, 1, 999)) return false;
  if (p.UNTIL != null) { p.UNTIL = String(p.UNTIL).replace(/Z$/, ""); if (!/^\d{8}(T\d{6})?$/.test(p.UNTIL)) return false; }
  return buildRule(p);
}
// Правило → объект для плагина @fullcalendar/rrule.
export function ruleToFc(rule, startWall) {
  const p = parseRule(rule);
  const o = { freq: String(p.FREQ || "DAILY").toLowerCase(), dtstart: startWall };
  if (+p.INTERVAL > 1) o.interval = +p.INTERVAL;
  if (p.BYDAY.length) o.byweekday = p.BYDAY.map((d) => d.toLowerCase());
  if (p.BYMONTHDAY) o.bymonthday = +p.BYMONTHDAY;
  if (p.BYSETPOS) o.bysetpos = +p.BYSETPOS;
  if (p.COUNT) o.count = +p.COUNT;
  else if (p.UNTIL) o.until = expandDt(p.UNTIL);
  return o;
}
// Обрезать серию: последний повтор — перед occ («это и следующие» уходят в новую серию или удаляются).
export function ruleUntilBefore(rule, occWall, allDay) {
  const p = parseRule(rule);
  delete p.COUNT;
  p.UNTIL = compactDt(mswall(wms(occWall) - (allDay ? DAY : 1000), allDay));
  return buildRule(p);
}
// Сдвиг дней недели в правиле при переносе серии на другой день.
export function ruleShiftDays(rule, days) {
  const p = parseRule(rule);
  const n = ((Math.round(days) % 7) + 7) % 7;
  if (!n) return rule;
  if (p.BYDAY.length) p.BYDAY = p.BYDAY.map((d) => WD[(WD.indexOf(d) + n) % 7]);
  if (p.BYMONTHDAY) delete p.BYMONTHDAY; // число месяца возьмётся из новой даты начала
  return buildRule(p);
}

// ───────────── Событие: проверка данных формы ─────────────
// Возвращает { row } (колонки базы) или { error: "<поле>" }.
export function cleanEvent(d) {
  d = d || {};
  const row = {};
  const title = String(d.title || "").trim().slice(0, 200);
  if (!title) return { error: "title" };
  row.title = title;
  row.kind = CAL_KINDS.includes(d.kind) ? d.kind : "event";
  row.done = row.kind === "task" && (d.done === true || d.done === "true");
  row.all_day = d.all_day === true || d.all_day === "true";
  const s = String(d.start || ""), e = String(d.end || "");
  if (row.all_day) {
    if (!WALL_DATE.test(s.slice(0, 10))) return { error: "start" };
    const s0 = wms(s.slice(0, 10));
    let e0 = WALL_DATE.test(e.slice(0, 10)) ? wms(e.slice(0, 10)) : s0 + DAY;
    if (!(e0 > s0)) e0 = s0 + DAY;
    if (e0 - s0 > 366 * DAY) return { error: "end" };
    row.start_at = wallToIso(mswall(s0, true)); row.end_at = wallToIso(mswall(e0, true));
  } else {
    if (!WALL_DT.test(s)) return { error: "start" };
    const s0 = wms(s);
    let e0 = WALL_DT.test(e) ? wms(e) : s0 + 3600e3;
    if (!(e0 > s0)) return { error: "end" };
    if (e0 - s0 > 366 * DAY) return { error: "end" };
    row.start_at = wallToIso(mswall(s0)); row.end_at = wallToIso(mswall(e0));
  }
  if (Number.isNaN(Date.parse(row.start_at)) || Number.isNaN(Date.parse(row.end_at))) return { error: "start" };
  row.assignee = CAL_ASSIGNEES.includes(d.assignee) ? d.assignee : null;
  row.color = /^#[0-9a-fA-F]{6}$/.test(String(d.color || "")) ? String(d.color) : null;
  row.location = String(d.location || "").trim().slice(0, 300) || null;
  for (const k of ["object_id", "lead_id", "client_id"]) {
    const v = String(d[k] || "").trim();
    if (v && !/^[0-9a-zA-Z_-]{1,64}$/.test(v)) return { error: k };
    row[k] = v || null;
  }
  row.note = String(d.note || "").trim().slice(0, 4000) || null;
  const rm = d.remind_min === "" || d.remind_min == null ? null : Number(d.remind_min);
  row.remind_min = rm != null && Number.isInteger(rm) && rm >= 0 && rm <= 40320 ? rm : null;
  const rule = cleanRule(d.rrule);
  if (rule === false) return { error: "rrule" };
  row.rrule = rule;
  return { row };
}

// Строка базы → вид для браузера (локальные строки времени).
export function rowOut(r) {
  const allDay = !!r.all_day;
  return {
    id: r.id, title: r.title || "", kind: r.kind || "event", done: !!r.done, done_dates: r.done_dates || [],
    all_day: allDay, start: isoToWall(r.start_at, allDay), end: isoToWall(r.end_at || r.start_at, allDay),
    assignee: r.assignee || "", color: r.color || "", location: r.location || "",
    object_id: r.object_id || "", lead_id: r.lead_id || "", client_id: r.client_id || "",
    note: r.note || "", remind_min: r.remind_min == null ? "" : r.remind_min,
    rrule: r.rrule || "", exdates: r.exdates || [], series_id: r.series_id || "",
  };
}
