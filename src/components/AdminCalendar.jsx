"use client";
// Календарь Baylux (T-20261128-05): день / неделя / месяц / список, свои события и задачи с повторами,
// слои только для просмотра (показы, освобождение квартир, заявки со сроком, Google bayluxhome), подписка iCal.
// Время — Батуми (UTC+4): FullCalendar работает в режиме UTC с «локальными строками» (см. lib/calendar.js).
// compact — блок «Сегодня и завтра» для /admin/day (тот же API и та же форма).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import interactionPlugin from "@fullcalendar/interaction";
import rrulePlugin from "@fullcalendar/rrule";
import ruLocale from "@fullcalendar/core/locales/ru";
import kaLocale from "@fullcalendar/core/locales/ka";
import enLocale from "@fullcalendar/core/locales/en-gb";
import { RRule } from "rrule";
import { useLang } from "@/components/LangContext";
import {
  DAY, WD, WD_ORDER, CAL_ASSIGNEES, CAL_COLORS, CAL_LAYERS, CAL_REMIND, LAYER_KEYS,
  wms, mswall, wallNow, compactDt, expandDt, parseRule, buildRule, ruleToFc, ruleShiftDays,
} from "@/lib/calendar";

const LOCALE = { ru: "ru-RU", en: "en-GB", ka: "ka-GE" };
const FC_LOCALE = { ru: ruLocale, en: enLocale, ka: kaLocale };
const VIEWS = [["timeGridDay", "cal_v_day"], ["timeGridWeek", "cal_v_week"], ["dayGridMonth", "cal_v_month"], ["listWeek", "cal_v_list"]];
const ICON = { showings: "🔑 ", freeing: "🏠 ", leads: "✉ ", google: "" };
const HREF = { showings: "/admin/crm/showings", freeing: "/admin/crm/objects", leads: "/admin/leads" };
const T24 = { hour: "2-digit", minute: "2-digit", hour12: false };

// ── повтор: правило ↔ поля формы ──
const REP0 = { preset: "none", interval: 2, unit: "WEEKLY", byday: [], monthMode: "date", endMode: "never", until: "", count: 10 };
function repFromRule(rule) {
  if (!rule) return { ...REP0 };
  const p = parseRule(rule), iv = +p.INTERVAL || 1, monthMode = p.BYSETPOS ? "nth" : "date";
  let preset = "custom";
  if (iv === 1) {
    if (p.FREQ === "DAILY") preset = "daily";
    else if (p.FREQ === "WEEKLY") preset = WD_ORDER.filter((d) => p.BYDAY.includes(d)).join(",") === "MO,TU,WE,TH,FR" ? "weekdays" : "weekly";
    else if (p.FREQ === "MONTHLY") preset = monthMode === "nth" ? "monthly_nth" : "monthly_date";
    else if (p.FREQ === "YEARLY") preset = "yearly";
  }
  return { preset, interval: iv > 1 ? iv : 2, unit: p.FREQ || "WEEKLY", byday: p.BYDAY, monthMode, endMode: p.COUNT ? "count" : p.UNTIL ? "until" : "never", until: p.UNTIL ? expandDt(p.UNTIL).slice(0, 10) : "", count: +p.COUNT || 10 };
}
function ruleFromRep(rep, startWall, allDay) {
  if (!rep || rep.preset === "none") return "";
  const d = new Date(wms(startWall)), wd = WD[d.getUTCDay()], dom = d.getUTCDate(), nth = Math.ceil(dom / 7);
  const days = rep.byday && rep.byday.length ? rep.byday : [wd];
  const month = (mode) => (mode === "nth" ? { BYDAY: [wd], BYSETPOS: nth > 4 ? -1 : nth } : { BYMONTHDAY: dom });
  let p;
  if (rep.preset === "daily") p = { FREQ: "DAILY" };
  else if (rep.preset === "weekdays") p = { FREQ: "WEEKLY", BYDAY: ["MO", "TU", "WE", "TH", "FR"] };
  else if (rep.preset === "weekly") p = { FREQ: "WEEKLY", BYDAY: days };
  else if (rep.preset === "monthly_date") p = { FREQ: "MONTHLY", ...month("date") };
  else if (rep.preset === "monthly_nth") p = { FREQ: "MONTHLY", ...month("nth") };
  else if (rep.preset === "yearly") p = { FREQ: "YEARLY" };
  else {
    p = { FREQ: rep.unit, INTERVAL: Math.max(1, Math.min(999, parseInt(rep.interval, 10) || 1)) };
    if (rep.unit === "WEEKLY") p.BYDAY = days;
    if (rep.unit === "MONTHLY") Object.assign(p, month(rep.monthMode));
  }
  if (rep.endMode === "count") p.COUNT = Math.max(1, Math.min(999, parseInt(rep.count, 10) || 1));
  else if (rep.endMode === "until" && /^\d{4}-\d{2}-\d{2}$/.test(rep.until)) p.UNTIL = compactDt(rep.until) + (allDay ? "" : "T235959");
  return buildRule(p);
}
// Сколько повторов осталось с occ включительно (для правила с COUNT при «это и следующие»).
function remainingRule(row, occ) {
  const p = parseRule(row.rrule);
  if (!p.COUNT) return row.rrule;
  try {
    const o = ruleToFc(row.rrule, row.start);
    const rule = new RRule({ freq: RRule[o.freq.toUpperCase()], dtstart: new Date(wms(row.start)), interval: o.interval || 1, count: o.count, byweekday: (o.byweekday || []).map((x) => RRule[x.toUpperCase()]), bymonthday: o.bymonthday, bysetpos: o.bysetpos, wkst: RRule.MO });
    const before = rule.all().filter((x) => x.getTime() < wms(occ)).length;
    p.COUNT = Math.max(1, +p.COUNT - before);
  } catch { /* оставляем как есть */ }
  return buildRule(p);
}

const rowData = (row) => ({ title: row.title, kind: row.kind, done: row.done, all_day: row.all_day, start: row.start, end: row.end, assignee: row.assignee, color: row.color, location: row.location, object_id: row.object_id, lead_id: row.lead_id, client_id: row.client_id, note: row.note, remind_min: row.remind_min, rrule: row.rrule });

export default function AdminCalendar({ compact = false }) {
  const { t, lang } = useLang();
  const loc = LOCALE[lang] || "ru-RU";
  const calRef = useRef(null);
  const rangeRef = useRef(null);
  const refsAsked = useRef(false);
  const [mounted, setMounted] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [view, setView] = useState("timeGridWeek");
  const [title, setTitle] = useState("");
  const [cur, setCur] = useState(wallNow().slice(0, 10));
  const [mini, setMini] = useState(wallNow().slice(0, 7));
  const [layers, setLayers] = useState(() => Object.fromEntries(LAYER_KEYS.map((k) => [k, true])));
  const [data, setData] = useState({ own: [], showings: [], freeing: [], leads: [], google: [], sources: {} });
  const [refs, setRefs] = useState({ objects: [], clients: [], leads: [] });
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [form, setForm] = useState(null);     // форма события
  const [info, setInfo] = useState(null);     // карточка события слоя «только просмотр»
  const [scope, setScope] = useState(null);   // выбор «только это / это и следующие / все»: { run(scope), cancel() }
  const [ical, setIcal] = useState(null);     // окно подписки
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const isNarrow = window.innerWidth < 760;
    setNarrow(isNarrow);
    if (isNarrow) setView("timeGridDay");
    try { const s = JSON.parse(localStorage.getItem("bxCalLayers") || "null"); if (s && typeof s === "object") setLayers((l) => ({ ...l, ...s })); } catch { /* по умолчанию все слои */ }
    setMounted(true);
  }, []);

  const api = () => calRef.current?.getApi();

  const load = useCallback(async () => {
    const r = rangeRef.current;
    if (!r) return;
    setLoading(true);
    try {
      const needRefs = !refsAsked.current;
      const res = await fetch(`/api/admin/calendar?start=${r.start}&end=${r.end}${needRefs ? "&refs=1" : ""}`, { cache: "no-store" });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || "err");
      if (rangeRef.current !== r) return; // уже перелистнули
      setData(j);
      if (j.refs) { refsAsked.current = true; setRefs(j.refs); }
      setErr("");
    } catch { setErr("cal_err"); }
    setLoading(false);
  }, []);

  const post = async (body) => {
    setBusy(true);
    let j = {};
    try {
      const r = await fetch("/api/admin/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      j = await r.json().catch(() => ({}));
    } catch { j = { ok: false, error: "net" }; }
    setBusy(false);
    if (!j.ok) setErr(j.error === "sql_needed" ? "cal_sql" : j.error === "bad_field" ? (j.field === "title" ? "cal_err_title" : "cal_err_time") : "cal_err");
    else setErr("");
    return j;
  };

  // ── события для FullCalendar ──
  const events = useMemo(() => {
    const out = [];
    if (layers.own) for (const r of data.own || []) {
      const color = r.color || CAL_LAYERS.own;
      const base = { id: "own:" + r.id, title: r.title, allDay: r.all_day, backgroundColor: color, borderColor: color, editable: true, extendedProps: { layer: "own", row: r } };
      if (r.rrule) out.push({ ...base, rrule: ruleToFc(r.rrule, r.start), exdate: r.exdates || [], duration: { milliseconds: Math.max(wms(r.end) - wms(r.start), r.all_day ? DAY : 60e3) } });
      else out.push({ ...base, start: r.start, end: r.end });
    }
    const ro = (layer, list, map) => { if (layers[layer]) for (const x of list || []) out.push({ editable: false, backgroundColor: CAL_LAYERS[layer], borderColor: CAL_LAYERS[layer], ...map(x), id: layer + ":" + x.id, title: ICON[layer] + x.title, extendedProps: { layer, item: x } }); };
    ro("showings", data.showings, (x) => ({ start: x.start, end: x.end }));
    ro("freeing", data.freeing, (x) => ({ start: x.date, allDay: true }));
    ro("leads", data.leads, (x) => ({ start: x.date, allDay: true }));
    ro("google", data.google, (x) => ({ start: x.start, end: x.end || undefined, allDay: x.allDay }));
    return out;
  }, [data, layers]);

  const occOf = (ev) => mswall(ev.start.getTime(), ev.allDay);
  const isDone = (row, occ) => row.kind === "task" && (row.rrule ? (row.done_dates || []).includes(occ) : row.done);

  // ── форма ──
  const openNew = (startWall, endWall, allDay) => {
    const s = startWall || (() => { const n = wms(wallNow()); return mswall(Math.ceil(n / 1800e3) * 1800e3); })();
    const e = endWall || mswall(wms(s) + (allDay ? DAY : 3600e3), allDay);
    setErr("");
    setForm({ id: "", title: "", kind: "event", done: false, all_day: !!allDay, sd: s.slice(0, 10), st: allDay ? "10:00" : s.slice(11, 16), ed: allDay ? mswall(wms(e) - DAY, true) : e.slice(0, 10), et: allDay ? "11:00" : e.slice(11, 16), assignee: "", color: "", location: "", object_id: "", lead_id: "", client_id: "", note: "", remind_min: "", rep: { ...REP0 }, row: null, occ: "" });
  };
  const openEdit = (row, occ) => {
    // у повтора в форме — дата именно этого повтора
    const s = row.rrule ? occ : row.start, dur = wms(row.end) - wms(row.start), e = mswall(wms(s) + dur, row.all_day);
    setErr("");
    setForm({ id: row.id, title: row.title, kind: row.kind, done: isDone(row, occ), all_day: row.all_day, sd: s.slice(0, 10), st: row.all_day ? "10:00" : s.slice(11, 16), ed: row.all_day ? mswall(wms(e) - DAY, true) : e.slice(0, 10), et: row.all_day ? "11:00" : e.slice(11, 16), assignee: row.assignee, color: row.color, location: row.location, object_id: row.object_id, lead_id: row.lead_id, client_id: row.client_id, note: row.note, remind_min: row.remind_min, rep: repFromRule(row.rrule), row, occ });
  };
  const formData = (f) => {
    const start = f.all_day ? f.sd : `${f.sd}T${f.st || "00:00"}:00`;
    const end = f.all_day ? mswall(wms(f.ed && f.ed >= f.sd ? f.ed : f.sd) + DAY, true) : `${f.ed || f.sd}T${f.et || f.st || "00:00"}:00`;
    return { title: f.title, kind: f.kind, done: f.kind === "task" && f.done, all_day: f.all_day, start, end, assignee: f.assignee, color: f.color, location: f.location, object_id: f.object_id, lead_id: f.lead_id, client_id: f.client_id, note: f.note, remind_min: f.remind_min, rrule: ruleFromRep(f.rep, start, f.all_day) };
  };
  const finish = async (j) => { if (j.ok) { setForm(null); setScope(null); await load(); } return j.ok; };

  const save = async () => {
    const f = form, d = formData(f);
    if (!f.title.trim()) { setErr("cal_err_title"); return; }
    if (!f.all_day && !(wms(d.end) > wms(d.start))) { setErr("cal_err_time"); return; }
    if (!f.id) return finish(await post({ action: "create", data: d }));
    const row = f.row;
    if (!row.rrule) return finish(await post({ action: "update", id: f.id, data: d }));
    // правило в форме не трогали — оставляем как в базе (чтобы UNTIL/COUNT не «менялись» сами)
    const ruleSame = ruleFromRep(repFromRule(row.rrule), f.occ, row.all_day) === d.rrule;
    if (ruleSame) d.rrule = row.rrule;
    // повторяющееся: отметка «выполнено» относится к одному повтору
    const doneChanged = row.kind === "task" && d.kind === "task" && f.done !== isDone(row, f.occ);
    const same = JSON.stringify({ ...d, done: false }) === JSON.stringify({ ...rowData(row), done: false, start: f.occ, end: mswall(wms(f.occ) + wms(row.end) - wms(row.start), row.all_day) });
    if (same) {
      if (doneChanged) return finish(await post({ action: "done", id: f.id, occ: f.occ, done: f.done }));
      setForm(null); return;
    }
    setScope({
      run: async (sc) => {
        if (doneChanged && sc !== "one") await post({ action: "done", id: f.id, occ: f.occ, done: f.done });
        if (sc === "one") return finish(await post({ action: "detach", id: f.id, occ: f.occ, data: d }));
        const first = f.occ <= row.start;
        if (sc === "following" && !first) return finish(await post({ action: "split", id: f.id, occ: f.occ, data: { ...d, done: false, rrule: d.rrule === row.rrule ? remainingRule(row, f.occ) : d.rrule } }));
        // вся серия: начало серии сдвигаем на ту же разницу, что и у этого повтора
        const delta = wms(d.start) - wms(f.occ), dur = wms(d.end) - wms(d.start);
        const ms = wms(row.start) + delta;
        return finish(await post({ action: "update", id: f.id, data: { ...d, done: false, start: mswall(ms, d.all_day), end: mswall(ms + dur, d.all_day), rrule: ruleSame ? ruleShiftDays(row.rrule, Math.round((wms(d.start.slice(0, 10)) - wms(f.occ.slice(0, 10))) / DAY)) : ruleFromRep(f.rep, mswall(ms, d.all_day), d.all_day) } }));
      },
      cancel: () => setScope(null),
    });
  };
  const del = async () => {
    const f = form;
    if (!f.id) return;
    if (!f.row.rrule) { if (window.confirm(t("cal_del_q"))) await finish(await post({ action: "delete", id: f.id })); return; }
    setScope({ del: true, run: async (sc) => finish(await post({ action: "delete", id: f.id, scope: sc, occ: f.occ })), cancel: () => setScope(null) });
  };

  // ── перетаскивание и растягивание ──
  const moved = async (inf) => {
    const ev = inf.event, old = inf.oldEvent, row = ev.extendedProps.row;
    if (!row) { inf.revert(); return; }
    const allDay = ev.allDay;
    const s = ev.start.getTime(), e = ev.end ? ev.end.getTime() : s + (allDay ? DAY : 3600e3);
    const d = { ...rowData(row), all_day: allDay, start: mswall(s, allDay), end: mswall(e, allDay) };
    if (!row.rrule) { const j = await post({ action: "update", id: row.id, data: d }); if (!j.ok) inf.revert(); else load(); return; }
    const occ = mswall(old.start.getTime(), old.allDay);
    setScope({
      run: async (sc) => {
        let j;
        const shift = Math.round((wms(mswall(s, true)) - wms(mswall(old.start.getTime(), true))) / DAY);
        if (sc === "one") j = await post({ action: "detach", id: row.id, occ, data: { ...d, done: isDone(row, occ) } });
        else if (sc === "following" && occ > row.start) j = await post({ action: "split", id: row.id, occ, data: { ...d, done: false, rrule: ruleShiftDays(remainingRule(row, occ), shift) } });
        else { const ms = wms(row.start) + (s - old.start.getTime()); j = await post({ action: "update", id: row.id, data: { ...d, done: false, start: mswall(ms, allDay), end: mswall(ms + (e - s), allDay), rrule: ruleShiftDays(row.rrule, shift) } }); }
        setScope(null);
        if (!j.ok) inf.revert(); else load();
      },
      cancel: () => { inf.revert(); setScope(null); },
    });
  };

  const onClick = (inf) => {
    inf.jsEvent.preventDefault();
    const p = inf.event.extendedProps;
    if (p.layer === "own") { openEdit(p.row, occOf(inf.event)); return; }
    const ev = inf.event;
    const when = ev.allDay ? ev.start.toLocaleDateString(loc, { timeZone: "UTC", weekday: "short", day: "numeric", month: "long" })
      : ev.start.toLocaleString(loc, { timeZone: "UTC", weekday: "short", day: "numeric", month: "long", ...T24 }) + (ev.end ? " – " + ev.end.toLocaleTimeString(loc, { timeZone: "UTC", ...T24 }) : "");
    setInfo({ layer: p.layer, title: p.item.title, when, location: p.item.location, note: p.item.listing ? t("cal_free_owner_n") : p.item.note, who: p.item.who, href: p.item.listing ? "/admin" : HREF[p.layer] });
  };

  const toggleLayer = (k) => setLayers((l) => { const n = { ...l, [k]: !l[k] }; try { localStorage.setItem("bxCalLayers", JSON.stringify(n)); } catch { /* не важно */ } return n; });
  const changeView = (v) => { setView(v); api()?.changeView(v); };
  const goto = (day) => { api()?.gotoDate(day); };

  const openIcal = async (reset) => {
    if (reset && !window.confirm(t("cal_ical_reset_q"))) return;
    setIcal((x) => ({ ...(x || {}), loading: true, copied: false }));
    const j = await post({ action: reset ? "ical_reset" : "ical" });
    setIcal(j.ok ? { url: `${j.url}?lang=${lang}`, webcal: `${j.webcal}?lang=${lang}` } : { error: j.error === "sql_needed" ? "cal_sql" : "cal_err" });
  };

  // ── мини-месяц ──
  const today = wallNow().slice(0, 10);
  const miniCells = useMemo(() => {
    const first = wms(mini + "-01"), dow = (new Date(first).getUTCDay() + 6) % 7;
    return Array.from({ length: 42 }, (_, i) => { const ms = first + (i - dow) * DAY, day = mswall(ms, true); return { day, n: +day.slice(8), out: day.slice(0, 7) !== mini }; });
  }, [mini]);
  const miniShift = (n) => { const d = new Date(wms(mini + "-01")); d.setUTCMonth(d.getUTCMonth() + n); setMini(mswall(d.getTime(), true).slice(0, 7)); };
  const wdShort = (code) => new Date(Date.UTC(2024, 0, 1 + WD_ORDER.indexOf(code))).toLocaleDateString(loc, { timeZone: "UTC", weekday: "short" });
  const monthTitle = new Date(wms(mini + "-01")).toLocaleDateString(loc, { timeZone: "UTC", month: "long", year: "numeric" });

  const src = data.sources || {};
  const srcText = (k) => {
    const s = src[k];
    if (k === "google" && s === "off") return t("cal_src_off");
    if (s === "ok") return t(k === "own" ? "cal_src_ok" : k === "google" ? "cal_src_google" : "cal_src_live");
    if (s === "sql") return t("cal_src_sql");
    if (s === "forbidden") return t("cal_src_noaccess");
    if (s === "error") return t("cal_src_err");
    return "…";
  };
  const whoLabel = (w) => (w === "agent" ? t("cal_who_agent") : w ? t("al_who_" + w) : "");

  const fc = mounted && (
    <FullCalendar
      ref={calRef}
      plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, rrulePlugin]}
      timeZone="UTC"
      now={() => wallNow()}
      nowIndicator
      locale={FC_LOCALE[lang] || ruLocale}
      firstDay={1}
      initialView={compact ? "listTwo" : view}
      views={{ listTwo: { type: "list", duration: { days: 2 } } }}
      headerToolbar={false}
      height={compact ? "auto" : narrow ? "78vh" : "calc(100vh - 150px)"}
      eventDisplay="block"
      scrollTime="08:00:00"
      slotDuration="00:30:00"
      slotLabelFormat={T24}
      eventTimeFormat={T24}
      allDayText={t("cal_allday")}
      noEventsContent={t("cal_empty")}
      dayMaxEvents
      navLinks={!compact}
      navLinkDayClick={(date) => { changeView("timeGridDay"); api()?.gotoDate(date); }}
      selectable={!compact}
      selectMirror
      editable={!compact}
      eventDurationEditable
      longPressDelay={400}
      events={events}
      eventClassNames={(a) => { const p = a.event.extendedProps; return [p.layer === "own" ? "bxc-own" : "bxc-ro", p.row && isDone(p.row, occOf(a.event)) ? "bxc-done" : "", p.row && p.row.kind === "task" ? "bxc-task" : ""]; }}
      eventContent={(a) => {
        const p = a.event.extendedProps, task = p.row && p.row.kind === "task";
        return <div className="bxc-ev">{a.timeText && !a.view.type.startsWith("list") ? <span className="bxc-ev-t">{a.timeText} </span> : null}<span className="bxc-ev-n">{task ? (isDone(p.row, occOf(a.event)) ? "☑ " : "☐ ") : ""}{a.event.title}{p.row && p.row.rrule ? " ↻" : ""}</span></div>;
      }}
      datesSet={(a) => {
        const r = { start: mswall(a.start.getTime(), true), end: mswall(a.end.getTime(), true) };
        setTitle(a.view.title);
        const c = mswall(a.view.calendar.getDate().getTime(), true);
        setCur(c); setMini(c.slice(0, 7));
        if (!rangeRef.current || rangeRef.current.start !== r.start || rangeRef.current.end !== r.end) { rangeRef.current = r; load(); }
      }}
      dateClick={(a) => { if (!compact && window.matchMedia && window.matchMedia("(pointer: coarse)").matches) openNew(mswall(a.date.getTime(), a.allDay), null, a.allDay); }}
      select={(a) => { openNew(mswall(a.start.getTime(), a.allDay), mswall(a.end.getTime(), a.allDay), a.allDay); api()?.unselect(); }}
      eventClick={onClick}
      eventDrop={moved}
      eventResize={moved}
    />
  );

  const css = <style>{CSS}</style>;
  const inp = "bxc-inp";
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setRep = (patch) => setForm((f) => ({ ...f, rep: { ...f.rep, ...patch } }));
  const fStart = form ? (form.all_day ? form.sd : `${form.sd}T${form.st || "00:00"}:00`) : "";
  const fDate = form && /^\d{4}-\d{2}-\d{2}/.test(fStart) ? new Date(wms(fStart)) : null;
  const fWd = fDate ? fDate.toLocaleDateString(loc, { timeZone: "UTC", weekday: "long" }) : "";
  const fNth = fDate ? Math.ceil(fDate.getUTCDate() / 7) : 1;
  const nthLabel = fDate ? t("cal_r_month_nth").replace("{n}", fNth > 4 ? t("cal_r_last") : String(fNth)).replace("{wd}", fWd) : "";
  const dateLabel = fDate ? t("cal_r_month_date").replace("{n}", fDate.getUTCDate()) : "";

  const modals = (
    <>
      {form && (
        <div className="bxc-ov" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setForm(null); }}>
          <div className="bxc-md" role="dialog" aria-modal="true">
            <div className="bxc-md-h"><b>{t(form.id ? "cal_edit" : "cal_new")}</b><button type="button" className="bxc-x" onClick={() => setForm(null)} aria-label={t("cal_close")}>×</button></div>
            <input className={inp + " bxc-ttl"} autoFocus={!form.id} value={form.title} maxLength={200} placeholder={t("cal_f_title")} onChange={(e) => set({ title: e.target.value })} />
            <div className="bxc-row">
              <div className="bxc-seg">
                {["event", "task"].map((k) => <button key={k} type="button" className={form.kind === k ? "on" : ""} onClick={() => set({ kind: k })}>{t("cal_k_" + k)}</button>)}
              </div>
              {form.kind === "task" && <label className="bxc-chk"><input type="checkbox" checked={form.done} onChange={(e) => set({ done: e.target.checked })} /> {t("cal_f_done")}</label>}
              <label className="bxc-chk"><input type="checkbox" checked={form.all_day} onChange={(e) => set({ all_day: e.target.checked })} /> {t("cal_f_allday")}</label>
            </div>
            <div className="bxc-grid">
              <label>{t("cal_f_start")}<span className="bxc-dt"><input className={inp} type="date" value={form.sd} onChange={(e) => set({ sd: e.target.value, ed: form.ed < e.target.value || form.ed === form.sd ? e.target.value : form.ed })} />{!form.all_day && <input className={inp} type="time" value={form.st} onChange={(e) => { const st = e.target.value; const dur = wms(`2000-01-01T${form.et}`) - wms(`2000-01-01T${form.st}`); const patch = { st }; if (form.sd === form.ed && dur > 0 && st) { const ne = wms(`2000-01-01T${st}`) + dur; if (ne < wms("2000-01-02T00:00")) patch.et = mswall(ne).slice(11, 16); } set(patch); }} />}</span></label>
              <label>{t("cal_f_end")}<span className="bxc-dt"><input className={inp} type="date" value={form.ed} min={form.sd} onChange={(e) => set({ ed: e.target.value })} />{!form.all_day && <input className={inp} type="time" value={form.et} onChange={(e) => set({ et: e.target.value })} />}</span></label>
            </div>

            <label className="bxc-l">{t("cal_f_repeat")}
              <select className={inp} value={form.rep.preset} onChange={(e) => setRep({ preset: e.target.value })}>
                <option value="none">{t("cal_r_none")}</option>
                <option value="daily">{t("cal_r_daily")}</option>
                <option value="weekdays">{t("cal_r_weekdays")}</option>
                <option value="weekly">{t("cal_r_weekly")}</option>
                <option value="monthly_date">{t("cal_r_monthly")}: {dateLabel}</option>
                <option value="monthly_nth">{t("cal_r_monthly")}: {nthLabel}</option>
                <option value="yearly">{t("cal_r_yearly")}</option>
                <option value="custom">{t("cal_r_custom")}</option>
              </select>
            </label>
            {form.rep.preset !== "none" && (
              <div className="bxc-rep">
                {form.rep.preset === "custom" && (
                  <div className="bxc-row">
                    <span>{t("cal_r_every")}</span>
                    <input className={inp} style={{ width: 70 }} type="number" min={1} max={999} value={form.rep.interval} onChange={(e) => setRep({ interval: e.target.value })} />
                    <select className={inp} style={{ width: "auto" }} value={form.rep.unit} onChange={(e) => setRep({ unit: e.target.value })}>
                      <option value="DAILY">{t("cal_u_day")}</option><option value="WEEKLY">{t("cal_u_week")}</option><option value="MONTHLY">{t("cal_u_month")}</option><option value="YEARLY">{t("cal_u_year")}</option>
                    </select>
                  </div>
                )}
                {(form.rep.preset === "weekly" || (form.rep.preset === "custom" && form.rep.unit === "WEEKLY")) && (
                  <div className="bxc-days">
                    {WD_ORDER.map((d) => { const on = (form.rep.byday.length ? form.rep.byday : fDate ? [WD[fDate.getUTCDay()]] : []).includes(d); return <button key={d} type="button" className={on ? "on" : ""} onClick={() => { const curDays = form.rep.byday.length ? form.rep.byday : fDate ? [WD[fDate.getUTCDay()]] : []; const next = on ? curDays.filter((x) => x !== d) : [...curDays, d]; setRep({ byday: next }); }}>{wdShort(d)}</button>; })}
                  </div>
                )}
                {form.rep.preset === "custom" && form.rep.unit === "MONTHLY" && (
                  <select className={inp} value={form.rep.monthMode} onChange={(e) => setRep({ monthMode: e.target.value })}>
                    <option value="date">{dateLabel}</option><option value="nth">{nthLabel}</option>
                  </select>
                )}
                <div className="bxc-row">
                  <span>{t("cal_r_end")}</span>
                  <select className={inp} style={{ width: "auto" }} value={form.rep.endMode} onChange={(e) => setRep({ endMode: e.target.value })}>
                    <option value="never">{t("cal_e_never")}</option><option value="until">{t("cal_e_until")}</option><option value="count">{t("cal_e_count")}</option>
                  </select>
                  {form.rep.endMode === "until" && <input className={inp} style={{ width: "auto" }} type="date" min={form.sd} value={form.rep.until} onChange={(e) => setRep({ until: e.target.value })} />}
                  {form.rep.endMode === "count" && <><input className={inp} style={{ width: 80 }} type="number" min={1} max={999} value={form.rep.count} onChange={(e) => setRep({ count: e.target.value })} /><span>{t("cal_e_times")}</span></>}
                </div>
              </div>
            )}

            <div className="bxc-grid">
              <label>{t("al_f_who")}
                <select className={inp} value={form.assignee} onChange={(e) => set({ assignee: e.target.value })}>
                  <option value="">{t("al_who_none")}</option>
                  {CAL_ASSIGNEES.map((a) => <option key={a} value={a}>{whoLabel(a)}</option>)}
                </select>
              </label>
              <label>{t("cal_f_remind")}
                <select className={inp} value={String(form.remind_min)} onChange={(e) => set({ remind_min: e.target.value === "" ? "" : +e.target.value })}>
                  <option value="">{t("cal_rm_none")}</option>
                  {CAL_REMIND.map((m) => <option key={m} value={m}>{t("cal_rm_" + m)}</option>)}
                </select>
              </label>
            </div>
            {form.remind_min !== "" && <p className="bxc-hint">{t("cal_rm_hint")}</p>}
            <div className="bxc-l">{t("cal_f_color")}
              <div className="bxc-colors">
                <button type="button" className={!form.color ? "on" : ""} style={{ background: CAL_LAYERS.own }} onClick={() => set({ color: "" })} aria-label="default" />
                {CAL_COLORS.filter((c) => c !== CAL_LAYERS.own).map((c) => <button key={c} type="button" className={form.color === c ? "on" : ""} style={{ background: c }} onClick={() => set({ color: c })} aria-label={c} />)}
              </div>
            </div>
            <label className="bxc-l">{t("cal_f_place")}<input className={inp} value={form.location} maxLength={300} onChange={(e) => set({ location: e.target.value })} /></label>
            {(refs.objects.length > 0 || form.object_id) && <label className="bxc-l">{t("cal_f_object")}<select className={inp} value={form.object_id} onChange={(e) => set({ object_id: e.target.value })}><option value="">{t("cal_none")}</option>{refs.objects.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
            {(refs.leads.length > 0 || form.lead_id) && <label className="bxc-l">{t("cal_f_lead")}<select className={inp} value={form.lead_id} onChange={(e) => set({ lead_id: e.target.value })}><option value="">{t("cal_none")}</option>{form.lead_id && !refs.leads.some((o) => o.id === form.lead_id) && <option value={form.lead_id}>{form.lead_id.slice(0, 8)}…</option>}{refs.leads.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
            {(refs.clients.length > 0 || form.client_id) && <label className="bxc-l">{t("cal_f_client")}<select className={inp} value={form.client_id} onChange={(e) => set({ client_id: e.target.value })}><option value="">{t("cal_none")}</option>{refs.clients.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
            <label className="bxc-l">{t("cal_f_note")}<textarea className={inp} rows={3} maxLength={4000} value={form.note} onChange={(e) => set({ note: e.target.value })} /></label>
            {err && <p className="bxc-err">{t(err)}</p>}
            <div className="bxc-btns">
              <button type="button" className="btn btn-navy" disabled={busy} onClick={save}>{t("cal_save")}</button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setForm(null)}>{t("cal_cancel")}</button>
              {form.id && <button type="button" className="btn btn-ghost bxc-del" disabled={busy} onClick={del}>{t("cal_delete")}</button>}
            </div>
          </div>
        </div>
      )}
      {scope && (
        <div className="bxc-ov bxc-ov2">
          <div className="bxc-md bxc-sm" role="dialog" aria-modal="true">
            <div className="bxc-md-h"><b>{t(scope.del ? "cal_scope_del_h" : "cal_scope_h")}</b></div>
            <div className="bxc-scope">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => scope.run("one")}>{t("cal_scope_one")}</button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => scope.run("following")}>{t("cal_scope_following")}</button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => scope.run("all")}>{t("cal_scope_all")}</button>
              <button type="button" className="btn btn-navy" disabled={busy} onClick={scope.cancel}>{t("cal_cancel")}</button>
            </div>
          </div>
        </div>
      )}
      {info && (
        <div className="bxc-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) setInfo(null); }}>
          <div className="bxc-md bxc-sm" role="dialog" aria-modal="true">
            <div className="bxc-md-h"><b><i className="bxc-dot" style={{ background: CAL_LAYERS[info.layer] }} /> {t("cal_l_" + info.layer)}</b><button type="button" className="bxc-x" onClick={() => setInfo(null)} aria-label={t("cal_close")}>×</button></div>
            <p className="bxc-info-t">{info.title}</p>
            <p className="bxc-hint">{info.when}</p>
            {info.location && info.layer === "google" && <p className="bxc-hint">📍 {info.location}</p>}
            {info.who && <p className="bxc-hint">{t("al_f_who")}: {whoLabel(info.who)}</p>}
            {info.note && <p className="bxc-hint" style={{ whiteSpace: "pre-wrap" }}>{info.note}</p>}
            <p className="bxc-hint">{t("cal_l_" + info.layer + "_d")}</p>
            <div className="bxc-btns">
              {info.href && <Link className="btn btn-navy" href={info.href}>{t("cal_open_item")}</Link>}
              <button type="button" className="btn btn-ghost" onClick={() => setInfo(null)}>{t("cal_close")}</button>
            </div>
          </div>
        </div>
      )}
      {ical && (
        <div className="bxc-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) setIcal(null); }}>
          <div className="bxc-md" role="dialog" aria-modal="true">
            <div className="bxc-md-h"><b>{t("cal_ical_h")}</b><button type="button" className="bxc-x" onClick={() => setIcal(null)} aria-label={t("cal_close")}>×</button></div>
            {ical.loading && <p className="bxc-hint">…</p>}
            {ical.error && <p className="bxc-err">{t(ical.error)}</p>}
            {ical.url && (
              <>
                <p className="bxc-hint">{t("cal_ical_p")}</p>
                <input className={inp} readOnly value={ical.url} onFocus={(e) => e.target.select()} />
                <div className="bxc-btns">
                  <button type="button" className="btn btn-navy" onClick={async () => { try { await navigator.clipboard.writeText(ical.url); setIcal((x) => ({ ...x, copied: true })); } catch { /* скопируют вручную */ } }}>{ical.copied ? "✓ " + t("cal_ical_copied") : t("cal_ical_copy")}</button>
                  <a className="btn btn-ghost" href={ical.webcal}>{t("cal_ical_open")}</a>
                </div>
                <p className="bxc-hint"><b>iPhone:</b> {t("cal_ical_iphone")}</p>
                <p className="bxc-hint"><b>Google / Android:</b> {t("cal_ical_google")}</p>
                <p className="bxc-hint">⚠️ {t("cal_ical_secret")}</p>
                <button type="button" className="bxc-link" disabled={busy} onClick={() => openIcal(true)}>{t("cal_ical_reset")}</button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );

  if (compact) {
    return (
      <div className="bxc bxc-compact">
        {css}
        <div className="bxc-chead">
          <button type="button" className="btn btn-ghost bxc-sbtn" onClick={() => openNew()}>+ {t("cal_add")}</button>
          <Link className="bxc-more" href="/admin/calendar">{t("cal_open_full")} →</Link>
        </div>
        {src.own === "sql" && <p className="bxc-warn">⚠️ {t("cal_sql")}</p>}
        {err && !form && <p className="bxc-err">{t(err)}</p>}
        {fc}
        {modals}
      </div>
    );
  }

  return (
    <div className="bxc">
      {css}
      {src.own === "sql" && <p className="bxc-warn">⚠️ {t("cal_sql")}</p>}
      {err && !form && <p className="bxc-err">{t(err)}</p>}
      <div className="bxc-lay">
        <aside className="bxc-side">
          <div className="bxc-mini">
            <div className="bxc-mini-h">
              <button type="button" onClick={() => miniShift(-1)} aria-label="‹">‹</button>
              <b>{monthTitle}</b>
              <button type="button" onClick={() => miniShift(1)} aria-label="›">›</button>
            </div>
            <div className="bxc-mini-g">
              {WD_ORDER.map((d) => <span key={d} className="bxc-mini-wd">{wdShort(d)}</span>)}
              {miniCells.map((c) => <button key={c.day} type="button" className={(c.out ? "out " : "") + (c.day === today ? "today " : "") + (c.day === cur ? "cur" : "")} onClick={() => goto(c.day)}>{c.n}</button>)}
            </div>
          </div>
          <div className="bxc-layers">
            <b className="bxc-sh">{t("cal_layers")}</b>
            {LAYER_KEYS.map((k) => (
              <label key={k} className="bxc-layer">
                <input type="checkbox" checked={!!layers[k]} onChange={() => toggleLayer(k)} style={{ accentColor: CAL_LAYERS[k] }} />
                <i className="bxc-dot" style={{ background: CAL_LAYERS[k] }} />
                <span><span className="bxc-layer-n">{t("cal_l_" + k)}</span><small>{t("cal_l_" + k + "_d")}</small></span>
              </label>
            ))}
          </div>
          <button type="button" className="btn btn-ghost bxc-ical" onClick={() => openIcal(false)}>{t("cal_ical_btn")}</button>
        </aside>
        <div className="bxc-main">
          <div className="bxc-bar">
            <button type="button" className="btn btn-navy bxc-sbtn" onClick={() => openNew()}>+ {t("cal_add")}</button>
            <button type="button" className="btn btn-ghost bxc-sbtn" onClick={() => api()?.today()}>{t("cal_today")}</button>
            <span className="bxc-nav"><button type="button" onClick={() => api()?.prev()} aria-label="‹">‹</button><button type="button" onClick={() => api()?.next()} aria-label="›">›</button></span>
            <b className="bxc-title">{title}{loading ? " …" : ""}</b>
            <div className="bxc-seg bxc-views">
              {VIEWS.map(([v, k]) => <button key={v} type="button" className={view === v ? "on" : ""} onClick={() => changeView(v)}>{t(k)}</button>)}
            </div>
          </div>
          <div className="bxc-cal">{fc}</div>
          <div className="bxc-src">
            <b className="bxc-sh">{t("cal_src_h")}</b>
            <p>{LAYER_KEYS.map((k) => <span key={k}><b>{t("cal_l_" + k)}:</b> {srcText(k)}</span>)}<span>{t("cal_tz")}</span></p>
          </div>
        </div>
      </div>
      {modals}
    </div>
  );
}

const CSS = `
.bxc{--fc-border-color:var(--line);--fc-today-bg-color:rgba(201,169,97,.10);--fc-now-indicator-color:#d92d20;--fc-event-text-color:#fff;--fc-page-bg-color:#fff;--fc-list-event-hover-bg-color:#faf7f0;font-size:14px}
.bxc-lay{display:grid;grid-template-columns:270px minmax(0,1fr);gap:22px;align-items:start}
.bxc-side{display:grid;gap:18px}
.bxc-mini-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.bxc-mini-h b{color:var(--navy);font-size:15px;display:inline-block}
.bxc-mini-h b::first-letter,.bxc-title::first-letter{text-transform:uppercase}
.bxc-mini-h button,.bxc-nav button{width:34px;height:34px;border-radius:9px;border:1px solid var(--line);background:#fff;color:var(--navy);font-size:20px;line-height:1;cursor:pointer}
.bxc-mini-h button:hover,.bxc-nav button:hover{border-color:var(--gold)}
.bxc-mini-g{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center}
.bxc-mini-wd{font-size:11px;color:var(--ink-soft);padding:4px 0;text-transform:lowercase}
.bxc-mini-g button{aspect-ratio:1;border:0;background:none;border-radius:50%;font:inherit;font-size:13px;color:var(--ink);cursor:pointer;padding:0}
.bxc-mini-g button:hover{background:var(--cream)}
.bxc-mini-g button.out{color:#a9b0b8}
.bxc-mini-g button.cur{box-shadow:inset 0 0 0 1.5px var(--gold)}
.bxc-mini-g button.today{background:var(--navy);color:#fff;font-weight:700}
.bxc-sh{display:block;color:var(--navy);font-size:15px;margin-bottom:8px}
.bxc-layer{display:flex;gap:8px;align-items:flex-start;padding:5px 0;cursor:pointer}
.bxc-layer input{width:18px;height:18px;margin:1px 0 0;flex:none}
.bxc-layer small{display:block;color:var(--ink-soft);font-size:12px}
.bxc-layer-n{color:var(--ink);font-weight:500}
.bxc-dot{display:inline-block;width:12px;height:12px;border-radius:4px;flex:none;margin-top:4px;vertical-align:middle}
.bxc-ical{width:100%;justify-content:center;font-weight:700;border-color:var(--navy)}
.bxc-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.bxc-sbtn{padding:8px 14px;font-size:14px}
.bxc-nav{display:inline-flex;gap:4px}
.bxc-title{color:var(--navy);font-size:17px;margin-right:auto;display:inline-block}
.bxc-seg{display:inline-flex;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#fff}
.bxc-seg button{border:0;background:none;padding:8px 13px;font:inherit;font-size:14px;font-weight:600;color:var(--navy);cursor:pointer}
.bxc-seg button+button{border-left:1px solid var(--line)}
.bxc-seg button.on{background:var(--navy);color:#fff}
.bxc-cal{background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.bxc-cal .fc{font-family:inherit}
.bxc .fc .fc-scrollgrid{border:0}
.bxc .fc .fc-col-header-cell-cushion{padding:8px 4px;color:var(--navy);font-weight:700;text-decoration:none;text-transform:lowercase}
.bxc .fc .fc-daygrid-day-number{color:var(--navy);text-decoration:none;font-weight:600;padding:4px 7px}
.bxc .fc .fc-day-today .fc-daygrid-day-number{background:var(--navy);color:#fff;border-radius:999px}
.bxc .fc .fc-timegrid-slot-label,.bxc .fc .fc-timegrid-axis-cushion{font-size:12px;color:var(--ink-soft)}
.bxc .fc .fc-timegrid-slot{height:26px}
.bxc .fc .fc-event{border-radius:6px;cursor:pointer;font-size:12.5px}
.bxc .fc .bxc-ro{opacity:.92}
.bxc .fc .bxc-done .bxc-ev-n{text-decoration:line-through;opacity:.75}
.bxc .fc .bxc-done{opacity:.6}
.bxc-ev{padding:1px 3px;overflow:hidden;line-height:1.25}
.bxc .fc-daygrid-event .bxc-ev{white-space:nowrap;text-overflow:ellipsis}
.bxc-ev-t{font-weight:700}
.bxc .fc-timegrid-event-short .bxc-ev{white-space:nowrap;text-overflow:ellipsis}
.bxc .fc-list-event .bxc-ev{color:var(--ink);font-size:14px}
.bxc .fc .fc-list-day-cushion{background:var(--cream)}
.bxc .fc .fc-list-day-text,.bxc .fc .fc-list-day-side-text{color:var(--navy);text-decoration:none}
.bxc .fc .fc-list-empty{background:#fff;padding:18px 0}
.bxc .fc .fc-list{border:0}
.bxc-src{border-top:1px solid var(--line);margin-top:18px;padding-top:12px}
.bxc-src p{margin:0;color:var(--ink-soft);font-size:13px;display:flex;flex-wrap:wrap;gap:4px 18px}
.bxc-src p b{color:var(--ink)}
.bxc-warn{background:#FDF4DE;border:1px solid #E6D3A8;color:#7a560a;border-radius:10px;padding:10px 14px;margin:0 0 14px}
.bxc-err{color:#b42318;font-size:13px;margin:6px 0}
.bxc-hint{color:var(--ink-soft);font-size:13px;margin:6px 0}
.bxc-ov{position:fixed;inset:0;z-index:3000;background:rgba(1,27,54,.45);display:flex;align-items:flex-start;justify-content:center;padding:4vh 12px;overflow:auto}
.bxc-ov2{z-index:3100;align-items:center}
.bxc-md{background:#fff;border-radius:16px;width:100%;max-width:560px;padding:18px 20px 20px;box-shadow:0 20px 60px rgba(0,0,0,.25);display:grid;grid-template-columns:minmax(0,1fr);gap:10px;box-sizing:border-box}
.bxc-md *{box-sizing:border-box}
.bxc-sm{max-width:420px}
.bxc-md-h{display:flex;justify-content:space-between;align-items:center;color:var(--navy);font-size:17px}
.bxc-x{border:0;background:none;font-size:26px;line-height:1;color:var(--ink-soft);cursor:pointer;padding:0 4px}
.bxc-inp{width:100%;padding:9px 10px;border-radius:9px;border:1px solid var(--line);background:#fff;font:inherit;font-size:15px;color:var(--ink);min-width:0}
.bxc-inp:focus{outline:2px solid var(--gold);outline-offset:-1px}
.bxc-ttl{font-size:17px;font-weight:600}
.bxc-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.bxc-chk{display:inline-flex;gap:6px;align-items:center;cursor:pointer}
.bxc-chk input{width:18px;height:18px}
.bxc-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px}
.bxc-grid label,.bxc-l{display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--ink-soft)}
.bxc-dt{display:flex;gap:6px}
.bxc-dt input[type=time]{width:118px;flex:none;padding-left:8px;padding-right:6px}
.bxc-dt input[type=date]{flex:1;padding-left:8px;padding-right:6px}
.bxc-rep{background:#faf7f0;border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:8px}
.bxc-days{display:flex;gap:5px;flex-wrap:wrap}
.bxc-days button{min-width:40px;height:36px;border-radius:999px;border:1px solid var(--line);background:#fff;font:inherit;font-size:13px;color:var(--navy);cursor:pointer;text-transform:lowercase}
.bxc-days button.on{background:var(--navy);color:#fff;border-color:var(--navy)}
.bxc-colors{display:flex;gap:8px;flex-wrap:wrap}
.bxc-colors button{width:28px;height:28px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px var(--line);cursor:pointer;padding:0}
.bxc-colors button.on{box-shadow:0 0 0 2.5px var(--gold)}
.bxc-btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}
.bxc-btns .btn{padding:9px 16px;font-size:14px}
.bxc-del{margin-left:auto;color:#b42318}
.bxc-scope{display:grid;gap:8px}
.bxc-scope .btn{justify-content:center;padding:10px}
.bxc-info-t{font-size:16px;font-weight:600;color:var(--navy);margin:0}
.bxc-link{border:0;background:none;color:#b42318;font:inherit;font-size:13px;text-decoration:underline;cursor:pointer;padding:0;justify-self:start}
.bxc-chead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap}
.bxc-more{font-size:13px;font-weight:600;color:var(--gold-dk,#96690c);white-space:nowrap}
.bxc-compact .fc .fc-list-table td{padding:6px 10px}
@media(max-width:900px){
  .bxc-lay{grid-template-columns:1fr}
  .bxc-main{order:-1}
  .bxc-side{grid-template-columns:1fr}
  .bxc-mini{max-width:340px}
}
@media(max-width:640px){
  .bxc-title{width:100%;order:5;font-size:16px}
  .bxc-views{order:6;width:100%}
  .bxc-views button{flex:1;padding:9px 4px}
  .bxc-grid{grid-template-columns:minmax(0,1fr)}
  .bxc-md{padding:14px}
  .bxc-ov{padding:0;align-items:stretch}
  .bxc-ov .bxc-md{border-radius:0;max-width:none;align-content:start;min-height:100%}
  .bxc-ov2{padding:12px;align-items:center}
  .bxc-ov2 .bxc-md,.bxc-ov .bxc-sm{border-radius:16px;min-height:0;align-self:center;margin:12px}
  .bxc .fc .fc-timegrid-slot{height:30px}
}
`;
