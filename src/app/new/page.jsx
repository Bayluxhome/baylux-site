// Новые квартиры по подписке (T-20261129-06, этап 2): сюда ведёт утреннее уведомление-сводка приложения.
// /new?ids=<id>,<id>,… — до 8 объявлений. Только опубликованные, без контактов собственников. В поиск не попадает.
import Link from "next/link";
import FreshListings from "@/components/FreshListings";
import { getAllUnits } from "@/data/source";
import { stripPrivate } from "@/lib/privacy";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { withLang } from "@/lib/i18nPath";

export const dynamic = "force-dynamic";
export const metadata = { title: "Baylux", robots: { index: false, follow: false } };

const slimUnit = (u) => ({
  id: u.id, slug: u.slug, deal: u.deal, type: u.type, rooms: u.rooms, area: u.area, floor: u.floor,
  price: u.price, priceNum: u.priceNum, currency: u.currency, perM2: u.perM2, per: u.per,
  unit_image: u.unit_image, photos: Array.isArray(u.photos) ? u.photos.slice(0, 3) : [],
  created_at: u.created_at, year: u.year, managed: u.managed, boost: u.boost, complex: u.complex, img: u.img,
});
const slimBuilding = (b) => (b ? {
  slug: b.slug, name: b.name, name_en: b.name_en, name_ka: b.name_ka, district: b.district, kind: b.kind,
  lat: b.lat, lng: b.lng, image: b.image, developer: b.developer, complex: b.complex, units: [],
} : b);

export default async function NewPage({ searchParams }) {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const ids = String(searchParams?.ids || "").split(",").map((s) => s.trim()).filter((s) => /^[A-Za-z0-9_-]{1,64}$/.test(s)).slice(0, 8);
  const all = ids.length ? await getAllUnits() : [];
  const units = all.filter((u) => ids.includes(String(u.id))).map((u) => ({ ...slimUnit(stripPrivate(u)), building: slimBuilding(stripPrivate(u).building) }));
  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("app_new_h")}</h1>
      {units.length === 0
        ? <p style={{ color: "var(--ink-soft)", marginTop: 12 }}>{t("app_new_empty")}<br /><Link href={withLang(lang, "/catalog")} style={{ color: "var(--navy)", fontWeight: 600 }}>{t("fav_to_catalog")}</Link></p>
        : <div style={{ marginTop: 18 }}><FreshListings units={units} perPage={8} /></div>}
    </div>
  );
}
