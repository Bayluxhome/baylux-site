"use client";
import { useEffect, useState } from "react";
import { useLang } from "@/components/LangContext";

// Подписки на подборки Tati в кабинете (T-20261129-03): список и кнопки «Пауза / Остановить / Возобновить».
// Данные: /api/my-subscriptions (только подписки своего Telegram). Нет подписок → блок не показывается.
export default function MySubscriptions() {
  const { t, lang } = useLang();
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/my-subscriptions").then((r) => r.json()).then((j) => { if (live) setItems(j && j.ok ? j.items || [] : []); }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, []);
  async function act(id, action) {
    setBusy(id); setErr("");
    try {
      const r = await fetch("/api/my-subscriptions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }) });
      const j = await r.json();
      if (j.ok) setItems(j.items || []);
      else setErr(j.error === "pause_unavailable" ? t("msub_nopause") : t("cab_err"));
    } catch { setErr(t("cab_err")); }
    setBusy(0);
  }
  if (!items || !items.length) return null;
  const day = (iso) => { try { return new Date(iso).toLocaleDateString(lang === "ka" ? "ka-GE" : lang === "en" ? "en-GB" : "ru-RU"); } catch { return ""; } };
  return (
    <section style={{ margin: "18px 0", padding: 16, border: "1px solid var(--line, #e6e2d8)", borderRadius: 14, background: "#fff" }}>
      <h2 style={{ fontSize: 18, color: "var(--navy)", margin: "0 0 4px" }}>🔔 {t("msub_title")}</h2>
      <p style={{ color: "var(--ink-soft)", fontSize: 13, margin: "0 0 10px" }}>{t("msub_hint")}</p>
      {err && <div className="af-err" style={{ marginBottom: 10 }}>{err}</div>}
      {items.map((s) => (
        <div key={s.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "10px 0", borderTop: "1px solid var(--line, #eee)" }}>
          <div style={{ flex: "1 1 240px", minWidth: 0 }}>
            <div style={{ fontWeight: 600, color: "var(--navy)" }}>{s.label}</div>
            <div style={{ fontSize: 13, color: s.state === "on" ? "#2e7d32" : "var(--ink-soft)" }}>
              {s.state === "on" ? t("msub_on") : s.state === "paused" ? `${t("msub_paused")} ${day(s.until)}` : t("msub_off")}
            </div>
          </div>
          {s.state === "on" && <button className="btn btn-ghost" disabled={busy === s.id} onClick={() => act(s.id, "pause")}>⏸ {t("msub_pause")}</button>}
          {s.state !== "on" && <button className="btn btn-ghost" disabled={busy === s.id} onClick={() => act(s.id, "resume")}>▶️ {t("msub_resume")}</button>}
          {s.state !== "off" && <button className="btn btn-ghost" disabled={busy === s.id} onClick={() => act(s.id, "stop")}>✅ {t("msub_stop")}</button>}
        </div>
      ))}
    </section>
  );
}
