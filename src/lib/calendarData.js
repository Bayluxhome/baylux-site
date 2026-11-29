// Календарь Baylux (T-20261128-05): загрузка слоёв с сервера. Используют API админки и iCal-подписка.
// Слои: own (calendar_events), showings (crm_showings), freeing (crm_objects.svobodna_s + listings.available_from),
// leads (leads.due_at), google (BAYLUX_ICAL_URL). Состояния: ok | sql (нет таблицы/колонки) | error | off.
import { supa } from "@/lib/supabase";
import { parseIcal, eventsForDays } from "@/lib/ical";
import { DAY, wms, mswall, wallToIso, isoToWall, rowOut } from "@/lib/calendar";

const noTable = (e) => /does not exist|schema cache|relation|could not find|column/i.test(String(e?.message || ""));
const state = (e) => (noTable(e) ? "sql" : "error");

// Свои события: неповторяющиеся в окне + все серии, начавшиеся до конца окна.
export async function loadOwn(fromWall, toWall) {
  if (!supa) return { state: "error", rows: [] };
  try {
    const a = await supa.from("calendar_events").select("*").is("deleted_at", null).is("rrule", null)
      .lt("start_at", wallToIso(toWall)).gt("end_at", wallToIso(fromWall)).order("start_at").limit(3000);
    if (a.error) return { state: state(a.error), rows: [] };
    const b = await supa.from("calendar_events").select("*").is("deleted_at", null).not("rrule", "is", null)
      .lt("start_at", wallToIso(toWall)).order("start_at").limit(1000);
    if (b.error) return { state: state(b.error), rows: [] };
    return { state: "ok", rows: [...(a.data || []), ...(b.data || [])].map(rowOut) };
  } catch { return { state: "error", rows: [] }; }
}

export async function loadShowings(fromWall, toWall) {
  if (!supa) return { state: "error", rows: [] };
  try {
    const { data, error } = await supa.from("crm_showings").select("*").gte("show_at", wallToIso(fromWall)).lt("show_at", wallToIso(toWall)).order("show_at").limit(2000);
    if (error) return { state: state(error), rows: [] };
    const rows = data || [];
    const objIds = [...new Set(rows.map((s) => s.object_id).filter(Boolean))];
    const cliIds = [...new Set(rows.map((s) => s.client_id).filter(Boolean))];
    const objBy = {}, cliBy = {};
    if (objIds.length) ((await supa.from("crm_objects").select("id, address").in("id", objIds)).data || []).forEach((o) => { objBy[o.id] = o.address; });
    if (cliIds.length) ((await supa.from("clients").select("id, name").in("id", cliIds)).data || []).forEach((c) => { cliBy[c.id] = c.name; });
    return {
      state: "ok",
      rows: rows.map((s) => {
        const start = isoToWall(s.show_at);
        return { id: s.id, title: [objBy[s.object_id], cliBy[s.client_id]].filter(Boolean).join(" · ") || "—", start, end: mswall(wms(start) + 3600e3), who: s.who || "", location: objBy[s.object_id] || "", note: s.result || "" };
      }),
    };
  } catch { return { state: "error", rows: [] }; }
}

// Слой «Освобождение квартир»: объекты CRM (crm_objects.svobodna_s) и объявления собственников, которые ответили
// «сдана до даты» боту или в кабинете (listings.available_from при actual_answer = rented; решение Дмитрия 29.11, T-20261129-09 п. 3).
// У строк объявлений id с приставкой «l-» и listing: true (в календаре своя подпись и ссылка на «Объявления»).
// Объявления читаются отдельно: ошибка или отсутствие колонок (sql/043) слой CRM не ломает.
export async function loadFreeingListings(fromDay, toDay) {
  if (!supa) return [];
  try {
    const q = (cols) => supa.from("listings").select(cols).eq("actual_answer", "rented").gte("available_from", fromDay).lt("available_from", toDay).order("available_from").limit(2000);
    let r = await q("id, building_name, owner_name, price, is_test, available_from");
    if (r.error) r = await q("id, building_name, available_from");
    if (r.error) return [];
    return (r.data || []).map((l) => {
      const addr = String(l.building_name || "").replace(/^\[ТЕСТ\]\s*/, "").trim();
      const price = l.price ? String(l.price).trim() : "";
      return { id: "l-" + l.id, listing: true, date: String(l.available_from).slice(0, 10), location: addr, title: (l.is_test ? "[ТЕСТ] " : "") + ([addr, price, String(l.owner_name || "").trim()].filter(Boolean).join(" · ") || "—") };
    });
  } catch { return []; }
}

export async function loadFreeing(fromDay, toDay) {
  if (!supa) return { state: "error", rows: [] };
  try {
    const [crm, own] = await Promise.all([
      supa.from("crm_objects").select("id, address, rooms, price, currency, status, svobodna_s").gte("svobodna_s", fromDay).lt("svobodna_s", toDay).order("svobodna_s").limit(2000),
      loadFreeingListings(fromDay, toDay),
    ]);
    if (crm.error) return { state: state(crm.error), rows: own };
    const rows = (crm.data || []).map((o) => ({ id: o.id, date: o.svobodna_s, location: o.address || "", title: [o.address, o.rooms, o.price ? `${o.price} ${o.currency || ""}`.trim() : ""].filter(Boolean).join(" · ") || "—" }));
    return { state: "ok", rows: [...rows, ...own].sort((x, y) => String(x.date).localeCompare(String(y.date))) };
  } catch { return { state: "error", rows: [] }; }
}

export async function loadLeadsDue(fromDay, toDay) {
  if (!supa) return { state: "error", rows: [] };
  try {
    const { data, error } = await supa.from("leads").select("id, name, type, object_title, status, manager, due_at").in("status", ["new", "in_work"]).gte("due_at", fromDay).lt("due_at", toDay).order("due_at").limit(2000);
    if (error) return { state: state(error), rows: [] };
    return { state: "ok", rows: (data || []).map((l) => ({ id: l.id, date: l.due_at, who: l.manager || "", title: [l.name || "—", l.object_title || l.type].filter(Boolean).join(" · ") })) };
  } catch { return { state: "error", rows: [] }; }
}

// Google-календарь bayluxhome по секретной iCal-ссылке (только чтение). Текст кэшируем на 2 минуты.
let gCache = { at: 0, text: "" };
async function googleText() {
  const url = process.env.BAYLUX_ICAL_URL;
  if (!url) return null;
  if (gCache.text && Date.now() - gCache.at < 120e3) return gCache.text;
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("ical " + r.status);
  const text = await r.text();
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("ical format");
  gCache = { at: Date.now(), text };
  return text;
}
export async function loadGoogle(fromDay, toDay) {
  try {
    const text = await googleText();
    if (text == null) return { state: "off", rows: [] };
    const days = [];
    for (let ms = wms(fromDay); ms < wms(toDay) && days.length < 70; ms += DAY) days.push(mswall(ms, true));
    const byDay = eventsForDays(parseIcal(text), days);
    const rows = [];
    days.forEach((day, i) => (byDay[day] || []).forEach((e, k) => {
      if (e.before && i > 0) return; // продолжение многодневного события уже добавлено в его первый день
      if (e.allDay) {
        const end = e.endMs ? isoToWall(new Date(e.endMs).toISOString(), true) : "";
        rows.push({ id: `${day}-${k}`, title: e.title || "—", allDay: true, start: e.before ? isoToWall(new Date(e.ms).toISOString(), true) : day, end: end > day ? end : "", location: e.location || "" });
      } else {
        const start = isoToWall(new Date(e.ms).toISOString());
        rows.push({ id: `${day}-${k}`, title: e.title || "—", allDay: false, start, end: e.endMs ? isoToWall(new Date(e.endMs).toISOString()) : mswall(wms(start) + 3600e3), location: e.location || "" });
      }
    }));
    return { state: "ok", rows };
  } catch (e) {
    // Причина для логов Vercel, без самой ссылки (она секретная).
    const m = String(e?.message || "");
    const why = e?.name === "TimeoutError" || e?.name === "AbortError" || /timeout|aborted/i.test(m) ? "timeout 15s"
      : /^ical (\d+|format)$/.test(m) ? m.slice(5) : /fetch failed|ENOTFOUND|ECONN|network/i.test(m) ? "network" : "parse: " + (e?.name || "Error");
    console.error("ical (calendar google layer):", why);
    return { state: "error", rows: [] };
  }
}
