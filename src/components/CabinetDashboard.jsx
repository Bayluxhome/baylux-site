"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLang } from "@/components/LangContext";

// Дашборд кабинета: метрики, объекты с истекающей актуальностью, обращения и график.
// Данные реальные: просмотры — из listing_views, обращения — из leads (sql/017).
export default function CabinetDashboard({ stats, stale: staleInit, leads, series, objects = [] }) {
  const { t } = useLang();
  const [stale, setStale] = useState(staleInit || []);
  const [busy, setBusy] = useState(null);
  const [tab, setTab] = useState("views");
  const [leadList, setLeadList] = useState(leads || []);
  const [leadBusy, setLeadBusy] = useState(null);
  // «Мои объекты» в состоянии: после «Удалить» строка исчезает, после «Сдана / продана» меняется статус (П.9).
  const [objs, setObjs] = useState(objects || []);
  const onGone = (id) => { setObjs((l) => l.filter((x) => x.id !== id)); setStale((l) => l.filter((x) => x.id !== id)); };
  const onOff = (id) => { setObjs((l) => l.map((x) => (x.id === id ? { ...x, status: "rejected", slug: null } : x))); setStale((l) => l.filter((x) => x.id !== id)); };

  // Статус заявки: new → in_work → done. Право проверяет сервер (/api/lead-status).
  async function setLeadStatus(id, status) {
    setLeadBusy(id);
    try {
      const r = await fetch("/api/lead-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
      const j = await r.json();
      if (j.ok) setLeadList((l) => l.map((x) => (x.id === id ? { ...x, status } : x)));
      else alert(t("cab_err"));
    } catch { alert(t("cab_err")); }
    setLeadBusy(null);
  }
  const NEXT = { new: "in_work", in_work: "done" };

  // «Всё актуально» = продлить публикацию (bump): объявление снова висит 60 дней.
  async function confirmFresh(id) {
    setBusy(id);
    try {
      const r = await fetch("/api/my-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "bump" }),
      });
      const j = await r.json();
      if (j.ok) setStale((s) => s.map((x) => (x.id === id ? { ...x, done: true } : x)));
      else alert(t("cab_err"));
    } catch { alert(t("cab_err")); }
    setBusy(null);
  }

  const pts = series || [];
  const key = tab === "views" ? "views" : "leads";
  const max = Math.max(1, ...pts.map((p) => p[key]));
  const W = 320, H = 110;
  const step = pts.length > 1 ? W / (pts.length - 1) : W;
  const coords = pts.map((p, i) => [i * step, H - (p[key] / max) * (H - 14)]);
  const path = coords.map((c, i) => {
    if (i === 0) return `M${c[0].toFixed(1)},${c[1].toFixed(1)}`;
    const pr = coords[i - 1], cx = (pr[0] + c[0]) / 2;
    return `C${cx.toFixed(1)},${pr[1].toFixed(1)} ${cx.toFixed(1)},${c[1].toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`;
  }).join(" ");

  const CARDS = [
    { k: "active", label: t("cab_m_active"), val: stats.active, note: t("cab_m_active_n") },
    { k: "stale", label: t("cab_m_stale"), val: stats.stale, note: t("cab_m_stale_n"), warn: true },
    { k: "views", label: t("cab_m_views"), val: stats.views, note: t("cab_m_views_n") },
    { k: "leads", label: t("cab_m_leads"), val: stats.leadsNew, note: t("cab_m_leads_n") },
  ];

  return (
    <div className="cab">
      <div className="cab-stats">
        {CARDS.map((c) => (
          <div className="cab-stat" key={c.k}>
            <div className="cab-lb">{c.label}</div>
            <div className="cab-vl">{c.val}</div>
            <div className={"cab-dt" + (c.warn && c.val > 0 ? " warn" : "")}>{c.note}</div>
          </div>
        ))}
      </div>

      <div className="cab-grid">
        <div>
          {/* «Требуют обновления»: если пусто — явное состояние «всё актуально», а не отсутствие блока */}
          {stale.length === 0 && (
            <div className="cab-card">
              <div className="cab-h"><h2>{t("cab_stale_h")}</h2></div>
              <p className="cab-empty">{stats.active > 0 ? t("cab_stale_ok") : t("cab_objects_empty")}</p>
            </div>
          )}
          {stale.length > 0 && (
            <div className="cab-card">
              <div className="cab-h"><h2>{t("cab_stale_h")}</h2></div>
              <p className="cab-sub">{t("cab_stale_p")}</p>
              {stale.map((o) => (
                <div className="cab-upd" key={o.id}>
                  <img className="cab-ph" src={o.photo} alt="" />
                  <div className="cab-in">
                    <div className="cab-nm">{o.title}</div>
                    <div className="cab-ds">{o.sub}</div>
                    <div className={"cab-age" + (o.daysLeft <= 7 ? " soon" : "")}>
                      {o.done ? t("cab_confirmed") : `${t("cab_days_left")}: ${o.daysLeft}`}
                    </div>
                  </div>
                  <div className="cab-acts">
                    <button
                      className={"cab-ok" + (o.done ? " done" : "")}
                      disabled={busy === o.id || o.done}
                      onClick={() => confirmFresh(o.id)}
                    >
                      {busy === o.id ? "…" : o.done ? `✓ ${t("cab_confirmed")}` : `✓ ${t("cab_ok_btn")}`}
                    </button>
                    <Link className="cab-ed" href={`/my/edit/${o.id}`}>{t("cab_edit")}</Link>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* «Мои объекты» — первые шесть с фото, характеристиками, статусом; остальное — в разделе */}
          <div className="cab-card">
            <div className="cab-h"><h2>{t("cab_nav_objects")}</h2><Link className="cab-ed" href="/my/objects">{t("cab_all_objects")} →</Link></div>
            {objs.length === 0 ? (
              <div className="cab-empty-box">
                <p className="cab-empty">{t("cab_objects_empty")}</p>
                <p className="cab-sub">{t("cab_objects_empty_p")}</p>
                <Link className="btn btn-gold" href="/add">＋ {t("cab_nav_add")}</Link>
              </div>
            ) : objs.slice(0, 6).map((o) => (
              <div className="cab-upd" key={o.id}>
                <img className="cab-ph" src={o.photo} alt="" />
                <div className="cab-in">
                  <div className="cab-nm">{o.title}</div>
                  <div className="cab-ds">{o.sub}</div>
                  <span className={"cab-tag" + (o.status === "approved" ? " cab-tag-soft" : "")}>{t("my_" + (o.status || "pending"))}</span>
                </div>
                <div className="cab-acts">
                  {o.slug && <Link className="cab-ed" href={`/property/${o.slug}`}>{t("my_view")}</Link>}
                  <Link className="cab-ed" href={`/my/edit/${o.id}`}>{t("cab_edit")}</Link>
                  <ListingOwnerActions id={o.id} title={o.title} status={o.status} onOff={onOff} onGone={onGone} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="cab-card">
            <div className="cab-h"><h2>{t("cab_leads_h")}</h2><Link className="cab-ed" href="/my/leads">{t("cl_all_leads")} →</Link></div>
            {leadList.length ? leadList.slice(0, 8).map((l) => (
              <div className="cab-lead" key={l.id} style={l.status === "done" ? { opacity: 0.55 } : undefined}>
                <div className="cab-av">{(l.name || "?").slice(0, 1).toUpperCase()}</div>
                <div style={{ minWidth: 0 }}>
                  <div className="cab-nm">{l.name || t("cab_noname")}</div>
                  <div className="cab-ds">
                    {t("lead_t_" + (l.type_key || "other"))}
                    {l.object_title ? <> · {l.listing_slug ? <Link href={`/property/${l.listing_slug}`} style={{ color: "var(--navy)", fontWeight: 600 }}>{l.object_title}</Link> : l.object_title}</> : null}
                  </div>
                  {l.phone && <a className="cab-tel" href={`tel:${l.phone}`}>📞 {l.phone}</a>}
                  {l.comment && <div className="cab-ds" style={{ marginTop: 2, fontStyle: "italic" }}>«{l.comment}»</div>}
                  {l.notify_error && !l.notified_at && <div className="cab-ds" style={{ color: "#9a2b2b" }}>⚠️ {t("lead_not_notified")}</div>}
                </div>
                <div className="cab-rt">
                  <div className="cab-tm">{timeAgo(l.created_at, t)}</div>
                  <span className={"cab-tag" + (l.status === "new" ? "" : " cab-tag-soft")}>{t("lead_s_" + (l.status || "new"))}</span>
                  {NEXT[l.status || "new"] && (
                    <button type="button" className="cab-ed" disabled={leadBusy === l.id} onClick={() => setLeadStatus(l.id, NEXT[l.status || "new"])} style={{ marginTop: 4 }}>
                      {t("lead_next_" + NEXT[l.status || "new"])}
                    </button>
                  )}
                </div>
              </div>
            )) : <p className="cab-empty">{t("cab_leads_empty")}</p>}
          </div>

          <div className="cab-card">
            <div className="cab-h"><h2>{t("cab_an_h")}</h2><span className="cab-per">{t("cab_30d")}</span></div>
            <div className="cab-tabs">
              <button className={tab === "views" ? "on" : ""} onClick={() => setTab("views")}>{t("cab_m_views")}</button>
              <button className={tab === "leads" ? "on" : ""} onClick={() => setTab("leads")}>{t("cab_an_leads")}</button>
            </div>
            <svg className="cab-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
              <defs>
                <linearGradient id="cabg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#01274B" stopOpacity=".16" />
                  <stop offset="100%" stopColor="#01274B" stopOpacity="0" />
                </linearGradient>
              </defs>
              <line x1="0" y1={H} x2={W} y2={H} stroke="#E6E1D6" />
              {path && <>
                <path d={`${path} L${W},${H} L0,${H} Z`} fill="url(#cabg)" />
                <path d={path} fill="none" stroke="#01274B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </>}
            </svg>
            <div className="cab-tot">
              <div><div className="cab-lb">{t("cab_m_views")}</div><div className="cab-vl2">{stats.views}</div></div>
              <div><div className="cab-lb">{t("cab_an_leads")}</div><div className="cab-vl2">{stats.leadsTotal}</div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function timeAgo(iso, t) {
  if (!iso) return "";
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return t("cab_now");
  if (min < 60) return `${min} ${t("cab_min")}`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ${t("cab_hour")}`;
  return `${Math.floor(h / 24)} ${t("cab_day")}`;
}

// ───────── П.9 (T-20261129-06): «Сдана / продана» и «Удалить» прямо на карточке объекта ─────────
// Используется здесь и на странице /my/edit/<id>. Подтверждение своим окном (не window.confirm:
// в установленном приложении на iPhone системное окно выглядит плохо).
// «Сдана / продана» снимает с публикации (объявление НЕ удаляется), «Удалить» идёт через /api/my-listing.
const LO_BTN = { borderRadius: 9, padding: "9px 14px", fontSize: 13, fontWeight: 600, fontFamily: "inherit", cursor: "pointer", background: "#fff" };
const LO_OFF = { ...LO_BTN, border: "1px solid var(--gold, #C9A24B)", color: "var(--navy, #01274B)" };
const LO_DEL = { ...LO_BTN, border: "1px solid #e3b9b9", color: "#9a2b2b" };
const LO_BACK = { position: "fixed", inset: 0, zIndex: 1000, background: "rgba(1,39,75,.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px 16px calc(16px + env(safe-area-inset-bottom))" };
const LO_BOX = { background: "#fff", borderRadius: 14, padding: 20, width: "100%", maxWidth: 400, maxHeight: "100%", overflowY: "auto", boxSizing: "border-box", boxShadow: "0 12px 40px rgba(0,0,0,.25)" };
const LO_LBL = { fontSize: 13, fontWeight: 600, color: "var(--navy, #01274B)", marginBottom: 6 };
const LO_ROW = { display: "flex", gap: 6, flexWrap: "wrap" };
const loChip = (on) => ({ ...LO_BTN, padding: "8px 12px", border: "1px solid " + (on ? "var(--navy, #01274B)" : "var(--line, #E6E1D6)"), background: on ? "var(--navy, #01274B)" : "#fff", color: on ? "#fff" : "var(--navy, #01274B)" });
// «Завтра» по времени Грузии (UTC+4): самая ранняя дата «сдана до».
const loMinDay = () => new Date(Date.now() + 28 * 3600e3).toISOString().slice(0, 10);
const loDmy = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ""; };

export function ListingOwnerActions({ id, title, status, deal, page = false, onOff, onGone }) {
  const { t } = useLang();
  const [dlg, setDlg] = useState(null); // "off" | "del"
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [isOff, setIsOff] = useState(status === "rejected");
  const [gone, setGone] = useState(false);
  // «Сдана / продана»: что случилось и, для аренды, до какой даты (как спрашивает бот).
  const kind0 = deal === "sale" ? "sold" : deal ? "rented" : null;
  const [kind, setKind] = useState(kind0);   // "rented" | "sold"
  const [term, setTerm] = useState(null);    // 1 | 3 | 6 | 12 месяцев, "date" — своя дата, 0 — не знаю
  const [until, setUntil] = useState("");
  const [freeFrom, setFreeFrom] = useState("");

  useEffect(() => {
    if (!dlg) return;
    const onKey = (e) => { if (e.key === "Escape" && !busy) setDlg(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dlg, busy]);

  const open = (what) => { setErr(""); setKind(kind0); setTerm(null); setUntil(""); setDlg(what); };
  const ready = dlg === "del" || kind === "sold" || (kind === "rented" && term !== null && (term !== "date" || (until && until >= loMinDay())));

  async function run() {
    if (!ready) return;
    const action = dlg === "del" ? "delete" : "off";
    const payload = { id, action };
    if (action === "off") {
      payload.kind = kind;
      if (kind === "rented" && typeof term === "number" && term > 0) payload.months = term;
      if (kind === "rented" && term === "date") payload.until = until;
    }
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/my-listing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const j = await r.json();
      if (j.ok) {
        setDlg(null);
        if (action === "delete") { setGone(true); if (onGone) onGone(id); if (page) window.location.href = "/my/objects"; }
        else { setIsOff(true); setFreeFrom(j.available_from || ""); if (onOff) onOff(id); }
      } else setErr(j.error === "date" ? t("lo_date_bad") : t("cab_err"));
    } catch { setErr(t("my_neterr")); }
    setBusy(false);
  }

  if (gone) return null;
  return (
    <>
      {isOff
        ? (page ? <span style={{ fontSize: 13, color: "var(--ink-soft, #5b6470)", alignSelf: "center" }}>✓ {t("lo_off_done")}{freeFrom ? ` · ${t("lo_free_from")} ${loDmy(freeFrom)}` : ""}</span> : null)
        : <button type="button" style={LO_OFF} onClick={() => open("off")}>{t("lo_off_btn")}</button>}
      <button type="button" style={LO_DEL} onClick={() => open("del")}>{t("lo_del_btn")}</button>
      {dlg && (
        <div style={LO_BACK} role="dialog" aria-modal="true" onClick={(e) => { if (e.target === e.currentTarget && !busy) setDlg(null); }}>
          <div style={LO_BOX}>
            <h3 style={{ color: "var(--navy, #01274B)", margin: "0 0 8px", fontSize: 18 }}>{t(dlg === "del" ? "lo_del_h" : "lo_off_h")}</h3>
            {title ? <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div> : null}
            <p style={{ color: "var(--ink-soft, #5b6470)", fontSize: 14, lineHeight: 1.5, margin: "0 0 14px" }}>{t(dlg === "del" ? "lo_del_p" : "lo_off_p")}</p>
            {dlg === "off" && (
              <div style={{ marginBottom: 14 }}>
                <div style={LO_LBL}>{t("lo_kind_q")}</div>
                <div style={LO_ROW}>
                  {["rented", "sold"].map((k) => (
                    <button key={k} type="button" aria-pressed={kind === k} style={loChip(kind === k)} disabled={busy} onClick={() => setKind(k)}>{t("lo_" + k)}</button>
                  ))}
                </div>
                {kind === "rented" && (
                  <>
                    <div style={{ ...LO_LBL, marginTop: 12 }}>{t("lo_until_q")}</div>
                    <div style={LO_ROW}>
                      {[1, 3, 6, 12].map((n) => (
                        <button key={n} type="button" aria-pressed={term === n} style={loChip(term === n)} disabled={busy} onClick={() => setTerm(n)}>{t("lo_m" + n)}</button>
                      ))}
                      <button type="button" aria-pressed={term === "date"} style={loChip(term === "date")} disabled={busy} onClick={() => setTerm("date")}>{t("lo_own_date")}</button>
                      <button type="button" aria-pressed={term === 0} style={loChip(term === 0)} disabled={busy} onClick={() => setTerm(0)}>{t("lo_dunno")}</button>
                    </div>
                    {term === "date" && (
                      <input type="date" aria-label={t("lo_until_q")} min={loMinDay()} value={until} disabled={busy} onChange={(e) => setUntil(e.target.value)}
                        style={{ marginTop: 8, width: "100%", boxSizing: "border-box", fontSize: 16, fontFamily: "inherit", padding: "9px 10px", border: "1px solid var(--line, #E6E1D6)", borderRadius: 9 }} />
                    )}
                    {term !== null && term !== 0 && <p style={{ color: "var(--ink-soft, #5b6470)", fontSize: 13, lineHeight: 1.45, margin: "8px 0 0" }}>{t("lo_until_hint")}</p>}
                  </>
                )}
              </div>
            )}
            {err ? <div style={{ color: "#9a2b2b", fontSize: 13, marginBottom: 10 }}>{err}</div> : null}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" style={{ ...LO_BTN, border: "1px solid var(--line, #E6E1D6)", color: "var(--navy, #01274B)" }} disabled={busy} onClick={() => setDlg(null)}>{t("lo_cancel")}</button>
              <button type="button" disabled={busy || !ready} onClick={run}
                style={{ ...LO_BTN, border: 0, color: "#fff", background: dlg === "del" ? "#9a2b2b" : "var(--navy, #01274B)", opacity: busy || !ready ? 0.5 : 1 }}>
                {busy ? "…" : t(dlg === "del" ? "lo_del_do" : "lo_off_do")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
