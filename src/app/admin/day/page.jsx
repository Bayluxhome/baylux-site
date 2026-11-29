import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySession, isAdmin, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { tbilisiDay, dayStartMs } from "@/lib/ical";
import AdminCalendar from "@/components/AdminCalendar";
import { loadFreeingListings } from "@/lib/calendarData";

export const dynamic = "force-dynamic";
export const metadata = { title: "Мой день — Админ", robots: { index: false, follow: false } };

// «Мой день» (T-20261128-04): одна страница на утро — календарь, заявки, показы, объекты.
// Доступ — любой сотрудник админки; каждый блок показывается только при своём праве (leads / crm).
// Время везде — Батуми (Asia/Tbilisi).
const safe = async (fn, def) => { try { return await fn(); } catch { return def; } };

export default async function AdminDayPage() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) redirect("/my");
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const loc = lang === "ka" ? "ka-GE" : lang === "en" ? "en-GB" : "ru-RU";
  const canLeads = can(session, "leads"), canCrm = can(session, "crm");

  const today = tbilisiDay(0), tomorrow = tbilisiDay(1), in14 = tbilisiDay(14);
  const from = new Date(dayStartMs(today)).toISOString(), to = new Date(dayStartMs(tbilisiDay(2))).toISOString();
  const time = (ms) => new Date(ms).toLocaleTimeString(loc, { timeZone: "Asia/Tbilisi", hour: "2-digit", minute: "2-digit" });
  const dateShort = (d) => new Date(d + "T00:00:00Z").toLocaleDateString(loc, { timeZone: "UTC", day: "2-digit", month: "2-digit" });
  const dateLong = (d) => new Date(d + "T00:00:00Z").toLocaleDateString(loc, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
  const dayOf = (iso) => new Date(new Date(iso).getTime() + 4 * 3600e3).toISOString().slice(0, 10);

  // Блок «Сегодня и завтра» — из общего календаря (/admin/calendar, T-20261128-05): свои события и задачи,
  // показы, освобождение квартир, заявки со сроком и Google bayluxhome в одном списке.
  const [leads, showings, freeingCrm, publish, freeingOwn] = await Promise.all([
    canLeads && supa ? safe(async () => (await supa.from("leads").select("*").in("status", ["new", "in_work"]).order("created_at", { ascending: false }).limit(200)).data || [], []) : [],
    canCrm && supa ? safe(async () => (await supa.from("crm_showings").select("*").gte("show_at", from).lt("show_at", to).order("show_at")).data || [], []) : [],
    canCrm && supa ? safe(async () => (await supa.from("crm_objects").select("id, address, rooms, price, currency, status, svobodna_s").gte("svobodna_s", today).lte("svobodna_s", in14).order("svobodna_s")).data || [], []) : [],
    canCrm && supa ? safe(async () => (await supa.from("crm_objects").select("id, address, rooms, price, currency, vykladka, updated_at").in("vykladka", ["ready", "remove", "update"]).order("updated_at", { ascending: false }).limit(100)).data || [], []) : [],
    // Объявления собственников «сдана до даты» (listings.available_from), как в слое календаря (T-20261129-09 п. 3).
    canCrm ? safe(() => loadFreeingListings(today, tbilisiDay(15)), []) : [],
  ]);
  const freeing = [...freeingCrm, ...freeingOwn.map((l) => ({ id: l.id, listing: true, address: l.title, svobodna_s: l.date }))].sort((a, b) => String(a.svobodna_s).localeCompare(String(b.svobodna_s)));

  // Подписи для показов: адрес объекта и имя клиента.
  const objIds = [...new Set(showings.map((s) => s.object_id).filter(Boolean))];
  const cliIds = [...new Set(showings.map((s) => s.client_id).filter(Boolean))];
  const objBy = {}, cliBy = {};
  if (supa && objIds.length) (await safe(async () => (await supa.from("crm_objects").select("id, address").in("id", objIds)).data || [], [])).forEach((o) => { objBy[o.id] = o.address; });
  if (supa && cliIds.length) (await safe(async () => (await supa.from("clients").select("id, name").in("id", cliIds)).data || [], [])).forEach((c) => { cliBy[c.id] = c.name; });

  const newLeads = leads.filter((l) => (l.status || "new") === "new");
  const workLeads = leads.filter((l) => l.status === "in_work");
  const daysIn = (l) => Math.max(0, Math.floor((Date.now() - new Date(l.handled_at || l.created_at).getTime()) / 864e5));
  const objLine = (o) => [o.address, o.rooms, o.price ? `${o.price} ${o.currency || ""}`.trim() : ""].filter(Boolean).join(" · ");

  const card = { background: "#fff", border: "1px solid var(--line)", borderRadius: 12, padding: "16px 18px" };
  const h2 = { color: "var(--navy)", fontSize: 17, margin: 0 };
  const head = { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, marginBottom: 10, flexWrap: "wrap" };
  const row = { display: "flex", gap: 10, padding: "7px 0", borderTop: "1px solid var(--line)", fontSize: 14, alignItems: "baseline" };
  const tm = { flex: "none", minWidth: 52, fontWeight: 700, color: "var(--navy)" };
  const soft = { color: "var(--ink-soft)", fontSize: 13 };
  const more = { fontSize: 13, fontWeight: 600, color: "var(--gold-dk,#96690c)", whiteSpace: "nowrap" };
  const sub = { fontSize: 12, fontWeight: 800, letterSpacing: ".08em", color: "var(--gold-dk,#96690c)", margin: "10px 0 2px", textTransform: "uppercase" };
  const pill = (bg, fg) => ({ background: bg, color: fg, fontWeight: 700, fontSize: 12, padding: "2px 9px", borderRadius: 999, whiteSpace: "nowrap" });
  const Empty = ({ children }) => <p style={{ ...soft, margin: "4px 0 0" }}>{children}</p>;

  const leadRow = (l, extra) => (
    <div key={l.id} style={row}>
      <span style={tm}>{dateShort(dayOf(l.created_at))}</span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <b>{l.name || "—"}</b>{l.object_title ? <span style={soft}> · {l.object_title}</span> : l.type ? <span style={soft}> · {l.type}</span> : null}
        {l.staff_note ? <div style={soft}>{String(l.staff_note).slice(0, 140)}</div> : null}
      </span>
      {l.manager ? <span style={soft}>{t("al_who_" + l.manager)}</span> : null}
      {extra}
    </div>
  );

  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("adm_my_day")}</h1>
      <p style={{ ...soft, fontSize: 15, margin: "6px 0 16px" }}>{dateLong(today)} · {t("day_tz")}</p>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
        {canLeads && <Link className="btn btn-navy" href="/admin/leads">{t("adm_leads")}{newLeads.length ? ` · ${newLeads.length}` : ""}</Link>}
        {canCrm && <Link className="btn btn-ghost" href="/admin/crm/owners">{t("adm_crm")}: {t("adm_owners")}</Link>}
        {canCrm && <Link className="btn btn-ghost" href="/admin/crm/objects">{t("adm_crm")}: {t("adm_tab_crm_objects")}</Link>}
        {canCrm && <Link className="btn btn-ghost" href="/admin/crm/showings">{t("adm_crm")}: {t("adm_showings")}</Link>}
        <Link className="btn btn-ghost" href="/my/clients">{t("adm_clients")}</Link>
      </div>

      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))", alignItems: "start" }}>
        <section style={card}>
          <div style={head}><h2 style={h2}>📅 {t("day_cal_h")}: {t("cal_today_h").toLowerCase()}</h2></div>
          <AdminCalendar compact />
        </section>

        {canLeads && <section style={card}>
          <div style={head}><h2 style={h2}>✉ {t("day_leads_h")}</h2><Link style={more} href="/admin/leads">{t("day_all")} →</Link></div>
          <div style={sub}>{t("lead_s_new")} · {newLeads.length}</div>
          {newLeads.length === 0 ? <Empty>{t("day_leads_new_empty")}</Empty> : newLeads.slice(0, 10).map((l) => leadRow(l, <span style={pill("#fdf3d7", "#96690c")}>{t("lead_s_new")}</span>))}
          <div style={sub}>{t("lead_s_in_work")} · {workLeads.length}</div>
          {workLeads.length === 0 ? <Empty>{t("day_leads_work_empty")}</Empty> : workLeads.slice(0, 10).map((l) => leadRow(l, <span style={pill(daysIn(l) >= 3 ? "#fde2e2" : "#e6eefb", daysIn(l) >= 3 ? "#b42318" : "#1d3a6b")}>{t("day_in_work_days").replace("{n}", daysIn(l))}</span>))}
        </section>}

        {canCrm && <section style={card}>
          <div style={head}><h2 style={h2}>🔑 {t("day_show_h")}</h2><Link style={more} href="/admin/crm/showings">{t("day_all")} →</Link></div>
          {[today, tomorrow].map((d, i) => {
            const list = showings.filter((s) => dayOf(s.show_at) === d);
            return (
              <div key={d}>
                <div style={sub}>{t(i ? "day_tomorrow" : "day_today")} · {dateShort(d)}</div>
                {list.length === 0 ? <Empty>{t("day_show_empty")}</Empty> : list.map((s) => (
                  <div key={s.id} style={row}>
                    <span style={tm}>{time(new Date(s.show_at).getTime())}</span>
                    <span style={{ minWidth: 0, flex: 1 }}><b>{objBy[s.object_id] || "—"}</b>{cliBy[s.client_id] ? <span style={soft}> · {cliBy[s.client_id]}</span> : null}</span>
                    {s.who ? <span style={soft}>{t("crm_o_who_" + s.who)}</span> : null}
                  </div>
                ))}
              </div>
            );
          })}
        </section>}

        {canCrm && <section style={card}>
          <div style={head}><h2 style={h2}>🏠 {t("day_obj_h")}</h2><Link style={more} href="/admin/crm/objects">{t("day_all")} →</Link></div>
          <div style={sub}>{t("day_free_h")} · {freeing.length}</div>
          {freeing.length === 0 ? <Empty>{t("day_free_empty")}</Empty> : freeing.map((o) => (
            <div key={o.id} style={row}>
              <span style={tm}>{dateShort(o.svobodna_s)}</span>
              <span style={{ minWidth: 0, flex: 1 }}><b>{objLine(o)}</b></span>
              {o.listing ? <span style={soft}>{t("cal_free_owner_s")}</span> : o.status ? <span style={soft}>{t("crm_o_status_" + o.status)}</span> : null}
            </div>
          ))}
          <div style={sub}>{t("day_publish_h")} · {publish.length}</div>
          {publish.length === 0 ? <Empty>{t("day_publish_empty")}</Empty> : publish.map((o) => (
            <div key={o.id} style={row}>
              <span style={{ minWidth: 0, flex: 1 }}><b>{objLine(o)}</b></span>
              <span style={pill(o.vykladka === "remove" ? "#fde2e2" : o.vykladka === "update" ? "#e6eefb" : "#e3f5e6", o.vykladka === "remove" ? "#b42318" : o.vykladka === "update" ? "#1d3a6b" : "#1a7a34")}>{t("crm_o_vykladka_" + o.vykladka)}</span>
            </div>
          ))}
        </section>}
      </div>
    </div>
  );
}
