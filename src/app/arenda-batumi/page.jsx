import Link from "next/link";
import PropertyCard from "@/components/PropertyCard";
import LeadButton from "@/components/LeadButton";
import LandingSeo from "@/components/LandingSeo";
import { getAllUnits } from "@/data/source";
import { stripPrivate } from "@/lib/privacy";
import { getLang } from "@/lib/serverLang";
import { altFor, withLang } from "@/lib/i18nPath";
import { t as tr } from "@/lib/dict";
import { DAILY_ENABLED } from "@/config";

export const revalidate = 300;

export async function generateMetadata() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  return {
    title: t("ar_mt"),
    description: t("ar_md"),
    alternates: altFor(lang, "/arenda-batumi"),
    openGraph: { title: t("ar_mt"), description: t("ar_md"), type: "website", url: withLang(lang, "/arenda-batumi"), images: ["/hero-batumi.jpg"] },
  };
}

export default async function ArendaBatumiPage() {
  const lang = getLang();
  const t = (k) => tr(lang, k);

  let units = await getAllUnits();
  units = units.filter((u) => u.deal === "rent" && u.building?.district === "Батуми");
  const shown = units.slice(0, 24);

  // FAQ: ar_faq_q1..q7, пока ключи есть в словаре (T-20261206-01: добавлены 4–6).
  const faq = [];
  for (let i = 1; i <= 7; i++) {
    const q = t("ar_faq_q" + i), a = t("ar_faq_a" + i);
    if (q !== "ar_faq_q" + i && a !== "ar_faq_a" + i) faq.push([q, a]);
  }
  const faqJson = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map(([q, a]) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
  const breadcrumbJson = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Baylux", item: `https://bayluxhome.com/${lang}` },
      { "@type": "ListItem", position: 2, name: t("ar_h1"), item: `https://bayluxhome.com/${lang}/arenda-batumi` },
    ],
  };

  return (
    <div className="wrap" style={{ paddingBlock: "26px 56px" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJson) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJson) }} />

      <div className="crumbs">
        <Link href={withLang(lang, "/")}>{t("crumb_home")}</Link> · <Link href={withLang(lang, "/catalog?deal=rent")}>{t("nav_rent")}</Link> · <span>{t("ar_list_h")}</span>
      </div>

      <h1 style={{ color: "var(--navy)", marginTop: 8, maxWidth: 820 }}>{t("ar_h1")}</h1>
      <p style={{ color: "var(--ink-soft)", fontSize: 16, maxWidth: 820, lineHeight: 1.6, marginTop: 10 }}>{t("ar_intro")}</p>

      <ul style={{ margin: "16px 0 6px", paddingLeft: 0, listStyle: "none", display: "grid", gap: 8, maxWidth: 820 }}>
        {[t("ar_b1"), t("ar_b2"), t("ar_b3")].map((b, i) => (
          <li key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", color: "var(--ink)", fontSize: 15 }}>
            <span style={{ color: "var(--gold-dk)", fontWeight: 800 }}>✓</span>{b}
          </li>
        ))}
      </ul>

      {DAILY_ENABLED && <p style={{ margin: "8px 0 22px", fontSize: 15 }}>
        <Link href={withLang(lang, "/posutochno-batumi")} style={{ color: "var(--gold-dk)", fontWeight: 600 }}>{t("ar_daily_q")} →</Link>
      </p>}

      <h2 style={{ color: "var(--navy)", margin: "10px 0 14px" }}>{t("ar_list_h")}</h2>

      {shown.length === 0 ? (
        <p style={{ color: "var(--ink-soft)", maxWidth: 700 }}>{t("ar_empty")}</p>
      ) : (
        <>
          <div className="cards">
            {shown.map((u) => <PropertyCard key={u.id} unit={stripPrivate(u)} />)}
          </div>
          {units.length > shown.length && (
            <div style={{ marginTop: 22, textAlign: "center" }}>
              <Link className="btn btn-ghost" href={withLang(lang, "/catalog?deal=rent&city=" + encodeURIComponent("Батуми"))}>{t("ld_all")}</Link>
            </div>
          )}
        </>
      )}

      <LandingSeo id="arb" units={units} deal="rent" city="Батуми" />

      <section style={{ marginTop: 44, maxWidth: 820 }}>
        <h2 style={{ color: "var(--navy)", marginBottom: 14 }}>{t("ar_faq_h")}</h2>
        {faq.map(([q, a], i) => (
          <div key={i} style={{ borderTop: "1px solid var(--line)", padding: "14px 0" }}>
            <h3 style={{ color: "var(--navy)", fontSize: 16, margin: "0 0 6px" }}>{q}</h3>
            <p style={{ color: "var(--ink-soft)", margin: 0, lineHeight: 1.6 }}>{a}</p>
          </div>
        ))}
      </section>

      <section style={{ marginTop: 40, background: "var(--cream)", borderRadius: 16, padding: "26px 24px", textAlign: "center" }}>
        <h2 style={{ color: "var(--navy)", margin: "0 0 14px" }}>{t("ar_cta_h")}</h2>
        <LeadButton className="btn btn-gold" type={t("nav_rent")} typeKey="landing" object={t("ar_list_h")} title={t("ar_cta_btn")} source="landing">{t("ar_cta_btn")}</LeadButton>
      </section>
    </div>
  );
}
