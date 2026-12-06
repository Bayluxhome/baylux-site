import SeoLanding from "@/components/SeoLanding";
import LandingSeo from "@/components/LandingSeo";
import { getAllUnits } from "@/data/source";
import { getLang } from "@/lib/serverLang";
import { altFor, withLang } from "@/lib/i18nPath";
import { t as tr } from "@/lib/dict";

// T-20261206-01: посадочная «Недвижимость в Тбилиси» (все сделки по городу), пара к /nedvizhimost-batumi.
export const revalidate = 300;

export async function generateMetadata() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  return {
    title: t("ntb_mt"),
    description: t("ntb_md"),
    alternates: altFor(lang, "/nedvizhimost-tbilisi"),
    openGraph: { title: t("ntb_mt"), description: t("ntb_md"), type: "website", url: withLang(lang, "/nedvizhimost-tbilisi"), images: ["/hero-batumi.jpg"] },
  };
}

export default async function Page() {
  const units = (await getAllUnits()).filter((u) => u.building?.district === "Тбилиси");
  return (
    <SeoLanding
      prefix="ntb"
      slug="nedvizhimost-tbilisi"
      units={units}
      catalogHref="/catalog"
      crumbLk="crumb_catalog"
      extraHref="/arenda-tbilisi"
      extraLk="at_foot"
    >
      <LandingSeo id="net" units={units} city="Тбилиси" />
    </SeoLanding>
  );
}
