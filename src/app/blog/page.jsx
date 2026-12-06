import Link from "next/link";
import { ARTICLES, articleField } from "@/data/articles";
import { getLang } from "@/lib/serverLang";
import { altFor, withLang } from "@/lib/i18nPath";
import { t as tr, formatDate } from "@/lib/dict";

export async function generateMetadata() {
  const lang = getLang();
  return {
    title: "Статьи о недвижимости в Грузии и Батуми — Baylux",
    description: "Гид по аренде и покупке недвижимости в Батуми и Тбилиси: цены по районам, новостройки с инфраструктурой, посуточная аренда и доходность. Статьи от команды Baylux.",
    alternates: altFor(lang, "/blog"),
  };
}

function fmtDate(s, lang) {
  // formatDate: для ka Intl отдаёт русские месяцы (нет данных локали) — там свой список.
  return formatDate(lang, s);
}

export default function BlogPage() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  const items = [...ARTICLES].sort((a, b) => (a.date < b.date ? 1 : -1));

  return (
    <div className="wrap" style={{ paddingBlock: "30px 50px" }}>
      <h1 style={{ color: "var(--navy)" }}>{t("blog_h")}</h1>
      <p style={{ color: "var(--ink-soft)", margin: "8px 0 24px", lineHeight: 1.6, maxWidth: 720 }}>{t("blog_p")}</p>

      <div className="news-grid">
        {items.map((a) => (
          <Link key={a.slug} href={withLang(lang, `/blog/${a.slug}`)} className="news-card">
            {a.image && <div className="news-img"><img src={a.image} alt={articleField(a, "title", lang)} loading="lazy" /></div>}
            <div className="news-body">
              <div className="news-date">{fmtDate(a.date, lang)}</div>
              <h2 className="news-title">{articleField(a, "title", lang)}</h2>
              <p className="news-excerpt">{articleField(a, "excerpt", lang)}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
