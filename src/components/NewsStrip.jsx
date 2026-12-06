import Link from "next/link";
import { withLang } from "@/lib/i18nPath";
import { supa } from "@/lib/supabase";
import { getLang } from "@/lib/serverLang";
import { t as tr, newsField, formatDate } from "@/lib/dict";

function fmtDate(s, lang) {
  // formatDate: для ka Intl отдаёт русские месяцы (нет данных локали) — там свой список.
  return formatDate(lang, s);
}

export default async function NewsStrip() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  let rows = [];
  if (supa) {
    const { data } = await supa.from("news").select("*").eq("published", true).order("created_at", { ascending: false }).limit(3);
    rows = data || [];
  }
  if (!rows.length) return null;

  return (
    <section className="wrap" style={{ paddingBlock: "10px 30px" }}>
      <div className="sec-head">
        <div><h2>{t("news_h")}</h2><p>{t("news_strip_p")}</p></div>
        <Link className="btn btn-ghost" href={withLang(lang, "/news")}>{t("news_all")}</Link>
      </div>
      <div className="news-grid">
        {rows.map((n) => (
          <Link key={n.id} href={withLang(lang, `/news/${n.id}`)} className="news-card">
            <div className="news-img"><img src={n.image || "/hero-batumi.jpg"} alt={newsField(n, "title", lang)} loading="lazy" /></div>
            <div className="news-body">
              <div className="news-date">{fmtDate(n.created_at, lang)}</div>
              <h3 className="news-title">{newsField(n, "title", lang)}</h3>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
