import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySession, isAdmin } from "@/lib/session";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import AdminCalendar from "@/components/AdminCalendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Календарь — Админ", robots: { index: false, follow: false } };

// Календарь Baylux (T-20261128-05): день / неделя / месяц / список, события и задачи с повторами, слои, iCal.
// Доступ — сотрудники админки (как у /admin/day); слои CRM и заявок API отдаёт по правам crm / leads.
export default function AdminCalendarPage() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) redirect("/my");
  const lang = getLang();
  const t = (k) => tr(lang, k);
  return (
    <div className="wrap" style={{ paddingBlock: "24px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("adm_calendar")}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "6px 0 16px" }}>{t("cal_p")}</p>
      <AdminCalendar />
    </div>
  );
}
