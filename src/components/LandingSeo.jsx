import Link from "next/link";
import { getLang } from "@/lib/serverLang";
import { withLang } from "@/lib/i18nPath";
import { t as tr, translitAddress, formatDate, cityLabel } from "@/lib/dict";
import { fmtMoney } from "@/data/data";
import { getUsdGel } from "@/lib/rate";
import { DAILY_ENABLED } from "@/config";

// T-20261206-01: текстовый блок посадочных страниц (аренда / посуточно / купить / недвижимость — Батуми, Тбилиси).
// Все цифры считаются здесь из переданных объявлений (текущая база сайта), ничего не зашито в текст:
// медиана и диапазон 25–75%, по комнатам, цена м² (продажа), дома и ЖК с наибольшим числом объявлений.
// Тексты — словарь (lx_<id>_guide, RU/EN/KA), в них подставляется только {n} — число объявлений раздела.
const MIN_STATS = 5; // меньше 5 объявлений — медиану не показываем (честная статистика)

const PAGES = {
  arb: "/arenda-batumi", pob: "/posutochno-batumi", kub: "/kupit-kvartiru-batumi", neb: "/nedvizhimost-batumi",
  art: "/arenda-tbilisi", pot: "/posutochno-tbilisi", kut: "/kupit-kvartiru-tbilisi", net: "/nedvizhimost-tbilisi",
};
const RELATED = {
  arb: ["pob", "kub", "neb", "art"], pob: ["arb", "kub", "neb", "pot"], kub: ["arb", "pob", "neb", "kut"], neb: ["arb", "pob", "kub", "net"],
  art: ["pot", "kut", "net", "arb"], pot: ["art", "kut", "net", "pob"], kut: ["art", "pot", "net", "kub"], net: ["art", "pot", "kut", "neb"],
};

function quant(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
const roundTo = (n, deal) => {
  if (n == null) return null;
  const step = deal === "sale" ? (n >= 100000 ? 1000 : 500) : deal === "rent" ? 10 : 1;
  return Math.round(n / step) * step;
};

function priceStats(units, rate, deal) {
  const usd = (u) => (u.priceNum > 0 ? (u.currency === "GEL" ? u.priceNum / rate : u.priceNum) : null);
  const vals = units.map(usd).filter((x) => x > 0).sort((a, b) => a - b);
  if (vals.length < MIN_STATS) return null;
  const out = { n: vals.length, med: roundTo(quant(vals, 0.5), deal), p25: roundTo(quant(vals, 0.25), deal), p75: roundTo(quant(vals, 0.75), deal) };
  if (deal === "sale") {
    const m2 = units.map((u) => { const v = usd(u); return v && u.area > 0 ? v / u.area : null; }).filter((x) => x > 0).sort((a, b) => a - b);
    if (m2.length >= MIN_STATS) out.m2 = Math.round(quant(m2, 0.5) / 10) * 10;
  }
  return out;
}

export default async function LandingSeo({ id, units, deal, city }) {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const L = (h) => withLang(lang, h);
  const rate = await getUsdGel();
  const money = (n) => fmtMoney(n, "USD");
  const date = formatDate(lang, new Date().toISOString());
  const per = deal ? t("lx_per_" + deal) : "";
  const fill = (s, m) => Object.entries(m).reduce((a, [k, v]) => a.split(`{${k}}`).join(String(v)), s);

  // Строки таблицы: по комнатам (раздел со сделкой) или по типам сделки (страница «Недвижимость»).
  const rows = [];
  if (deal) {
    const groups = [
      [t("lx_r_studio"), (u) => u.type === "Студия"],
      [fill(t("lx_r_n"), { n: 1 }), (u) => u.type !== "Студия" && u.rooms === 1],
      [fill(t("lx_r_n"), { n: 2 }), (u) => u.type !== "Студия" && u.rooms === 2],
      [fill(t("lx_r_max"), { n: 3 }), (u) => u.type !== "Студия" && u.rooms >= 3],
    ];
    for (const [label, f] of groups) {
      const g = units.filter(f);
      const st = priceStats(g, rate, deal);
      if (g.length) rows.push([label, g.length, st ? money(st.med) + per : "—"]);
    }
  } else {
    for (const d of ["sale", "rent", "daily"]) {
      const g = units.filter((u) => u.deal === d);
      const st = priceStats(g, rate, d);
      if (g.length) rows.push([t("deal_" + d), g.length, st ? money(st.med) + t("lx_per_" + d) : "—"]);
    }
  }
  const st = deal ? priceStats(units, rate, deal) : null;
  const saleSt = !deal ? priceStats(units.filter((u) => u.deal === "sale"), rate, "sale") : null;

  // Дома и ЖК раздела по числу объявлений (внутренние ссылки).
  const byB = new Map();
  for (const u of units) {
    const b = u.building;
    if (!b?.slug) continue;
    if (!byB.has(b.slug)) byB.set(b.slug, { b, n: 0 });
    byB.get(b.slug).n++;
  }
  const topB = [...byB.values()].filter((x) => x.n >= 2).sort((a, c) => c.n - a.n).slice(0, 12);

  const guide = t(`lx_${id}_guide`);
  return (
    <section className="landing-seo" style={{ marginTop: 44, maxWidth: 860 }}>
      <h2 style={{ color: "var(--navy)", marginBottom: 10 }}>{fill(t("lx_stats_h"), { date })}</h2>
      <p style={{ color: "var(--ink-soft)", lineHeight: 1.6, margin: "0 0 8px" }}>
        {fill(t("lx_stats_n"), { n: units.length })}{" "}
        {st ? fill(t("lx_stats_med"), { med: money(st.med), p25: money(st.p25), p75: money(st.p75), per }) : deal ? t("lx_stats_few") : ""}
        {st?.m2 ? " " + fill(t("lx_stats_m2"), { m2: money(st.m2) }) : ""}
        {saleSt?.m2 ? " " + fill(t("lx_stats_m2"), { m2: money(saleSt.m2) }) : ""}
      </p>
      {rows.length > 0 && (
        <table style={{ borderCollapse: "collapse", width: "100%", maxWidth: 520, margin: "10px 0 6px", fontSize: 15 }}>
          <thead>
            <tr>{[t("lx_tbl_type"), t("lx_tbl_n"), t("lx_tbl_med")].map((h) => <th key={h} style={{ textAlign: "left", padding: "8px 6px", borderBottom: "1px solid var(--line)", color: "var(--ink-soft)", fontWeight: 600 }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(([a, b, c]) => (
              <tr key={a}><td style={{ padding: "8px 6px", borderBottom: "1px solid var(--line)" }}>{a}</td><td style={{ padding: "8px 6px", borderBottom: "1px solid var(--line)" }}>{b}</td><td style={{ padding: "8px 6px", borderBottom: "1px solid var(--line)" }}>{c}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p style={{ color: "var(--ink-soft)", fontSize: 13, margin: "6px 0 0" }}>{t("lx_src")}</p>

      {topB.length > 0 && (
        <>
          <h3 style={{ color: "var(--navy)", margin: "26px 0 10px", fontSize: 18 }}>{t("lx_top_h")}</h3>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 14px" }}>
            {topB.map(({ b, n }) => {
              const name = (b.complex ? `${b.complex}, ` : "") + translitAddress(b["name_" + lang] || b.name, lang, b.kind);
              return <Link key={b.slug} href={L(`/building/${b.slug}`)} style={{ color: "var(--gold-dk)" }}>{name} <span style={{ color: "var(--ink-soft)" }}>· {n}</span></Link>;
            })}
          </div>
        </>
      )}

      {guide !== `lx_${id}_guide` && (
        <div className="landing-guide article-body" style={{ marginTop: 30 }} dangerouslySetInnerHTML={{ __html: fill(guide, { n: units.length, city: cityLabel(lang, city || "") }) }} />
      )}

      <h3 style={{ color: "var(--navy)", margin: "26px 0 10px", fontSize: 18 }}>{t("lx_rel_h")}</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 16px" }}>
        {(RELATED[id] || []).filter((k) => DAILY_ENABLED || (k !== "pob" && k !== "pot")).map((k) => <Link key={k} href={L(PAGES[k])} style={{ color: "var(--gold-dk)", fontWeight: 600 }}>{t("lx_l_" + k)} →</Link>)}
      </div>
    </section>
  );
}
