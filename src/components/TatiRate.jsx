"use client";
// Журнал Tati (T-20261128-08): оценка ответа 👍/👎 и поле «как надо было». Тексты через словарь (RU/EN/KA).
import { useState } from "react";
import { useLang } from "@/components/LangContext";

export default function TatiRate({ id, rating: r0 = null, note: n0 = "", sqlReady = true }) {
  const { t } = useLang();
  const [rating, setRating] = useState(r0 === 1 || r0 === -1 ? r0 : null);
  const [note, setNote] = useState(n0 || "");
  const [saved, setSaved] = useState(n0 || "");
  const [open, setOpen] = useState(r0 === -1 || !!n0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(sqlReady ? "" : "sql");

  async function send(body, after) {
    setBusy(true); setMsg("");
    let res = "err";
    try {
      const r = await fetch("/api/admin/tati-rate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...body }) });
      const j = await r.json().catch(() => ({}));
      res = j.ok ? "saved" : j.error === "sql_needed" ? "sql" : "err";
    } catch { res = "err"; }
    setBusy(false); setMsg(res);
    if (res === "saved") after();
  }
  const rate = (v) => {
    const next = rating === v ? 0 : v; // повторное нажатие снимает оценку
    send({ rating: next }, () => { setRating(next || null); if (next === -1) setOpen(true); });
  };
  const btn = (on, color) => ({ border: "1px solid " + (on ? color : "var(--line)"), background: on ? color : "#fff", color: on ? "#fff" : "var(--ink)", borderRadius: 8, padding: "3px 10px", fontSize: 14, cursor: busy ? "default" : "pointer", lineHeight: 1.4 });

  return (
    <div style={{ marginTop: 6, display: "grid", gap: 6 }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" disabled={busy} onClick={() => rate(1)} style={btn(rating === 1, "#1A7F37")} aria-pressed={rating === 1} title={t("tj_good")} aria-label={t("tj_good")}>👍</button>
        <button type="button" disabled={busy} onClick={() => rate(-1)} style={btn(rating === -1, "#B4441B")} aria-pressed={rating === -1} title={t("tj_bad")} aria-label={t("tj_bad")}>👎</button>
        {!open && <button type="button" onClick={() => setOpen(true)} style={{ border: 0, background: "none", color: "var(--ink-soft)", fontSize: 12, textDecoration: "underline", cursor: "pointer", padding: 0 }}>{t("tj_note_add")}</button>}
        {msg === "saved" && <span style={{ color: "#1A7F37", fontSize: 12 }}>{t("tj_saved")}</span>}
        {msg === "err" && <span style={{ color: "#9a2b2b", fontSize: 12 }}>{t("tj_save_err")}</span>}
        {msg === "sql" && <span style={{ color: "#96690c", fontSize: 12 }}>{t("tj_sql")}</span>}
      </div>
      {open && (
        <div style={{ display: "grid", gap: 6 }}>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} placeholder={t("tj_note_ph")}
            style={{ width: "100%", minWidth: 240, border: "1px solid var(--line)", borderRadius: 8, padding: "6px 8px", fontSize: 13, fontFamily: "inherit", background: "#fff", color: "var(--ink)" }} />
          {note.trim() !== saved.trim() && (
            <button type="button" disabled={busy} onClick={() => send({ note }, () => setSaved(note))} className="btn btn-navy" style={{ padding: "5px 12px", justifySelf: "start", fontSize: 13 }}>{t("tj_note_save")}</button>
          )}
        </div>
      )}
    </div>
  );
}
