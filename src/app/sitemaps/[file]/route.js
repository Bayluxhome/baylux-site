import { sitemapParts, partEntries, urlsetXml } from "@/lib/sitemapData";

// T-20261206-01: часть sitemap: /sitemaps/buildings-N.xml, /sitemaps/property-N.xml (живые страницы 200).
export const revalidate = 600;

export async function GET(req, { params }) {
  const name = String(params.file || "").replace(/\.xml$/, "");
  const { parts } = await sitemapParts();
  const part = parts.find((p) => p.name === name);
  if (!part) return new Response("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
  return new Response(urlsetXml(partEntries(part)), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } });
}
