import Link from "next/link";
import { withLang } from "@/lib/i18nPath";
import HomeMap from "@/components/HomeMap";
import { getBuildingsList } from "@/data/source";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";

// Заголовок страницы зависит от языка посетителя (getLang читает cookies/headers) —
// ISR здесь несовместим, как и на страницах объекта/дома.
export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const lang = getLang();
  return { title: tr(lang, "meta_map_t"), description: tr(lang, "meta_map_d") };
}

export default async function MapPage() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const BUILDINGS = await getBuildingsList();
  // T-20261129-02: большая карта = та же карта с привязкой к домам, что на главной (точки грузит сама из /api/map-points).
  const total = BUILDINGS.reduce((n, b) => n + b.units.length, 0);

  return (
    <div className="mapscreen">
      <div className="mapscreen-bar">
        <Link href={withLang(lang, "/catalog")} className="btn btn-ghost" style={{ padding: "9px 16px" }}>← {t("map_back")}</Link>
        <span className="ms-count">{total} {t("cat_objects")} · {t("map_on_map")}</span>
        <Link href={withLang(lang, "/catalog")} className="btn btn-gold" style={{ padding: "9px 18px", marginLeft: "auto" }}>{t("home_map_btn")}</Link>
      </div>
      <HomeMap variant="screen" />
    </div>
  );
}
