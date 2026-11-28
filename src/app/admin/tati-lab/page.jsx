import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifySession, isAdmin } from "@/lib/session";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import TatiHomePage from "@/components/TatiHomePage";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tati-lab", robots: { index: false, follow: false } };

// Скрытая проверка новой главной (T-20261128-06). Видят только сотрудники с доступом в админку
// (Дмитрий и Татьяна). Объявления отсюда пишутся с is_test, заявки помечаются словом ТЕСТ.
// Для всех посетителей главная включается отдельно: переменная HOME_TATI=on в Vercel (после «да» Дмитрия).
export default async function TatiLabPage() {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isAdmin(session)) redirect("/admin");
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const homeOn = process.env.HOME_TATI === "on";
  const p = String(process.env.STT_PROVIDER || "").toLowerCase();
  const sttOn = (p === "elevenlabs" && !!process.env.ELEVENLABS_API_KEY) || (p === "openai" && !!process.env.STT_API_KEY);
  const pill = (ok, text) => <span style={{ background: ok ? "#E6F4EC" : "#FBF3DD", color: ok ? "#1A7F37" : "#7A5A12", fontSize: 13, fontWeight: 600, padding: "4px 10px", borderRadius: 999 }}>{text}</span>;
  return (
    <>
      <div className="wrap" style={{ paddingBlock: "18px 14px" }}>
        <h1 style={{ color: "var(--navy)", fontSize: 22 }}>{t("th_lab_h")}</h1>
        <p style={{ color: "var(--ink-soft)", margin: "6px 0 10px", maxWidth: 820, fontSize: 14 }}>{t("th_lab_p")}</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {pill(homeOn, homeOn ? t("th_lab_home_on") : t("th_lab_home_off"))}
          {pill(sttOn, sttOn ? t("th_lab_stt_on") : t("th_lab_stt_off"))}
        </div>
      </div>
      <TatiHomePage lab />
    </>
  );
}
