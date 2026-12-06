import Link from "next/link";
import { supa } from "@/lib/supabase";
import { getLang } from "@/lib/serverLang";
import { altFor, withLang } from "@/lib/i18nPath";
import { t as tr, newsField, formatDate } from "@/lib/dict";

export const revalidate = 120;
export async function generateMetadata() {
  const lang = getLang();
  return {
    title: "Новости Baylux — недвижимость в Батуми и Грузии",
    description: "Новости Baylux: новые проекты и новостройки, обновления сервиса, открытие офисов и выход на новые рынки в Грузии.",
    alternates: altFor(lang, "/news"),
  };
}

function fmtDate(s, lang) {
  // formatDate: для ka Intl отдаёт русские месяцы (нет данных локали) — там свой список.
  return formatDate(lang, s);
}

export default async function NewsPage() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  let rows = [];
  if (supa) {
    const { data } = await supa.from("news").select("*").eq("published", true).order("created_at", { ascending: false });
    rows = data || [];
  }

  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("news_h")}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "8px 0 24px", lineHeight: 1.6, maxWidth: 720 }}>{t("news_p")}</p>

      {rows.length === 0 ? (
        <p style={{ color: "var(--ink-soft)" }}>{t("news_empty")}</p>
      ) : (
        <div className="news-grid">
          {rows.map((n) => (
            <Link key={n.id} href={withLang(lang, `/news/${n.id}`)} className="news-card">
              <div className="news-img"><img src={n.image || "/hero-batumi.jpg"} alt={newsField(n, "title", lang)} loading="lazy" /></div>
              <div className="news-body">
                <div className="news-date">{fmtDate(n.created_at, lang)}</div>
                <h2 className="news-title">{newsField(n, "title", lang)}</h2>
                <p className="news-excerpt">{newsField(n, "body", lang).slice(0, 140)}…</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
