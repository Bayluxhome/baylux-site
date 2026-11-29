// Банк проверок Tati и его прогон (T-20261129-04, этапы 3 и 4).
// Вопросы: tests/bank/*.json (собирает tests/bank/_gen_bank.py). Оценка: tests/tati_score.mjs (та же, что у /admin/tati-eval).
// Прогон идёт кусками (60 кусков по ~9 сценариев): один вызов /api/cron/tati-bank = один кусок, чтобы уложиться в лимит
// времени функции. Каждый вопрос уходит в /api/chat в тестовом режиме (без лимитов, заявки и подписки не создаются).
// Итог куска пишется одной строкой в chat_logs (conversation_id = bank-<прогон>, tools = ["test","bank"], reply = JSON),
// отдельной таблицы не нужно. Сводка: «Журнал Tati» → «Проверки» (components/TatiChecks.jsx).
import districts from "../../tests/bank/districts.json";
import complexes from "../../tests/bank/complexes.json";
import infra from "../../tests/bank/infra.json";
import landmarks from "../../tests/bank/landmarks.json";
import budget from "../../tests/bank/budget.json";
import owners from "../../tests/bank/owners.json";
import dialogs from "../../tests/bank/dialogs.json";
import faq from "../../tests/bank/faq.json";
import { scoreItem, turnsOf } from "../../tests/tati_score.mjs";

export const SECTIONS = [districts, complexes, infra, landmarks, budget, owners, dialogs, faq].map((f) => ({ key: f.meta.section, title: f.meta.title, count: f.items.length }));
export const BANK = [districts, complexes, infra, landmarks, budget, owners, dialogs, faq].flatMap((f) => f.items);
export const SLICES = 60;
export const GOAL = 95; // цель по каждому разделу, %
// Кусок n: каждый 60-й сценарий, начиная с n-го. В каждом куске поровну всех разделов и не больше одного-двух диалогов.
export const sliceItems = (n) => BANK.filter((_, i) => i % SLICES === n);
export const bankRequests = () => BANK.reduce((s, it) => s + turnsOf(it).length, 0);

const TZ = "Asia/Tbilisi";
export const tbilisiDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: TZ }).replace(/-/g, "");

// Один сценарий: реплики по очереди, ответ Tati добавляется в историю. ask(messages, convId, msLeft) → ответ /api/chat.
async function runItem(item, run, ask, until) {
  const turns = turnsOf(item), rs = [], history = [];
  for (let i = 0; i < turns.length; i++) {
    const left = until - Date.now();
    if (left < 6000) { rs.push({ reply: "", calls: [], tools: [], error: "не успел (лимит времени куска)" }); break; }
    history.push({ role: "user", content: turns[i].q });
    const r = await ask(history, `bk-${run}-${item.id}`, Math.min(40000, left - 2000));
    rs.push(r);
    if (!r.reply) break;
    history.push({ role: "assistant", content: r.reply });
  }
  return rs;
}

// Прогон куска. opts: { base, headers, run, budgetMs }. Возвращает { rows, skipped, usage, requests, ms }.
export async function runSlice(n, { base, headers, run, budgetMs = 50000, conc = 3 }) {
  const t0 = Date.now(), until = t0 + budgetMs;
  const items = sliceItems(n), rows = [], skipped = [];
  const usage = { in: 0, out: 0, cr: 0, cw: 0 };
  let requests = 0, notTest = 0;
  const ask = async (messages, conversationId, ms) => {
    const t1 = Date.now();
    requests++;
    try {
      const res = await fetch(base + "/api/chat", {
        method: "POST", headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ conversationId, messages, home: true }), signal: AbortSignal.timeout(Math.max(3000, ms)), cache: "no-store",
      });
      const j = await res.json().catch(() => ({})), d = j.debug || {};
      if (j.test !== true) notTest++;
      const u = d.usage || {};
      usage.in += u.in || 0; usage.out += u.out || 0; usage.cr += u.cr || 0; usage.cw += u.cw || 0;
      return { http: res.status, reply: j.reply || "", calls: d.calls || [], tools: d.tools || [], stop: d.stop || "", ms: d.ms || Date.now() - t1, total: j.total ?? null, candidates: j.candidates ?? null, cards: Array.isArray(j.cards) ? j.cards.length : 0, fallback: !!(j.fallback || d.fallback), error: j.error || d.error || (res.ok ? "" : `http ${res.status}`) };
    } catch (e) { return { reply: "", calls: [], tools: [], ms: Date.now() - t1, error: String(e?.message || e).slice(0, 120) }; }
  };
  let next = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (next < items.length) {
      const it = items[next++];
      // новый сценарий не начинаем, если до конца лимита меньше 20 с (диалог из 3 реплик может идти дольше)
      if (until - Date.now() < 20000 || notTest) { skipped.push(it.id); continue; }
      const rs = await runItem(it, run, ask, until);
      const s = scoreItem(it, rs);
      const last = rs[rs.length - 1] || {};
      rows.push({ id: it.id, s: it.section, l: it.lang, p: s.pass ? 1 : 0, ms: Math.max(...rs.map((r) => Number(r.ms) || 0), 0), n: rs.length, f: s.fails.map((x) => String(x).slice(0, 160)).slice(0, 6), q: String(turnsOf(it)[turnsOf(it).length - 1].q || "").slice(0, 90), a: s.pass ? undefined : String(last.reply || "").replace(/\s+/g, " ").slice(0, 260), c: s.pass ? undefined : (last.calls || []).join(" | ").slice(0, 260) });
    }
  }));
  rows.sort((a, b) => a.id - b.id);
  return { rows, skipped, usage, requests, notTest, ms: Date.now() - t0 };
}

// ---------- сводка для журнала ----------
// logs: строки chat_logs с conversation_id LIKE 'bank-%' (reply = JSON куска). Возвращает прогоны от новых к старым.
export function summarizeBank(logs) {
  const runs = new Map();
  for (const r of logs || []) {
    let j = null;
    try { j = JSON.parse(r.reply || ""); } catch { /* не строка куска */ }
    if (!j || !Array.isArray(j.rows)) continue;
    const key = String(r.conversation_id || "").replace(/^bank-/, "");
    if (!runs.has(key)) runs.set(key, { run: key, first: r.created_at, last: r.created_at, slices: new Map() });
    const g = runs.get(key);
    if (r.created_at < g.first) g.first = r.created_at;
    if (r.created_at > g.last) g.last = r.created_at;
    const prev = g.slices.get(j.slice);
    if (!prev || prev.at < r.created_at) g.slices.set(j.slice, { ...j, at: r.created_at }); // кусок запускали повторно: берём последний
  }
  const out = [];
  for (const g of runs.values()) {
    const rows = [], skipped = [];
    const usage = { in: 0, out: 0, cr: 0, cw: 0 };
    let requests = 0;
    for (const s of g.slices.values()) {
      rows.push(...s.rows); skipped.push(...(s.skipped || []));
      for (const k of Object.keys(usage)) usage[k] += (s.usage || {})[k] || 0;
      requests += s.requests || 0;
    }
    const bySec = SECTIONS.map((sec) => {
      const rs = rows.filter((x) => x.s === sec.key), pass = rs.filter((x) => x.p).length;
      return { key: sec.key, title: sec.title, count: sec.count, done: rs.length, pass, pct: rs.length ? Math.round((pass / rs.length) * 1000) / 10 : null };
    });
    const byLang = ["ru", "en", "ka"].map((l) => { const rs = rows.filter((x) => x.l === l); return { lang: l, done: rs.length, pass: rs.filter((x) => x.p).length }; });
    const ms = rows.map((x) => Number(x.ms) || 0).filter(Boolean).sort((a, b) => a - b);
    out.push({
      run: g.run, first: g.first, last: g.last, slices: g.slices.size, done: rows.length, total: BANK.length, pass: rows.filter((x) => x.p).length,
      skipped: skipped.length, requests, usage, bySec, byLang,
      speed: { avg: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : 0, p90: ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.9))] : 0 },
      fails: rows.filter((x) => !x.p).sort((a, b) => a.id - b.id), failIds: new Set(rows.filter((x) => !x.p).map((x) => x.id)), doneIds: new Set(rows.map((x) => x.id)),
    });
  }
  out.sort((a, b) => (a.last < b.last ? 1 : -1));
  // новые провалы: в прошлом прогоне сценарий был и прошёл
  out.forEach((r, i) => { const prev = out[i + 1]; r.newFails = prev ? r.fails.filter((x) => prev.doneIds.has(x.id) && !prev.failIds.has(x.id)).map((x) => x.id) : []; r.fixed = prev ? [...prev.failIds].filter((id) => r.doneIds.has(id) && !r.failIds.has(id)) : []; });
  return out;
}
