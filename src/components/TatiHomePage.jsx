// Новая главная «Tati, ваш персональный риелтор» (T-20261128-06): общий состав страницы.
// Используется скрытой страницей /admin/tati-lab (lab) и главной при HOME_TATI=on.
// Порядок по макету: фото Батуми + счётчик + карточка Tati → поиск по фильтрам → свежие объекты → карта (п. H) → собственникам.
import Link from "next/link";
import TatiHome from "@/components/TatiHome";
import HeroSearch from "@/components/HeroSearch";
import FreshListings from "@/components/FreshListings";
import HomeMap from "@/components/HomeMap";
import { getAllUnits, getOwnUnits } from "@/data/source";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { withLang } from "@/lib/i18nPath";

// Клиентским карточкам отдаём только то, что они рисуют (как на прежней главной).
const slimUnit = (u) => ({
  id: u.id, slug: u.slug, deal: u.deal, type: u.type, rooms: u.rooms, area: u.area, floor: u.floor,
  price: u.price, priceNum: u.priceNum, currency: u.currency, perM2: u.perM2, per: u.per,
  unit_image: u.unit_image, photos: Array.isArray(u.photos) ? u.photos.slice(0, 3) : [],
  created_at: u.created_at, year: u.year, managed: u.managed, boost: u.boost, complex: u.complex, img: u.img, verifiedAt: u.verifiedAt,
});
const slimBuilding = (b) => ({
  slug: b.slug, name: b.name, name_en: b.name_en, name_ka: b.name_ka, district: b.district, kind: b.kind,
  lat: b.lat, lng: b.lng, image: b.image, developer: b.developer, complex: b.complex, units: [],
});

export default async function TatiHomePage({ lab = false }) {
  const allUnits = await getAllUnits();
  // «Свежие объекты»: только наши, собственники, агенты вручную (T-20261129-01). Счётчик = вся база (Дмитрий 29.11 02:07).
  const ownUnits = await getOwnUnits();
  const fresh = [...ownUnits].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 24)
    .map((u) => ({ ...slimUnit(u), building: slimBuilding(u.building) }));
  const lang = getLang();
  const t = (k) => tr(lang, k);

  return (
    <div className="th">
      <TatiHome count={allUnits.length} lab={lab} />

      <section className="wrap th-filters">
        <h2>{t("th_filters_h")}</h2>
        <HeroSearch />
      </section>

      <section className="wrap th-fresh">
        <div className="th-sec-head">
          <h2>{t("home_fresh_h")}</h2>
          <Link href={withLang(lang, "/catalog")}>{t("th_all_n").replace("{n}", allUnits.length)} →</Link>
        </div>
        <FreshListings units={fresh} />
      </section>

      <HomeMap />

      <section className="wrap th-own-wrap">
        <div className="th-own">
          <div className="th-own-txt">
            <div className="th-own-k">{t("th_own_k")}</div>
            <h2>{t("th_own_h")}</h2>
            <p>{t("th_own_p")}</p>
            <a className="th-gold" href="#tati">{t("th_own_btn")}</a>
          </div>
          <div className="th-bot" aria-hidden="true">
            <div className="th-bot-head"><img src="/tati-avatar.svg" alt="" width={36} height={36} /><div><b>Baylux · Tati</b><span>{t("th_bot_sub")}</span></div></div>
            <div className="th-bot-in">{t("th_bot_q")}</div>
            <div className="th-bot-btns"><span>{t("th_bot_yes")}</span><span>{t("th_bot_rented")}</span><span>{t("th_bot_off")}</span></div>
            <div className="th-bot-out">{t("th_bot_rented")}</div>
            <div className="th-bot-in">{t("th_bot_a")}</div>
          </div>
        </div>
      </section>
    </div>
  );
}
