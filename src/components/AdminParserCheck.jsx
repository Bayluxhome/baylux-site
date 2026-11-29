"use client";
// Очередь «Парсинг: проверка актуальности» (T-20261129-01). Данные и действия: /api/admin/parser-check.
// Все тексты через словарь (RU/EN/KA), ключи pc_*.
import { useState } from "react";
import { useLang } from "@/components/LangContext";

const TZ = "Asia/Tbilisi";
const LOCALE = { ru: "ru-RU", en: "en-GB", ka: "ka-GE" };
const ST_COLOR = { asked: ["#FDF4DE", "#96690c"], actual_owner: ["#E6F5EC", "#1d7a46"], actual_agent: ["#EAF1FB", "#1F5C99"], partial: ["#FDF4DE", "#96690c"], gone: ["#eef2f7", "#4a5b70"], silent: ["#eef2f7", "#4a5b70"] };

export default function AdminParserCheck({ initial }) {
  const { t, lang } = useLang();
  const [d, setD] = useState(initial);
  const [tab, setTab] = useState("today");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState({});      // key → текст результата
  const [off, setOff] = useState(null);    // { key, kind, term, until, ids }
  const [notes, setNotes] = useState({});

  const fmtDay = (iso) => { try { return new Date(iso).toLocaleDateString(LOCALE[lang] || "ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" }); } catch { return ""; } };

  async function reload() {
    try { const r = await fetch("/api/admin/parser-check", { cache: "no-store" }); const j = await r.json(); if (j.ok) setD(j); } catch { /* оставляем как есть */ }
  }
  async function act(key, body) {
    setBusy(key);
    let text = t("pc_err");
    try {
      const r = await fetch("/api/admin/parser-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, ...body }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { text = t("pc_saved"); setOff(null); await reload(); }
      else if (j.error === "already_asked") text = t("pc_e_already");
      else if (j.error === "day_limit") text = t("pc_e_limit");
      else if (j.error === "sql_needed") text = t("pc_sql");
      else if (j.error === "date") text = t("pc_e_date");
    } catch { /* text = ошибка */ }
    setMsg((m) => ({ ...m, [key]: text }));
    setBusy("");
  }

  if (!d) return <div style={warn}>⚠️ {t("pc_err")}</div>;
  const s = d.stats || {};
  const lists = { today: d.today || [], waiting: d.waiting || [], answered: d.answered || [], closed: d.closed || [] };
  const btn = { padding: "7px 12px", borderRadius: 8, border: "1px solid var(--line)", background: "#fff", color: "var(--navy)", fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" };
  const btnGold = { ...btn, background: "var(--navy)", borderColor: "var(--navy)", color: "#fff" };
  const inp = { padding: "7px 9px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13, fontFamily: "inherit", color: "var(--navy)", background: "#fff" };

  const card = (g) => {
    const c = g.check;
    const k = g.key;
    const o = off && off.key === k ? off : null;
    const col = c ? (ST_COLOR[c.status] || ST_COLOR.gone) : null;
    return (
      <div key={k} style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <b style={{ color: "var(--navy)" }}>{g.name || t("pc_noname")}</b>
          {g.phones.map((p) => <a key={p} href={"https://wa.me/" + p} target="_blank" rel="noopener noreferrer" style={{ color: "#1d7a46", fontWeight: 600 }}>+{p}</a>)}
          {g.tgs.map((x) => <a key={x} href={"https://t.me/" + x} target="_blank" rel="noopener noreferrer" style={{ color: "#1F5C99", fontWeight: 600 }}>@{x}</a>)}
          <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{t("pc_lang")}: {(g.lang || "ru").toUpperCase()} · {t("pc_ads")}: {g.listings.length}</span>
          {c && <span style={{ background: col[0], color: col[1], borderRadius: 999, padding: "2px 10px", fontSize: 12, fontWeight: 700 }}>{t("pc_s_" + c.status)}{c.status === "asked" && c.days_left != null ? ` · ${t("pc_left")} ${c.days_left}` : ""}</span>}
          {c && c.asked_at && <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{t("pc_asked_at")} {fmtDay(c.asked_at)}{c.channel ? ` (${c.channel})` : ""}</span>}
          {c && c.rented_until && <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{t("pc_until")} {fmtDay(c.rented_until)}</span>}
        </div>
        {g.listings.length > 0 && (
          <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: 4, fontSize: 14 }}>
            {g.listings.map((l) => (
              <li key={l.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                {o && <input type="checkbox" checked={o.ids.includes(String(l.id))} onChange={(e) => setOff({ ...o, ids: e.target.checked ? [...o.ids, String(l.id)] : o.ids.filter((x) => x !== String(l.id)) })} />}
                <span style={{ color: "var(--navy)" }}>{l.title || "—"}</span>
                <span style={{ color: "var(--ink-soft)" }}>{[l.district, l.price].filter(Boolean).join(" · ")}</span>
                <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{fmtDay(l.created_at)} ({l.days} {t("pc_days")})</span>
                {l.url && <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>{t("pc_on_site")}</a>}
                {l.source_url && <a href={l.source_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>{t("pc_post")}</a>}
              </li>
            ))}
          </ul>
        )}
        {c && c.note && !(k in notes) && <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-soft)" }}>💬 {c.note}</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, alignItems: "center" }}>
          {!c && <>
            <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>{t("pc_wrote")}:</span>
            {g.phones.length > 0 && <button style={btnGold} disabled={busy === k} onClick={() => act(k, { action: "asked", channel: "whatsapp" })}>WhatsApp</button>}
            {g.tgs.length > 0 && <button style={btnGold} disabled={busy === k} onClick={() => act(k, { action: "asked", channel: "telegram" })}>Telegram</button>}
            <button style={btn} disabled={busy === k} onClick={() => act(k, { action: "asked", channel: "other" })}>{t("pc_other")}</button>
          </>}
          {g.listings.length > 0 && <>
            <button style={btn} disabled={busy === k} onClick={() => act(k, { action: "actual_owner" })}>{t("pc_b_owner")}</button>
            <button style={btn} disabled={busy === k} onClick={() => act(k, { action: "actual_agent" })}>{t("pc_b_agent")}</button>
            <button style={btn} disabled={busy === k} onClick={() => setOff(o ? null : { key: k, kind: "rented", term: "0", until: "", ids: g.listings.map((l) => String(l.id)) })}>{t("pc_b_off")}</button>
          </>}
          {c && <>
            <input style={{ ...inp, minWidth: 220, flex: "1 1 220px" }} placeholder={t("pc_note")} value={k in notes ? notes[k] : (c.note || "")} onChange={(e) => setNotes((n) => ({ ...n, [k]: e.target.value }))} />
            {k in notes && <button style={btn} disabled={busy === k} onClick={async () => { await act(k, { action: "note", note: notes[k] }); setNotes((n) => { const x = { ...n }; delete x[k]; return x; }); }}>{t("pc_save")}</button>}
          </>}
          {msg[k] && <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>{msg[k]}</span>}
        </div>
        {o && (
          <div style={{ marginTop: 12, padding: "12px 14px", borderRadius: 10, background: "#F7F9FC", border: "1px solid var(--line)", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <select style={inp} value={o.kind} onChange={(e) => setOff({ ...o, kind: e.target.value })}>
              <option value="rented">{t("pc_k_rented")}</option>
              <option value="sold">{t("pc_k_sold")}</option>
              <option value="off">{t("pc_k_off")}</option>
            </select>
            {o.kind === "rented" && <>
              <select style={inp} value={o.term} onChange={(e) => setOff({ ...o, term: e.target.value })}>
                <option value="0">{t("pc_t_unknown")}</option>
                {[1, 3, 6, 12].map((n) => <option key={n} value={String(n)}>{n} {t("pc_t_months")}</option>)}
                <option value="date">{t("pc_t_date")}</option>
              </select>
              {o.term === "date" && <input type="date" style={inp} value={o.until} onChange={(e) => setOff({ ...o, until: e.target.value })} />}
            </>}
            <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>{t("pc_off_hint")} {o.ids.length}</span>
            <button style={btnGold} disabled={busy === k || !o.ids.length} onClick={() => act(k, { action: "off", kind: o.kind, ids: o.ids, ...(o.kind === "rented" && o.term === "date" ? { until: o.until } : o.kind === "rented" && o.term !== "0" ? { months: Number(o.term) } : {}) })}>{t("pc_off_do")}</button>
            <button style={btn} onClick={() => setOff(null)}>{t("pc_cancel")}</button>
          </div>
        )}
      </div>
    );
  };

  const tabs = [["today", t("pc_tab_today")], ["waiting", t("pc_tab_waiting")], ["answered", t("pc_tab_answered")], ["closed", t("pc_tab_closed")]];
  return (
    <div>
      {!d.sql && <div style={warn}>⚠️ {t("pc_sql")}</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
        {[[t("pc_n_today"), `${d.asked_today} / ${d.limit}`], [t("pc_n_new"), s.contacts_new], [t("pc_n_wait"), s.asked], [t("pc_n_owner"), s.actual_owner], [t("pc_n_agent"), s.actual_agent], [t("pc_n_gone"), (s.gone || 0) + (s.partial || 0)], [t("pc_n_silent"), s.silent], [t("pc_n_parsed"), s.parsed], [t("pc_n_nocontact"), s.listings_no_contact]].map(([a, b]) => (
          <div key={a} style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 14px", minWidth: 110 }}>
            <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{a}</div>
            <b style={{ color: "var(--navy)", fontSize: 18 }}>{b ?? 0}</b>
          </div>
        ))}
      </div>
      {!d.write_now && <div style={warn}>🌙 {t("pc_quiet")} {d.write_hours}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ ...btn, ...(tab === id ? { background: "var(--navy)", borderColor: "var(--navy)", color: "#fff" } : {}) }}>{label} · {lists[id].length}</button>
        ))}
      </div>
      {lists[tab].length === 0 && <p style={{ color: "var(--ink-soft)" }}>{tab === "today" && d.left_today === 0 ? t("pc_done_today") : t("pc_empty")}</p>}
      {lists[tab].slice(0, 200).map(card)}
    </div>
  );
}

const warn = { background: "#FDF4DE", border: "1px solid #E6D3A8", color: "#7a560a", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 14 };
