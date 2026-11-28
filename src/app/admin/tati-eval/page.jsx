import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import TatiEval from "@/components/TatiEval";
import evalSet from "../../../../tests/tati_eval.json";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tati: прогон", robots: { index: false, follow: false } };

// Прогон набора проверок Tati из браузера (T-20261128-08). Только супер-админ: запросы идут в /api/chat
// с заголовком x-tati-eval: 1 (тестовый режим: без лимитов, заявки не создаются, в журнале вкладка «Тест»).
export default async function TatiEvalPage() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(session)) redirect("/admin");
  const lang = getLang();
  const t = (k) => tr(lang, k);
  return (
    <div className="wrap" style={{ paddingBlock: "18px 40px" }}>
      <h1 style={{ color: "var(--navy)", fontSize: 22 }}>{t("te_h")}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "6px 0 14px", maxWidth: 820, fontSize: 14 }}>{t("te_p")}</p>
      <TatiEval items={evalSet.items} />
    </div>
  );
}
