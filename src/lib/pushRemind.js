// Напоминания календаря (T-20261129-06): какие события пора напомнить. Чистая функция, без базы.
import { RRule } from "rrule";
import { wms, mswall, isoToWall } from "@/lib/calendar";

export const WINDOW = 15 * 60e3;       // крон мог пропустить запуск: берём напоминания за последние 15 минут
export const ALLDAY_AT = 9 * 3600e3;   // «весь день» → 09:00
export const MAX_REMIND = 40320 * 60e3;

// Повторы серии, у которых время напоминания попало в окно. Всё в «локальном времени как будто UTC».
export function dueOccurrences(r, nowW) {
  const allDay = !!r.all_day, remind = (r.remind_min || 0) * 60e3, shift = allDay ? ALLDAY_AT : 0;
  const start = wms(isoToWall(r.start_at, allDay));
  const lo = nowW - WINDOW + remind - shift, hi = nowW + remind - shift; // начало события в (lo, hi]
  let starts = [];
  if (!r.rrule) starts = [start];
  else {
    try {
      const o = RRule.parseString(String(r.rrule).replace(/^RRULE:/i, ""));
      o.dtstart = new Date(start);
      starts = new RRule(o).between(new Date(lo), new Date(hi), true).map((d) => d.getTime());
    } catch { starts = []; }
  }
  const skip = new Set([...(r.exdates || []), ...(r.kind === "task" ? r.done_dates || [] : [])]);
  return starts.filter((s) => s > lo && s <= hi).map((s) => mswall(s, allDay)).filter((w) => !skip.has(w));
}
