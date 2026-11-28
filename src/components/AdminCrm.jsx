"use client";
// CRM (T-20261128-02, часть Б): общий список + форма для собственников, объектов и показов.
// Поля берутся из описания сущности (lib/crm.js), все тексты — из словаря (RU/EN/KA).
// Сохранение — /api/admin/crm (право проверяет сервер). Удаления нет.
import { useMemo, useState } from "react";
import { useLang } from "@/components/LangContext";
import { CRM } from "@/lib/crm";

const LOCALE = { ru: "ru-RU", en: "en-GB", ka: "ka-GE" };
const STATUS_COLOR = { free: "#1a7f37", showing: "#96690c", rented: "#1F5C99", sold: "#4a5b70" };
const pad = (n) => String(n).padStart(2, "0");
// ISO → значение для <input type="datetime-local"> во времени браузера.
const toLocalInput = (iso) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export default function AdminCrm({ entity, rows: initial, refs = {}, sqlReady = true }) {
  const { t, lang } = useLang();
  const def = CRM[entity];
  const [rows, setRows] = useState(initial || []);
  const [q, setQ] = useState("");
  const [flt, setFlt] = useState("any");
  const [edit, setEdit] = useState(null);   // null | "new" | id
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [needSql, setNeedSql] = useState(!sqlReady);

  const refLabel = (ref, id) => (refs[ref] || []).find((x) => x.id === id)?.label || "";
  const fltField = def.filter ? def.fields.find((f) => f.key === def.filter) : null;

  const show = (f, v) => {
    if (v == null || v === "") return "";
    if (f.type === "bool") return v ? t("crm_yes") : t("crm_no");
    if (f.type === "enum") return ["currency", "lang"].includes(f.key) ? String(v).toUpperCase() : t(`crm_o_${f.key}_${v}`);
    if (f.type === "ref") return refLabel(f.ref, v);
    if (f.type === "date") { try { return new Date(v + "T00:00:00").toLocaleDateString(LOCALE[lang] || "ru-RU"); } catch { return v; } }
    if (f.type === "datetime") { try { return new Date(v).toLocaleString(LOCALE[lang] || "ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return v; } }
    return String(v);
  };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) =>
      (flt === "any" || !fltField ? true : r[fltField.key] === flt) &&
      (!s ? true : def.fields.some((f) => String(show(f, r[f.key]) || "").toLowerCase().includes(s)))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, flt, lang]);

  function open(row) {
    const init = {};
    def.fields.forEach((f) => {
      const v = row ? row[f.key] : f.def;
      init[f.key] = f.type === "bool" ? !!v : f.type === "datetime" && v ? toLocalInput(v) : v == null ? "" : String(v);
    });
    setForm(init); setErr(""); setEdit(row ? row.id : "new");
  }

  async function save() {
    setBusy(true); setErr("");
    const data = { ...form };
    def.fields.forEach((f) => { if (f.type === "datetime" && data[f.key]) { const d = new Date(data[f.key]); data[f.key] = Number.isNaN(d.getTime()) ? data[f.key] : d.toISOString(); } });
    try {
      const r = await fetch("/api/admin/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ entity, id: edit === "new" ? undefined : edit, data }) });
      const j = await r.json().catch(() => ({}));
      if (j.ok && j.row) {
        setRows((rs) => (edit === "new" ? [j.row, ...rs] : rs.map((x) => (x.id === j.row.id ? j.row : x))));
        setEdit(null);
      } else if (j.error === "sql_needed") { setNeedSql(true); setErr(t("crm_sql")); }
      else if (j.error === "bad_field") setErr(`${t("crm_bad_field")}: ${t("crm_f_" + j.field)}`);
      else setErr(t("al_err"));
    } catch { setErr(t("al_err")); }
    setBusy(false);
  }

  const inp = { padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line)", background: "#fff", fontSize: 14, color: "var(--navy)", fontFamily: "inherit", width: "100%" };
  const lab = { fontSize: 12, color: "var(--ink-soft)", fontWeight: 600, display: "grid", gap: 4 };
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const field = (f) => {
    const label = t("crm_f_" + f.key) + (f.req ? " *" : "");
    const v = form[f.key];
    if (f.type === "bool") return <label key={f.key} style={{ ...lab, display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "var(--navy)" }}><input type="checkbox" checked={!!v} onChange={(e) => set(f.key, e.target.checked)} /> {label}</label>;
    if (f.type === "enum") return (
      <label key={f.key} style={lab}>{label}
        <select style={inp} value={v} onChange={(e) => set(f.key, e.target.value)}>
          {!f.keep && <option value="">—</option>}
          {f.opts.map((o) => <option key={o} value={o}>{show(f, o)}</option>)}
        </select>
      </label>
    );
    if (f.type === "ref") return (
      <label key={f.key} style={lab}>{label}
        <select style={inp} value={v} onChange={(e) => set(f.key, e.target.value)}>
          <option value="">—</option>
          {(refs[f.ref] || []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </label>
    );
    if (f.type === "long") return <label key={f.key} style={{ ...lab, gridColumn: "1 / -1" }}>{label}<textarea rows={3} maxLength={f.max} style={{ ...inp, resize: "vertical" }} value={v} onChange={(e) => set(f.key, e.target.value)} /></label>;
    const type = f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : "text";
    return <label key={f.key} style={lab}>{label}<input type={type} inputMode={f.type === "num" ? "decimal" : undefined} maxLength={f.max} style={inp} value={v} onChange={(e) => set(f.key, e.target.value)} /></label>;
  };

  const formBox = (
    <div style={{ background: "#fff", border: "1px solid var(--gold)", borderRadius: 10, padding: 14, display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>{def.fields.map(field)}</div>
      {err && <div style={{ color: "#9a2b2b", fontSize: 13 }}>{err}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn btn-gold" disabled={busy} style={{ padding: "8px 14px", fontSize: 14 }} onClick={save}>{t("al_save")}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} style={{ padding: "8px 14px", fontSize: 14 }} onClick={() => setEdit(null)}>{t("crm_cancel")}</button>
      </div>
    </div>
  );

  return (
    <div>
      {needSql && <div style={{ background: "#FDF4DE", border: "1px solid #E6D3A8", color: "#7a560a", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 14 }}>⚠️ {t("crm_sql")}</div>}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 16 }}>
        <button type="button" className="btn btn-navy" disabled={needSql || edit === "new"} style={{ padding: "9px 14px", fontSize: 14 }} onClick={() => open(null)}>+ {t("crm_add_" + entity)}</button>
        <label style={{ ...lab, minWidth: 220 }}>{t("crm_search")}<input style={inp} value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {fltField && (
          <label style={lab}>{t("crm_f_" + fltField.key)}
            <select style={inp} value={flt} onChange={(e) => setFlt(e.target.value)}>
              <option value="any">{t("al_any")}</option>
              {fltField.opts.map((o) => <option key={o} value={o}>{show(fltField, o)} · {rows.filter((r) => r[fltField.key] === o).length}</option>)}
            </select>
          </label>
        )}
        <span style={{ color: "var(--ink-soft)", fontSize: 13, paddingBottom: 9 }}>{t("al_total")} {rows.length} · {t("al_shown")} {shown.length}</span>
      </div>

      {edit === "new" && <div style={{ marginBottom: 14 }}>{formBox}</div>}

      {shown.length === 0 ? <p style={{ color: "var(--ink-soft)" }}>{t("crm_empty")}</p> : (
        <div style={{ display: "grid", gap: 10 }}>
          {shown.map((r) => edit === r.id ? <div key={r.id}>{formBox}</div> : (
            <div key={r.id} style={{ background: "#fff", border: "1px solid var(--line)", borderLeft: `5px solid ${STATUS_COLOR[r.status] || "var(--gold)"}`, borderRadius: 10, padding: "12px 14px", display: "grid", gap: 6 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <b style={{ color: "var(--navy)" }}>{show(def.fields.find((f) => f.key === def.title), r[def.title]) || "—"}</b>
                {entity === "owners" && r.commission_written && <span className="cab-tag cab-tag-soft" style={{ margin: 0 }}>✓ {t("crm_f_commission_written")}</span>}
                {entity === "objects" && r.status && <span className="cab-tag cab-tag-soft" style={{ margin: 0 }}>{t("crm_o_status_" + r.status)}</span>}
                {entity === "objects" && r.vykladka && <span className="cab-tag cab-tag-soft" style={{ margin: 0 }}>{t("crm_f_vykladka")}: {t("crm_o_vykladka_" + r.vykladka)}</span>}
                <button type="button" className="btn btn-ghost" style={{ marginLeft: "auto", padding: "6px 12px", fontSize: 13 }} onClick={() => open(r)}>{t("crm_edit")}</button>
              </div>
              <div style={{ fontSize: 13, color: "var(--ink)", display: "flex", gap: "4px 16px", flexWrap: "wrap" }}>
                {def.fields.filter((f) => f.key !== def.title && f.type !== "long" && !f.key.startsWith("url_") && !(f.type === "bool" && !r[f.key]) && show(f, r[f.key])).map((f) => (
                  <span key={f.key}><span style={{ color: "var(--ink-soft)" }}>{t("crm_f_" + f.key)}:</span> {show(f, r[f.key])}</span>
                ))}
                {["url_myhome", "url_korter"].filter((k) => /^https?:\/\//.test(r[k] || "")).map((k) => <a key={k} href={r[k]} target="_blank" rel="noopener noreferrer" style={{ color: "var(--navy)", fontWeight: 600 }}>{t("crm_f_" + k)} ↗</a>)}
              </div>
              {def.fields.filter((f) => f.type === "long" && r[f.key]).map((f) => <div key={f.key} style={{ fontSize: 14, color: "var(--ink)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r[f.key]}</div>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
