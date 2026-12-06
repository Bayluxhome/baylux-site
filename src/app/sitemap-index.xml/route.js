import { SITE_URL } from "@/config";
import { sitemapParts, iso } from "@/lib/sitemapData";

// T-20261206-01: индекс sitemap — основной /sitemap.xml + части домов и объявлений (каждая ≤ 4 500 адресов).
export const revalidate = 600;

export async function GET() {
  const { parts, newest } = await sitemapParts();
  const items = [`${SITE_URL}/sitemap.xml`, ...parts.map((p) => `${SITE_URL}/sitemaps/${p.name}.xml`)];
  const lm = iso(newest);
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...items.map((u) => `<sitemap><loc>${u}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ""}</sitemap>`), "</sitemapindex>"].join("\n");
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } });
}
