"use client";
// Прогон tests/tati_eval.json из браузера супер-админа и оценка тем же кодом, что в Node (tests/tati_score.mjs).
// Результат: сводка (текст) и строки по каждому запросу (JSON), их копируют в tests/results/.
import { useRef, useState } from "react";
import { useLang } from "@/components/LangContext";
import { summarize } from "../../tests/tati_score.mjs";

export default function TatiEval({ items = [] }) {
  const { t } = useLang();
  const [label, setLabel] = useState("run");
  const [state, setState] = useState("idle"); // idle | run | done | err
  const [done, setDone] = useState(0);
  const [out, setOut] = useState(null);
  const [err, setErr] = useState("");
  const stop = useRef(false);

  async function ask(it, run) {
    const t0 = Date.now();
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "content-type": "application/json", "x-tati-eval": "1" },
        body: JSON.stringify({ conversationId: `eval-${run}-${String(it.id).padStart(3, "0")}`, messages: [{ role: "user", content: it.q }], home: true }),
      });
      const j = await res.json().catch(() => ({})), d = j.debug || {};
      return { id: it.id, http: res.status, test: j.test === true, reply: j.reply || "", calls: d.calls || [], tools: d.tools || [], flags: d.flags || [], stop: d.stop || "", ms: d.ms || Date.now() - t0, total: j.total ?? null, candidates: j.candidates ?? null, cards: Array.isArray(j.cards) ? j.cards.length : 0, draft: j.draft ? true : undefined, fallback: !!(j.fallback || d.fallback), limited: j.limited || undefined, error: j.error || d.error || (res.ok ? "" : `http ${res.status}`) };
    } catch (e) { return { id: it.id, reply: "", calls: [], tools: [], ms: Date.now() - t0, error: String(e?.message || e).slice(0, 200) }; }
  }

  async function start() {
    if (state === "run" || !items.length) return;
    stop.current = false; setState("run"); setDone(0); setOut(null); setErr("");
    const run = Date.now().toString(36), res = [];
    const t0 = Date.now();
    const first = await ask(items[0], run);
    if (!first.test) { setErr(t("te_no_test")); setState("err"); return; }
    res.push(first); setDone(1);
    let next = 1;
    await Promise.all([0, 1].map(async () => {
      while (next < items.length && !stop.current) { const it = items[next++]; res.push(await ask(it, run)); setDone(res.length); }
    }));
    res.sort((a, b) => a.id - b.id);
    const lab = String(label || "run").replace(/[^A-Za-z0-9_-]/g, "") || "run";
    const sum = summarize(items.filter((it) => res.some((r) => r.id === it.id)), res, lab);
    const brief = sum.rows.map((r) => ({ id: r.id, lang: r.lang, type: r.type, pass: r.pass, fails: r.fails, ms: r.ms, total: r.total, candidates: r.candidates ?? undefined, cards: r.cards, stop: r.stop, calls: r.calls, reply: r.reply }));
    const lines = sum.rows.map((r) => [r.id, r.lang, r.pass ? "ok" : "FAIL", r.ms, r.total ?? "", r.candidates ?? "", r.stop || "", (r.fails || []).join("; ")].join(" | "));
    setOut({ md: sum.md, lines: lines.join("\n"), json: JSON.stringify({ label: lab, run, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), passed: sum.passed, total: sum.total, speed_ms: sum.speed, results: brief }, null, 1) });
    setState("done");
  }

  const box = { width: "100%", minHeight: 220, font: "12px/1.45 ui-monospace,Menlo,Consolas,monospace", border: "1px solid var(--line)", borderRadius: 10, padding: 10, background: "#fff", whiteSpace: "pre-wrap", overflow: "auto", maxHeight: 520 };
  return (
    <div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <label style={{ fontSize: 14 }}>{t("te_label")} <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={24} style={{ minHeight: 40, border: "1px solid var(--line)", borderRadius: 8, padding: "6px 10px", marginLeft: 6 }} /></label>
        <button type="button" className="btn btn-primary" onClick={start} disabled={state === "run"}>{t("te_start").replace("{n}", items.length)}</button>
        {state === "run" && <button type="button" className="btn btn-ghost" onClick={() => { stop.current = true; }}>{t("te_stop")}</button>}
        <span id="te-progress" style={{ fontSize: 14, color: "var(--ink-soft)" }} role="status">{state === "idle" ? "" : `${done} / ${items.length}${state === "done" ? " ✓" : ""}`}</span>
      </div>
      {err && <div role="alert" style={{ color: "#B42318", marginBottom: 10 }}>{err}</div>}
      {out && (
        <article>
          <h2 style={{ fontSize: 16, color: "var(--navy)", margin: "10px 0 6px" }}>{t("te_sum")}</h2>
          <pre id="te-md" style={box}>{out.md}</pre>
          <h2 style={{ fontSize: 16, color: "var(--navy)", margin: "14px 0 6px" }}>{t("te_rows")}</h2>
          <pre id="te-lines" style={box}>{out.lines}</pre>
          <h2 style={{ fontSize: 16, color: "var(--navy)", margin: "14px 0 6px" }}>{t("te_json")}</h2>
          <textarea id="te-json" readOnly value={out.json} style={box} />
        </article>
      )}
    </div>
  );
}
