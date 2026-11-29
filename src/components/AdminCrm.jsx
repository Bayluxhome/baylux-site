"use client";
// CRM (T-20261128-02, часть Б): общий список + форма для собственников, объектов и показов.
// Поля берутся из описания сущности (lib/crm.js), все тексты — из словаря (RU/EN/KA).
// Сохранение — /api/admin/crm (право проверяет сервер). Удаления нет.
// Объекты (T-20261129-16): кнопка «На сайт», «Выложить отмеченные», фото пачкой или по ссылке myhome / korter.
import { useMemo, useState } from "react";
import { useLang } from "@/components/LangContext";
import { CRM } from "@/lib/crm";
import { compressImage } from "@/lib/imageCompress";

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
  const [sel, setSel] = useState([]);   // отмеченные объекты для «Выложить отмеченные»
  const [pub, setPub] = useState({});   // id объекта → { busy | ok | err, url }
  const [bulk, setBulk] = useState(false);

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

  // ── Выкладка на сайт и фото (только объекты, T-20261129-16) ──
  const isObj = entity === "objects";
  const REASONS = ["not_confirmed", "no_photos", "wm", "photo_check", "bad_photos", "no_price", "no_address", "no_deal", "status", "dup", "sql_needed", "currency", "limit", "forbidden", "bad_text", "full", "type"];
  const why = (r) => t("crm_r_" + (REASONS.includes(r) ? r : "error"));
  const mergeRow = (row) => { if (row && row.id) setRows((rs) => rs.map((x) => (x.id === row.id ? { ...x, ...row } : x))); };
  const note = (id, v) => setPub((p) => ({ ...p, [id]: v }));
  const photosOf = (r) => (Array.isArray(r.photos) ? r.photos : []).filter((p) => p && p.url);
  const fresh = (r) => { const ts = Date.parse(r.confirmed_at || ""); return Number.isFinite(ts) && Date.now() - ts <= 7 * 864e5; };
  const postJson = async (url, body) => { const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return r.json().catch(() => ({})); };

  async function publishOne(id) {
    note(id, { busy: t("crm_pub_busy") });
    try {
      const j = await postJson("/api/admin/crm/publish", { crm_id: id });
      const x = j.results && j.results[0];
      if (x && x.ok) { mergeRow(x.row); note(id, { ok: t(x.mode === "updated" ? "crm_pub_updated" : "crm_pub_ok"), url: x.url }); return true; }
      if (x && x.object) mergeRow({ id, photo_note: x.object.photo_note || null });
      note(id, { err: why(x ? x.reason : j.error) });
    } catch { note(id, { err: t("crm_r_error") }); }
    return false;
  }
  async function publishMany() {
    setBulk(true);
    for (const id of sel) await publishOne(id);
    setSel([]); setBulk(false);
  }
  async function addPhotos(id, fileList) {
    const files = [...(fileList || [])].filter((f) => !f.type || f.type.startsWith("image/")).slice(0, 15);
    if (!files.length) return;
    let done = 0, last = "error";
    for (const f of files) {
      note(id, { busy: `${t("crm_ph_busy")} ${done + 1}/${files.length}` });
      try {
        const blob = await compressImage(f, { maxDim: 1920, targetKB: 900 });
        const fd = new FormData();
        fd.append("crm_id", id); fd.append("photo", blob, "photo.jpg");
        const r = await fetch("/api/admin/crm/photos", { method: "POST", body: fd });
        const j = await r.json().catch(() => ({}));
        if (j.ok) { mergeRow({ id, photos: j.photos, photo_note: null }); done++; }
        else { last = j.error || "error"; if (["full", "sql_needed", "forbidden"].includes(last)) break; }
      } catch { last = "error"; }
    }
    note(id, done ? { ok: `${t("crm_ph")}: +${done}` } : { err: why(last) });
  }
  async function fetchPhotos(id) {
    note(id, { busy: t("crm_ph_busy") });
    try {
      const j = await postJson("/api/admin/crm/photos", { crm_id: id, fetch: true });
      if (j.ok) { mergeRow({ id, photos: j.photos, photo_note: null }); note(id, { ok: `${t("crm_ph")}: +${j.added}` }); }
      else note(id, { err: why(j.error === "sql_needed" || j.error === "forbidden" ? j.error : "no_photos") });
    } catch { note(id, { err: t("crm_r_error") }); }
  }
  async function confirmNow(id) {
    try {
      const j = await postJson("/api/admin/crm", { entity: "objects", id, data: { confirmed_at: new Date().toISOString() } });
      if (j.ok && j.row) { mergeRow(j.row); if (!j.row.confirmed_at) note(id, { err: why("sql_needed") }); }
      else note(id, { err: t("crm_r_error") });
    } catch { note(id, { err: t("crm_r_error") }); }
  }
  const dropProps = (r) => (isObj ? {
    onDragOver: (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); },
    onDrop: (e) => { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); addPhotos(r.id, [...e.dataTransfer.files]); } },
  } : {});
  const sbtn = { padding: "6px 12px", fontSize: 13 };
  const objBox = (r) => {
    const ph = photosOf(r), st = pub[r.id] || {}, busy = !!st.busy || bulk;
    const hasLink = /^https:\/\//.test(r.url_myhome || "") || /^https:\/\//.test(r.url_korter || "");
    return (
      <div style={{ borderTop: "1px dashed var(--line)", paddingTop: 8, display: "grid", gap: 8 }}>
        {ph.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {ph.slice(0, 15).map((p) => <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer"><img src={p.thumb || p.url} alt="" loading="lazy" style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)", display: "block" }} /></a>)}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
          <span style={{ color: r.photo_note === "wm" ? "#9a2b2b" : "var(--ink-soft)" }}>{t("crm_ph")}: {ph.length}{r.photo_note === "wm" ? ` · ${t("crm_ph_wm")}` : ""}</span>
          <label className="btn btn-ghost" style={{ ...sbtn, cursor: "pointer" }}>{t("crm_ph_add")}
            <input type="file" accept="image/*" multiple hidden disabled={busy} onChange={(e) => { const fl = [...e.target.files]; e.target.value = ""; addPhotos(r.id, fl); }} />
          </label>
          {hasLink && ph.length < 15 && <button type="button" className="btn btn-ghost" disabled={busy} style={sbtn} onClick={() => fetchPhotos(r.id)}>{t("crm_ph_fetch")}</button>}
          {fresh(r)
            ? <span className="cab-tag cab-tag-soft" style={{ margin: 0 }}>✓ {t("crm_confirmed")}</span>
            : <button type="button" className="btn btn-ghost" disabled={busy} style={sbtn} onClick={() => confirmNow(r.id)}>{t("crm_confirm_now")}</button>}
          <button type="button" className="btn btn-gold" disabled={busy} style={sbtn} onClick={() => publishOne(r.id)}>{t(r.listing_id ? "crm_pub_upd" : "crm_pub_btn")}</button>
        </div>
        {(st.busy || st.ok || st.err) && (
          <div style={{ fontSize: 13, color: st.err ? "#9a2b2b" : st.ok ? "#1a7f37" : "var(--ink-soft)" }}>
            {st.busy || st.ok || st.err}
            {st.url && <> · <a href={st.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--navy)", fontWeight: 600 }}>{t("crm_pub_open")} ↗</a></>}
          </div>
        )}
        <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>{t("crm_ph_drop")}</div>
      </div>
    );
  };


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
        {isObj && <button type="button" className="btn btn-gold" disabled={bulk || !sel.length} style={{ padding: "9px 14px", fontSize: 14 }} onClick={publishMany}>{t("crm_pub_bulk")}{sel.length ? ` (${sel.length})` : ""}</button>}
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

      {isObj && <p style={{ color: "var(--ink-soft)", fontSize: 13, margin: "0 0 14px" }}>{t("crm_pub_hint")}</p>}
      {edit === "new" && <div style={{ marginBottom: 14 }}>{formBox}</div>}

      {shown.length === 0 ? <p style={{ color: "var(--ink-soft)" }}>{t("crm_empty")}</p> : (
        <div style={{ display: "grid", gap: 10 }}>
          {shown.map((r) => edit === r.id ? <div key={r.id}>{formBox}</div> : (
            <div key={r.id} style={{ background: "#fff", border: "1px solid var(--line)", borderLeft: `5px solid ${STATUS_COLOR[r.status] || "var(--gold)"}`, borderRadius: 10, padding: "12px 14px", display: "grid", gap: 6 }} {...dropProps(r)}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                {isObj && <input type="checkbox" aria-label={t("crm_pub_bulk")} checked={sel.includes(r.id)} disabled={bulk} onChange={(e) => setSel((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} />}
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
              {isObj && objBox(r)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
