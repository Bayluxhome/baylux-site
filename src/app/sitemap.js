import { supa } from "@/lib/supabase";
import { ARTICLES } from "@/data/articles";
import { entry, sitemapParts, iso } from "@/lib/sitemapData";
import { DAILY_ENABLED } from "@/config";

// /sitemap.xml — основные страницы: разделы, посадочные, блог, новости, новостройки.
// Дома и объявления — отдельными файлами /sitemaps/buildings-N.xml и /sitemaps/property-N.xml,
// все вместе перечислены в индексе /sitemap-index.xml (T-20261206-01: >5 000 адресов делим на части).
// lastmod: у разделов с объявлениями — самое свежее объявление, у статичных страниц не ставим.
export const revalidate = 600;

export default async function sitemap() {
  const { newest } = await sitemapParts();
  const fresh = iso(newest);
  const urls = [
    ...entry("/", fresh, 1),
    ...entry("/catalog", fresh, 0.9),
    ...entry("/catalog?deal=sale", fresh, 0.9),
    ...entry("/catalog?deal=rent", fresh, 0.9),
    ...(DAILY_ENABLED ? entry("/catalog?deal=daily", fresh, 0.8) : []), // T-20261206-02
    ...entry("/nedvizhimost-batumi", fresh, 1),
    ...entry("/arenda-batumi", fresh, 0.9),
    ...entry("/kupit-kvartiru-batumi", fresh, 0.9),
    ...entry("/apartamenty-batumi", fresh, 0.9),
    ...(DAILY_ENABLED ? entry("/posutochno-batumi", fresh, 0.9) : []),
    ...entry("/novostroyki", fresh, 0.9),
    ...entry("/novostroyki-batumi", fresh, 0.8),
    ...entry("/nedvizhimost-tbilisi", fresh, 0.9),
    ...entry("/kupit-kvartiru-tbilisi", fresh, 0.9),
    ...entry("/arenda-tbilisi", fresh, 0.9),
    ...(DAILY_ENABLED ? entry("/posutochno-tbilisi", fresh, 0.8) : []),
    // /property-management и /cleaning скрыты (решение Дмитрия 18.11 02:36 Тб)
    ...entry("/realtors", undefined, 0.6),
    ...entry("/about", undefined, 0.5),
    ...entry("/contacts", undefined, 0.5),
    ...entry("/news", undefined, 0.6),
    ...entry("/blog", undefined, 0.7),
  ];
  for (const a of ARTICLES) urls.push(...entry(`/blog/${a.slug}`, new Date(a.date), 0.6));
  if (supa) {
    try {
      const { data } = await supa.from("news").select("id,created_at").eq("published", true);
      for (const n of data || []) urls.push(...entry(`/news/${n.id}`, new Date(n.created_at), 0.5));
      // Новостройки — только опубликованные ЖК
      const { data: cx } = await supa.from("complexes").select("slug, updated_at").eq("status", "published");
      for (const c of cx || []) urls.push(...entry(`/novostroyki/${c.slug}`, c.updated_at ? new Date(c.updated_at) : undefined, 0.8));
    } catch (e) { /* ignore */ }
  }
  return urls;
}
