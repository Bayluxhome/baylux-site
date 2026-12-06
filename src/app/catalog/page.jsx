import Link from "next/link";
import CatalogSplit from "@/components/CatalogSplit";
import PropertyCard from "@/components/PropertyCard";
import { CITY_CENTER } from "@/lib/geo";
import { DEAL_LABEL, CAT_LABEL, GE_CITIES, unitCat, unitIsNew } from "@/data/data";
import { getAllUnits, getUnitsForSearch } from "@/data/source";
import { stripPrivate } from "@/lib/privacy";
import { getLang } from "@/lib/serverLang";
import { altFor, withLang } from "@/lib/i18nPath";
import { t as tr, cityLabel, amenLabel } from "@/lib/dict";
import { CATALOG_AMENITIES } from "@/lib/amenities";
import { CONDITIONS } from "@/lib/condition";
import { getUsdGel } from "@/lib/rate";
import { verifiedDays, priceEstimate } from "@/lib/market";
import { DAILY_ENABLED } from "@/config";

export const revalidate = 300;

const PAGE_SIZE = 48;

// T-20261206-01: «ложные 404» в Search Console — пустые выборки каталога (например ?deal=daily&new=1, страница
// за пределами списка). Такие страницы помечаем noindex (ссылки по-прежнему обходятся), остальные без изменений.
async function emptyRobots(searchParams, deal, isNew, page) {
  // Основные разделы (?deal=…, ?new=1, первая страница) не трогаем никогда; только сочетание ?new=1 с ?deal=
  // и страницы пагинации за концом списка. И только при полной загрузке базы (сбой не должен прятать разделы).
  if (!(isNew && deal) && page <= 1) return {};
  try {
    const { meta, all } = await getUnitsForSearch();
    if ((meta && meta.ok === false) || !(all > 0)) return {};
    let units = await getAllUnits();
    if (deal) units = units.filter((u) => u.deal === deal);
    if (deal === "daily") units = units.filter((u) => ["apartment", "house"].includes(unitCat(u.type)));
    if (isNew) units = units.filter((u) => unitIsNew(u));
    const n = units.length;
    if (n === 0 || (page - 1) * PAGE_SIZE >= n) return { robots: { index: false, follow: true } };
  } catch (e) { /* без данных — как раньше */ }
  return {};
}

export async function generateMetadata({ searchParams }) {
  const meta = baseMetadata({ searchParams });
  const page = Math.max(1, parseInt(searchParams?.page, 10) || 1);
  const deal = ["sale", "rent", "daily"].includes(searchParams?.deal) ? searchParams.deal : "";
  const isNew = searchParams?.new === "1" || searchParams?.type === "new";
  return { ...meta, ...(await emptyRobots(searchParams, deal, isNew, page)) };
}

function baseMetadata({ searchParams }) {
  const page = Math.max(1, parseInt(searchParams?.page, 10) || 1);
  const deal = searchParams?.deal || "";
  const isNew = searchParams?.new === "1" || searchParams?.type === "new";
  const lang = getLang();
  // Канонический адрес: раздел по сделке (?deal=sale / ?deal=rent / ?deal=daily / ?new=1) —
  // самостоятельная страница со своим заголовком, поэтому ссылается сама на себя; остальные
  // фильтры (город, тип, цена…) схлопываются в свой раздел. Пагинация — само-ссылающаяся.
  const p = new URLSearchParams();
  if (isNew) p.set("new", "1"); else if (["sale", "rent", "daily"].includes(deal)) p.set("deal", deal);
  if (page > 1) p.set("page", String(page));
  const canonPath = "/catalog" + (p.toString() ? "?" + p.toString() : "");
  // Для en/ka — переведённые заголовки из словаря (иначе грузин видел бы русский title).
  // Для ru ниже остаются заголовки, заточенные под частотные русские запросы (Wordstat), —
  // их специально не трогаем, это рабочая SEO-оптимизация.
  if (lang !== "ru") {
    const base = tr(lang, "meta_catalog_t");
    const dealName = isNew ? tr(lang, "nav_new") : deal ? tr(lang, "deal_" + deal) : "";
    return {
      title: dealName ? `${dealName} — ${base}` : base,
      description: tr(lang, "meta_catalog_d"),
      alternates: altFor(lang, canonPath),
    };
  }
  // Заголовки под частотные запросы (Wordstat): «купить квартиру», «снять квартиру», «посуточно».
  let title = "Купить квартиру в Батуми и Грузии — каталог недвижимости";
  let description = "Квартиры, апартаменты, дома и новостройки в Батуми и Грузии. Продажа, аренда и посуточно — фильтры по городу, цене, комнатам и удобствам.";
  if (isNew) {
    title = "Новостройки Батуми — квартиры от застройщиков";
    description = "Квартиры и апартаменты в новостройках Батуми от застройщиков. Цены, планировки и сроки сдачи — каталог Baylux.";
  } else if (deal === "rent") {
    title = "Снять квартиру в Батуми на длительный срок — аренда жилья";
    description = "Долгосрочная аренда квартир и апартаментов в Батуми у моря. Проверенные объекты и прозрачные цены — Baylux.";
  } else if (deal === "daily") {
    title = "Посуточная аренда квартир в Батуми — снять жильё посуточно";
    description = "Снять квартиру в Батуми посуточно — апартаменты у моря на короткий срок и помесячно. Каталог Baylux.";
  } else if (deal === "sale") {
    title = "Купить квартиру в Батуми и Грузии — апартаменты у моря";
    description = "Купить квартиру или апартаменты в Батуми и Грузии. Первичка и вторичка у моря — цены, фото, помощь местной команды Baylux.";
  }
  return {
    title,
    description,
    alternates: altFor(lang, canonPath),
  };
}

const DEAL_CHIPS = [
  { key: "", lk: "chip_all" },
  { key: "sale", lk: "deal_sale" },
  { key: "rent", lk: "deal_rent" },
  { key: "daily", lk: "deal_daily" },
].filter((c) => DAILY_ENABLED || c.key !== "daily"); // T-20261206-02
const SORTS = [
  { key: "rec", lk: "sort_rec" },
  { key: "new", lk: "sort_new" },
  { key: "price_asc", lk: "sort_price_asc" },
  { key: "price_desc", lk: "sort_price_desc" },
  { key: "area_asc", lk: "sort_area_asc" },
  { key: "area_desc", lk: "sort_area_desc" },
  // T-20261129-07: цена за м², только для продажи и «Все» (для аренды и посуточно не показываются)
  { key: "ppm_asc", lk: "sort_ppm_asc", sale: true },
  { key: "ppm_desc", lk: "sort_ppm_desc", sale: true },
];
const AMENITIES = CATALOG_AMENITIES; // общий список: lib/amenities.js (T-20261128-07 п. 1)
const priceVal = (u) => u.priceNum || (parseInt(String(u.price || "").replace(/[^\d]/g, ""), 10) || 0);

export default async function CatalogPage({ searchParams }) {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const sp = searchParams || {};
  const deal = sp.deal || "";
  const cat = sp.cat || "";
  const isNew = sp.new === "1" || sp.type === "new";
  const legacyType = sp.type && sp.type !== "new" ? sp.type : "";
  const city = sp.city || sp.district || "";
  const rooms = sp.rooms || "";
  const pmin = parseInt(sp.pmin, 10) || 0;
  const pmax = parseInt(sp.pmax, 10) || 0;
  const amin = parseInt(sp.amin, 10) || 0;
  const amax = parseInt(sp.amax, 10) || 0;
  const ymin = parseInt(sp.ymin, 10) || 0;
  const nc = sp.nc === "1";
  const managed = sp.managed === "1";
  const amenSel = [].concat(sp.amen || []).filter(Boolean);
  const cond = CONDITIONS.includes(sp.cond) ? sp.cond : ""; // «Состояние»: каркас / с ремонтом (T-20261129-11), строго по отметке
  // T-20261129-07: цена за м² (ppm_min, ppm_max, сортировки ppm_asc / ppm_desc) действует для продажи и «Все».
  // В выборку с этим фильтром попадают только объявления о продаже с ценой и площадью > 0; лари пересчитываются в $ по курсу.
  const ppmOn = !deal || deal === "sale";
  const ppmMin = ppmOn ? (parseInt(sp.ppm_min, 10) || 0) : 0;
  const ppmMax = ppmOn ? (parseInt(sp.ppm_max, 10) || 0) : 0;
  const sorts = SORTS.filter((s) => !s.sale || ppmOn);
  const sort = sorts.some((s) => s.key === sp.sort) ? sp.sort : "rec";
  const rate = Number(await getUsdGel().catch(() => 2.7)) || 2.7; // курс нужен и оценке цены на карточках (T-20261129-08)
  const verifiedOnly = sp.verified === "1"; // «Только проверенные» (T-20261129-08 п. 1)
  const ppmOf = (u) => {
    const v = priceVal(u), ar = Number(u.area) || 0;
    if (u.deal !== "sale" || !(v > 0) || !(ar > 0)) return 0;
    return (u.currency === "GEL" ? v / rate : v) / ar;
  };
  const q = (sp.q || "").toString().trim();

  const allUnits = await getAllUnits(); // весь снимок: по нему считается оценка цены (аналоги не зависят от фильтра)
  let units = allUnits;
  // Текстовый поиск по адресу/улице/дому/ЖК/району — все слова запроса должны встретиться.
  if (q) {
    const needles = q.toLowerCase().split(/\s+/).filter(Boolean);
    units = units.filter((u) => {
      const hay = [u.building?.name, u.building?.district, u.complex, u.type].filter(Boolean).join(" ").toLowerCase();
      return needles.every((n) => hay.includes(n));
    });
  }
  if (deal) units = units.filter((u) => u.deal === deal);
  if (deal === "daily") units = units.filter((u) => ["apartment", "house"].includes(unitCat(u.type)));
  if (isNew) units = units.filter((u) => unitIsNew(u));
  if (cat) units = units.filter((u) => unitCat(u.type) === cat);
  if (legacyType) units = units.filter((u) => u.type === legacyType);
  if (city) units = units.filter((u) => u.building.district === city);
  if (rooms) units = units.filter((u) => rooms === "0" ? u.type === "Студия" : rooms === "4" ? u.rooms >= 4 : u.type !== "Студия" && u.rooms === parseInt(rooms, 10));
  if (pmin) units = units.filter((u) => priceVal(u) >= pmin);
  if (pmax) units = units.filter((u) => { const v = priceVal(u); return v > 0 && v <= pmax; });
  if (amin) units = units.filter((u) => (u.area || 0) >= amin);
  if (amax) units = units.filter((u) => (u.area || 0) > 0 && u.area <= amax);
  if (ppmMin || ppmMax) units = units.filter((u) => { const v = ppmOf(u); return v > 0 && (!ppmMin || v >= ppmMin) && (!ppmMax || v <= ppmMax); });
  if (ymin) units = units.filter((u) => u.year && parseInt(u.year, 10) >= ymin);
  if (nc) units = units.filter((u) => u.noCommission);
  if (managed) units = units.filter((u) => u.managed);
  if (verifiedOnly) units = units.filter((u) => verifiedDays(u) != null);
  if (cond) units = units.filter((u) => u.condition === cond);
  if (amenSel.length) units = units.filter((u) => amenSel.every((a) => (u.amenities || []).includes(a)));

  // Сортировка. "rec" — порядок по умолчанию (boost desc из источника). Остальные — чистые,
  // без учёта boost. Пустые цены/площади уходят в конец при возрастании.
  if (sort === "new") units = [...units].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  else if (sort === "price_asc") units = [...units].sort((a, b) => (priceVal(a) || Infinity) - (priceVal(b) || Infinity));
  else if (sort === "price_desc") units = [...units].sort((a, b) => (priceVal(b) || 0) - (priceVal(a) || 0));
  else if (sort === "area_asc") units = [...units].sort((a, b) => (a.area || Infinity) - (b.area || Infinity));
  else if (sort === "area_desc") units = [...units].sort((a, b) => (b.area || 0) - (a.area || 0));
  else if (sort === "ppm_asc") units = [...units].sort((a, b) => (ppmOf(a) || Infinity) - (ppmOf(b) || Infinity));
  else if (sort === "ppm_desc") units = [...units].sort((a, b) => (ppmOf(b) || 0) - (ppmOf(a) || 0));

  // Пагинация: total — все отфильтрованные, на странице — срез по PAGE_SIZE.
  const total = units.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(totalPages, Math.max(1, parseInt(sp.page, 10) || 1));
  const pageUnits = units.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Карта показывает ВСЕ отфильтрованные объекты (не только текущую страницу списка),
  // чтобы при выборе «Аренда»/«Продажа» на карте были все точки. Список остаётся постраничным.
  const bmap = new Map();
  for (const u of units) {
    const b = u.building;
    if (!bmap.has(b.slug)) bmap.set(b.slug, { slug: b.slug, name: b.name, name_ru: b.name_ru, name_en: b.name_en, name_ka: b.name_ka, district: b.district, kind: b.kind, lat: b.lat, lng: b.lng, priceFrom: u.price, _min: priceVal(u) || Infinity, units: [] });
    const e = bmap.get(b.slug);
    const pv = priceVal(u) || Infinity;
    if (pv < e._min) { e._min = pv; e.priceFrom = u.price; } // на точке дома — минимальная цена среди его объектов
    e.units.push({ slug: u.slug, deal: u.deal, type: u.type, rooms: u.rooms, area: u.area, price: u.price, per: u.per, img: u.unit_image || (u.photos && u.photos[0]) || u.img || "" });
  }
  const mapBuildings = Array.from(bmap.values());
  // Объекты без достоверной точки (нет координат / не в своём городе) — в списке есть, на карте нет.
  const hiddenCount = units.filter((u) => !Number.isFinite(u.building?.lat)).length;

  // Центр карты: выбранный город → его центр из справочника и fitBounds по валидным точкам;
  // без города — Батуми (главный рынок), а не «средняя точка» и не общий вид на весь Кавказ.
  const cityC = city ? CITY_CENTER[city] : null;
  let mapCenter = cityC || CITY_CENTER["Батуми"];
  let mapZoom = cityC ? 12 : 11;
  let fitMap = false;
  if (city) {
    const pts = mapBuildings.filter((b) => Number.isFinite(b.lat) && Number.isFinite(b.lng));
    fitMap = pts.length > 1;
    if (!cityC && pts.length) mapCenter = [pts[0].lat, pts[0].lng];
  }

  const qs = (k, v) => {
    const p = new URLSearchParams();
    for (const [key, val] of Object.entries(sp)) { if (Array.isArray(val)) val.forEach((x) => p.append(key, x)); else if (val != null) p.set(key, val); }
    if (v) p.set(k, v); else p.delete(k);
    if (k !== "page") p.delete("page"); // смена любого фильтра/сортировки/поиска возвращает на 1-ю страницу
    // переход на аренду или посуточно: цена за м² к ним не относится, из ссылки убираем
    if (k === "deal" && (v === "rent" || v === "daily")) { p.delete("ppm_min"); p.delete("ppm_max"); if (/^ppm_/.test(p.get("sort") || "")) p.delete("sort"); }
    const s = p.toString(); return withLang(lang, "/catalog" + (s ? "?" + s : ""));
  };

  // Скрытые поля для формы поиска/фильтров — переносят текущие параметры (кроме q/page, их задаёт сама форма).
  const hidden = (skip) => Object.entries(sp).flatMap(([k, v]) =>
    skip.includes(k) ? [] : (Array.isArray(v) ? v : [v]).map((val, i) => <input key={k + i} type="hidden" name={k} value={val} />));

  // Номера страниц с многоточием: 1 … (page-1) page (page+1) … last
  const pageNums = [];
  if (totalPages <= 7) { for (let i = 1; i <= totalPages; i++) pageNums.push(i); }
  else {
    const add = (n) => { if (n >= 1 && n <= totalPages && !pageNums.includes(n)) pageNums.push(n); };
    add(1); add(2);
    for (let i = page - 1; i <= page + 1; i++) add(i);
    add(totalPages - 1); add(totalPages);
    pageNums.sort((a, b) => a - b);
  }

  const sortCur = sorts.find((s) => s.key === sort) || sorts[0];

  return (
    <div className="wrap" style={{ paddingTop: 22, paddingBottom: 40 }}>
      {/* Поиск по адресу/улице/дому/ЖК — переносит текущие фильтры через скрытые поля */}
      <form className="catsearch" action="/catalog" method="get">
        {hidden(["q", "page"])}
        <span className="catsearch-ic" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
        </span>
        <input name="q" defaultValue={q} placeholder={t("search_ph")} aria-label={t("search_ph")} />
        {q && <Link className="catsearch-clear" href={qs("q", "")} aria-label="clear">✕</Link>}
        <button className="btn btn-gold" type="submit">{t("search")}</button>
      </form>

      <div className="sec-head">
        <div>
          <h2>{t("foot_realty")}{deal ? ` — ${t("deal_" + deal).toLowerCase()}` : ""}{cat && CAT_LABEL[cat] ? ` · ${CAT_LABEL[cat].toLowerCase()}` : ""}</h2>
          <p>{t("cat_found")} {total} {t("cat_objects")}{q ? ` · «${q}»` : ""}{isNew ? ` · ${t("nav_new").toLowerCase()}` : ""}{city ? ` · ${city}` : ""}</p>
        </div>
        <details className="sortbox">
          <summary><span className="sort-cur">{t("sort_label")}: {t(sortCur.lk)}</span><span className="sort-caret">⌄</span></summary>
          <div className="sort-menu">
            {sorts.map((s) => (
              <Link key={s.key} href={qs("sort", s.key === "rec" ? "" : s.key)} className={"sort-opt" + (s.key === sort ? " active" : "")}>{t(s.lk)}</Link>
            ))}
          </div>
        </details>
      </div>

      <div className="filterbar">
        {DEAL_CHIPS.map((c) => (
          <Link key={c.key} href={qs("deal", c.key)} className={"chip" + (deal === c.key ? " active" : "")}>{t(c.lk)}</Link>
        ))}
        <Link href={qs("new", isNew ? "" : "1")} className={"chip" + (isNew ? " active" : "")}>{t("nav_new")}</Link>
      </div>

      <form className="cat-filters" action="/catalog" method="get">
        <input type="hidden" name="deal" value={deal} />
        {isNew && <input type="hidden" name="new" value="1" />}
        {sort !== "rec" && <input type="hidden" name="sort" value={sort} />}
        {q && <input type="hidden" name="q" value={q} />}
        <div className="cf-grid">
          <label>{t("f_city")}
            <select name="city" defaultValue={city}><option value="">{t("f_anyCity")}</option>{GE_CITIES.map((c) => <option key={c.name} value={c.name}>{cityLabel(lang, c.name)}</option>)}</select>
          </label>
          <label>{t("f_type")}
            <select name="cat" defaultValue={cat}><option value="">{t("f_anyType")}</option>{(isNew ? ["apartment", "house", "commercial", "office", "garage"] : deal === "daily" ? ["apartment", "house"] : Object.keys(CAT_LABEL)).map((k) => <option key={k} value={k}>{t("cat_" + k)}</option>)}</select>
          </label>
          <label>{t("f_rooms")}
            <select name="rooms" defaultValue={rooms}><option value="">{t("f_anyRooms")}</option><option value="0">{t("f_studio")}</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4+</option></select>
          </label>
          <label>{t("f_cond")}
            <select name="cond" defaultValue={cond}><option value="">{t("f_anyCond")}</option>{CONDITIONS.map((k) => <option key={k} value={k}>{t("cond_" + k)}</option>)}</select>
          </label>
          <label>{t("f_yearFrom")}
            <input name="ymin" defaultValue={ymin || ""} inputMode="numeric" placeholder="2018" />
          </label>
          <label>{t("f_priceFrom")}
            <input name="pmin" defaultValue={pmin || ""} inputMode="numeric" placeholder="0" />
          </label>
          <label>{t("f_priceTo")}
            <input name="pmax" defaultValue={pmax || ""} inputMode="numeric" placeholder="150000" />
          </label>
          <label>{t("f_areaFrom")}
            <input name="amin" defaultValue={amin || ""} inputMode="numeric" placeholder="0" />
          </label>
          <label>{t("f_areaTo")}
            <input name="amax" defaultValue={amax || ""} inputMode="numeric" placeholder="200" />
          </label>
          {ppmOn && (
            <label>{t("f_ppmFrom")}
              <input name="ppm_min" defaultValue={ppmMin || ""} inputMode="numeric" placeholder="0" />
            </label>
          )}
          {ppmOn && (
            <label>{t("f_ppmTo")}
              <input name="ppm_max" defaultValue={ppmMax || ""} inputMode="numeric" placeholder="1000" />
            </label>
          )}
        </div>
        <div className="cf-amen">
          {AMENITIES.map((a) => (
            <label key={a} className="cf-check"><input type="checkbox" name="amen" value={a} defaultChecked={amenSel.includes(a)} />{amenLabel(lang, a)}</label>
          ))}
          <label className="cf-check"><input type="checkbox" name="nc" value="1" defaultChecked={nc} />{t("f_noCommission")}</label>
          <label className="cf-check cf-verified"><input type="checkbox" name="verified" value="1" defaultChecked={verifiedOnly} />✓ {t("f_verified")}</label>
        </div>
        <div className="cf-actions">
          <button className="btn btn-gold" type="submit">{t("f_show")}</button>
          <Link className="btn btn-ghost" href={withLang(lang, "/catalog")}>{t("f_reset")}</Link>
        </div>
      </form>

      {total === 0 ? (
        <p style={{ color: "var(--ink-soft)", padding: "30px 0" }}>{t("cat_empty")} <Link href={withLang(lang, "/catalog")} style={{ color: "var(--navy)", fontWeight: 600 }}>{t("f_reset")}</Link></p>
      ) : (
        <CatalogSplit buildings={mapBuildings} center={mapCenter} zoom={mapZoom} fit={fitMap} hiddenCount={hiddenCount}>
            <div className="cards">
              {/* stripPrivate — чтобы email и Telegram-id владельца не попадали в HTML страницы */}
              {pageUnits.map((u) => <PropertyCard key={u.id} unit={{ ...stripPrivate(u), verifiedDays: verifiedDays(u), market: priceEstimate(u, allUnits, rate) }} onMap />)}
            </div>
            {totalPages > 1 && (
              <nav className="pager" aria-label="Pagination">
                {page > 1 && <Link className="pg-arrow" href={qs("page", page - 1 > 1 ? String(page - 1) : "")} rel="prev" aria-label="prev">‹</Link>}
                {pageNums.map((n, i) => {
                  const gap = i > 0 && n - pageNums[i - 1] > 1;
                  return (
                    <span key={n} style={{ display: "contents" }}>
                      {gap && <span className="pg-dots">…</span>}
                      <Link className={"pg-num" + (n === page ? " active" : "")} href={qs("page", n > 1 ? String(n) : "")} aria-current={n === page ? "page" : undefined}>{n}</Link>
                    </span>
                  );
                })}
                {page < totalPages && <Link className="pg-arrow" href={qs("page", String(page + 1))} rel="next" aria-label="next">›</Link>}
              </nav>
            )}
        </CatalogSplit>
      )}

      {Object.keys(sp).length === 0 && (
        <section style={{ paddingBlock: "34px 6px" }}>
          <h2 style={{ color: "var(--navy)", fontSize: 20, marginBottom: 10 }}>{t("seo_cat_h")}</h2>
          <p style={{ color: "var(--ink-soft)", lineHeight: 1.7, maxWidth: 820 }}>{t("seo_cat_p")}</p>
        </section>
      )}
    </div>
  );
}
