import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { verifySession, can } from "@/lib/session";
import { supa, fetchAll } from "@/lib/supabase";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { CRM } from "@/lib/crm";
import AdminCrm from "@/components/AdminCrm";

export const dynamic = "force-dynamic";
export const metadata = { title: "CRM — Админ", robots: { index: false, follow: false } };

// CRM (T-20261128-02, часть Б): /admin/crm/owners | objects | showings.
// Право — «CRM» (crm). Таблицы создаёт sql/039_crm.sql; до него страница показывает подсказку.
export default async function AdminCrmPage({ params }) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!can(session, "crm")) redirect("/admin");
  const tab = params.tab;
  const def = CRM[tab];
  if (!def) notFound();
  const lang = getLang();
  const t = (k) => tr(lang, k);

  // sql/039 выполнен? — лёгкий запрос к таблице; ошибка = таблицы ещё нет.
  let sqlReady = false;
  if (supa) {
    try {
      const { error } = await supa.from(def.table).select("id", { count: "exact", head: true });
      sqlReady = !error;
    } catch { /* таблицы нет */ }
  }

  const [col, asc] = def.order;
  const rows = sqlReady ? await fetchAll(def.table, "*", (q) => q.order(col, { ascending: asc, nullsFirst: false }), 5) : [];

  // Справочники для полей-ссылок: id → подпись.
  const refs = {};
  if (sqlReady) {
    for (const f of def.fields.filter((x) => x.type === "ref")) {
      if (f.ref === "owners") refs.owners = (await fetchAll("crm_owners", "id, name, phone", (q) => q.order("name"), 5)).map((o) => ({ id: o.id, label: o.name + (o.phone ? ` · ${o.phone}` : "") }));
      if (f.ref === "objects") refs.objects = (await fetchAll("crm_objects", "id, address, rooms, price, currency", (q) => q.order("address"), 5)).map((o) => ({ id: o.id, label: [o.address, o.rooms, o.price ? `${o.price} ${o.currency || ""}`.trim() : ""].filter(Boolean).join(" · ") }));
      if (f.ref === "clients") refs.clients = (await fetchAll("clients", "id, name, phone", (q) => q.order("name"), 5)).map((c) => ({ id: c.id, label: c.name + (c.phone ? ` · ${c.phone}` : "") }));
    }
  }

  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("crm_h_" + tab)}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "6px 0 18px" }}>{t("crm_p_" + tab)}</p>
      <AdminCrm entity={tab} rows={rows} refs={refs} sqlReady={sqlReady} />
    </div>
  );
}
