import Link from "next/link";
import CategoryGrid from "@/components/CategoryGrid";
import Hero from "@/components/Hero";
import HomeExplore from "@/components/HomeExplore";
import FreshListings from "@/components/FreshListings";
import RealtorsStrip from "@/components/RealtorsStrip";
import NewsStrip from "@/components/NewsStrip";
import TatiHomePage from "@/components/TatiHomePage";
import { getBuildingsList, getAllUnits, getOwnUnits } from "@/data/source";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { withLang } from "@/lib/i18nPath";
import { DAILY_ENABLED } from "@/config";

export const revalidate = 300;

// Главная отдаёт клиентским блокам (карта + карточки) ТОЛЬКО поля, которые они рисуют.
// Раньше в HTML уезжала вся база целиком — описания на трёх языках, хэши фото, все 10 фото
// каждого объекта — и главная весила 3,3 МБ. Карточке нужно ~15 полей и 3 фото.
const slimUnit = (u, nPhotos) => ({
  id: u.id, slug: u.slug, deal: u.deal, type: u.type, rooms: u.rooms, area: u.area, floor: u.floor,
  price: u.price, priceNum: u.priceNum, currency: u.currency, perM2: u.perM2, per: u.per,
  unit_image: u.unit_image, photos: Array.isArray(u.photos) ? u.photos.slice(0, nPhotos) : [],
  created_at: u.created_at, year: u.year, managed: u.managed, boost: u.boost, complex: u.complex, verifiedAt: u.verifiedAt,
});
// Для карты/карточек домов — по одному фото на объект (2000+ объектов × URL — это самый тяжёлый
// кусок страницы); для «свежих» карточек — три, там листается лента.
const slimBuilding = (b, nPhotos = 1) => ({
  slug: b.slug, name: b.name, name_en: b.name_en, name_ka: b.name_ka, district: b.district, kind: b.kind,
  lat: b.lat, lng: b.lng, image: b.image, developer: b.developer, units: b.units.map((u) => slimUnit(u, nPhotos)),
});

// Блоки для поисковиков внизу главной (общие для старой и новой главной).
function SeoTail({ t, lang, popular }) {
  return (
    <>
      <section className="wrap" style={{ paddingBlock: "30px 16px" }}>
        <h2 style={{ color: "var(--navy)", fontSize: 22, marginBottom: 10 }}>{t("seo_home_h")}</h2>
        <p style={{ color: "var(--ink-soft)", lineHeight: 1.7, maxWidth: 820 }}>{t("seo_home_p")}</p>
      </section>
      <section className="wrap" style={{ paddingBlock: "6px 50px" }}>
        <h2 style={{ color: "var(--navy)", fontSize: 20, marginBottom: 12 }}>{t("pop_h")}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {popular.map(([href, label]) => (
            <Link key={href} href={withLang(lang, href)} style={{ display: "inline-block", padding: "8px 14px", border: "1px solid var(--line)", borderRadius: 20, color: "var(--navy)", fontSize: 14, fontWeight: 600, background: "#fff" }}>{label}</Link>
          ))}
        </div>
      </section>
    </>
  );
}

export default async function HomePage() {
  // T-20261128-06: новая главная с Tati включается для всех одной переменной HOME_TATI=on (Vercel → Redeploy),
  // откат — убрать переменную. До «да» Дмитрия она видна только на /admin/tati-lab.
  if (process.env.HOME_TATI === "on") {
    const lang = getLang();
    const t = (k) => tr(lang, k);
    const popular = [
      ["/nedvizhimost-batumi", t("nbt_h1")], ["/kupit-kvartiru-batumi", t("pop_buy_btm")], ["/arenda-batumi", t("pop_rent_btm")],
      ["/posutochno-batumi", t("pop_daily_btm")], ["/novostroyki-batumi", t("pop_new_btm")], ["/apartamenty-batumi", t("pop_apt_btm")],
      ["/kupit-kvartiru-tbilisi", t("pop_buy_tbi")], ["/arenda-tbilisi", t("pop_rent_tbi")], ["/posutochno-tbilisi", t("pop_daily_tbi")],
    ].filter(([h]) => DAILY_ENABLED || !h.startsWith("/posutochno")); // T-20261206-02
    return (<><TatiHomePage /><NewsStrip /><SeoTail t={t} lang={lang} popular={popular} /></>);
  }
  const BUILDINGS = (await getBuildingsList()).map((b) => slimBuilding(b, 1));
  const allUnits = await getAllUnits();
  // Свежие объекты: дом без списка units — иначе к каждой карточке прицепляется весь дом.
  // 06.11: allUnits идёт в порядке домов (дом со свежим объявлением тянул за собой старые),
  // поэтому «Свежие» сортируем по дате публикации объявления.
  // «Свежие объекты»: без парсинга (T-20261129-01). Счётчик «объектов в базе» = вся база (Дмитрий 29.11 02:07).
  const ownUnits = await getOwnUnits();
  const freshUnits = [...ownUnits].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 60).map((u) => ({ ...slimUnit(u, 3), img: u.img, building: { ...slimBuilding(u.building), units: [] } }));
  const lang = getLang();
  const t = (k) => tr(lang, k);

  // Внутренняя перелинковка на SEO-лендинги (ключевые анкоры) — помогает индексации и релевантности.
  const popular = [
    ["/nedvizhimost-batumi", t("nbt_h1")],
    ["/kupit-kvartiru-batumi", t("pop_buy_btm")],
    ["/arenda-batumi", t("pop_rent_btm")],
    ["/posutochno-batumi", t("pop_daily_btm")],
    ["/novostroyki-batumi", t("pop_new_btm")],
    ["/apartamenty-batumi", t("pop_apt_btm")],
    ["/kupit-kvartiru-tbilisi", t("pop_buy_tbi")],
    ["/arenda-tbilisi", t("pop_rent_tbi")],
    ["/posutochno-tbilisi", t("pop_daily_tbi")],
  ].filter(([h]) => DAILY_ENABLED || !h.startsWith("/posutochno")); // T-20261206-02

  return (
    <>
      <Hero count={allUnits.length} />

      <CategoryGrid />

      <section className="explore wrap">
        <div className="sec-head">
          <div>
            <h2>{t("home_map_h")}</h2>
            <p>{t("home_map_p")}</p>
          </div>
          <Link className="btn btn-ghost" href={withLang(lang, "/catalog")}>{t("home_map_btn")}</Link>
        </div>
        <HomeExplore buildings={BUILDINGS} />
      </section>

      <section className="wrap" style={{ paddingBlock: "10px 30px" }}>
        <div className="sec-head"><div><h2>{t("home_fresh_h")}</h2><p>{t("home_fresh_p")}</p></div></div>
        <FreshListings units={freshUnits} />
      </section>

      <section className="services wrap" id="services">
        <div className="sec-head"><div><h2>{t("who_h")}</h2><p>{t("who_p")}</p></div></div>
        <div className="who-grid c3">
          <Link href={withLang(lang, "/catalog")} className="who"><img src="/icons/audience-buy.png" alt="" width={60} height={60} loading="lazy" /><h3>{t("who_buy_h")}</h3><p>{t("who_buy_p")}</p><span>{t("who_buy_btn")}</span></Link>
          <Link href={withLang(lang, "/add")} className="who"><img src="/icons/audience-sell.png" alt="" width={60} height={60} loading="lazy" /><h3>{t("who_sell_h")}</h3><p>{t("who_sell_p")}</p><span>{t("who_sell_btn")}</span></Link>
          {/* Карточка «Управление» скрыта (решение Дмитрия 18.11 02:36 Тб), вернуть из .bak_20261118m */}
          {false && <Link href={withLang(lang, "/contacts")} className="who"><img src="/icons/audience-manage.png" alt="" width={60} height={60} loading="lazy" /><h3>{t("who_mng_h")}</h3><p>{t("who_mng_p")}</p><span>{t("who_mng_btn")}</span></Link>}
          <Link href={withLang(lang, "/realtors")} className="who"><img src="/icons/audience-realtor.png" alt="" width={60} height={60} loading="lazy" /><h3>{t("who_rlt_h")}</h3><p>{t("who_rlt_p")}</p><span>{t("who_rlt_btn")}</span></Link>
        </div>
      </section>

      <RealtorsStrip />

      <NewsStrip />

      <section className="why">
        <div className="wrap why-grid">
          <div className="why-i"><b>{t("why_local_h")}</b><p>{t("why_local_p")}</p></div>
          <div className="why-i"><b>{t("why_nodup_h")}</b><p>{t("why_nodup_p")}</p></div>
          <div className="why-i"><b>{t("why_clear_h")}</b><p>{t("why_clear_p")}</p></div>
          <div className="why-i"><b>{t("why_fast_h")}</b><p>{t("why_fast_p")}</p></div>
        </div>
      </section>

      <section className="wrap" style={{ paddingBlock: "30px 16px" }}>
        <h2 style={{ color: "var(--navy)", fontSize: 22, marginBottom: 10 }}>{t("seo_home_h")}</h2>
        <p style={{ color: "var(--ink-soft)", lineHeight: 1.7, maxWidth: 820 }}>{t("seo_home_p")}</p>
      </section>

      <section className="wrap" style={{ paddingBlock: "6px 50px" }}>
        <h2 style={{ color: "var(--navy)", fontSize: 20, marginBottom: 12 }}>{t("pop_h")}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          {popular.map(([href, label]) => (
            <Link key={href} href={withLang(lang, href)} style={{ display: "inline-block", padding: "8px 14px", border: "1px solid var(--line)", borderRadius: 20, color: "var(--navy)", fontSize: 14, fontWeight: 600, background: "#fff" }}>{label}</Link>
          ))}
        </div>
      </section>
    </>
  );
}
