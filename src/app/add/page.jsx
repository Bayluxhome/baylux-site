import { cookies } from "next/headers";
import { verifySession } from "@/lib/session";
import LoginBlock from "@/components/LoginBlock";
import AddListingForm from "@/components/AddListingForm";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Разместить объявление в Батуми",
  description: "Разместите объявление о продаже или аренде недвижимости в Батуми: данные, точка на карте, фото. После проверки модератором — на сайте.",
};

export default function AddPage() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const session = verifySession(cookies().get("bx_session")?.value);

  if (!session) {
    return (
      <div className="wrap" style={{ padding: "48px 24px", maxWidth: 560 }}>
        <h1 style={{ color: "var(--navy)" }}>{t("add_title")}</h1>
        <p style={{ color: "var(--ink-soft)", margin: "12px 0 22px", lineHeight: 1.6 }}>
          {t("add_login_p")}
        </p>
        <LoginBlock />
      </div>
    );
  }

  return (
    <div className="wrap addpage">
      <h1>{t("add_title")}</h1>
      <p className="addpage-intro">{t("add_intro")}</p>
      {/* T-20261129-18: альтернатива форме: подача голосом через Tati на главной */}
      <div className="af-voice">
        <p><span aria-hidden="true">🎙️ </span>{t("af_voice_t")}</p>
        <a className="btn btn-navy" href="/?tati=sell">{t("af_voice_btn")}</a>
      </div>
      <AddListingForm />
    </div>
  );
}
