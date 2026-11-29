import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySession, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { loadParserQueue } from "@/lib/parserCheck";
import AdminParserCheck from "@/components/AdminParserCheck";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata = { title: "Парсинг: проверка — Админ", robots: { index: false, follow: false } };

// «Парсинг: проверка актуальности» (T-20261129-01, решение Дмитрия 29.11 01:27, правило r65):
// 20 контактов в день от самых старых объявлений, один контакт = одно сообщение, снятие только после
// «сдана / продана» или 7 дней тишины. Ничего не удаляется. Право: «CRM» или «Модерация».
export default async function AdminParserCheckPage() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!(can(session, "crm") || can(session, "moderate"))) redirect("/admin");
  const lang = getLang();
  const t = (k) => tr(lang, k);
  let data = null;
  if (supa) {
    try { const { _groups, ...out } = await loadParserQueue(supa); data = out; } catch { data = null; }
  }
  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("pc_h")}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "6px 0 18px", maxWidth: 860 }}>{t("pc_p")}</p>
      <AdminParserCheck initial={data} />
    </div>
  );
}
