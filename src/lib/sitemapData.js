// T-20261206-01: данные для sitemap. Только живые страницы 200 (без снятых, редиректов и закрытых robots).
// lastmod реальный: у объявления — позднее из created_at и отметки «актуально» (verifiedAt), у дома — позднее
// из его объявлений, у разделов — самое свежее объявление сайта; у статичных страниц lastmod нет (не выдумываем).
// Части по CHUNK объектов (×3 языка ≤ 4 500 адресов в файле, лимит задачи 5 000).
import { getBuildingsList } from "@/data/source";
import { SITE_URL } from "@/config";
import { LANGS, withLang } from "@/lib/i18nPath";

export const CHUNK = 1500;

const ts = (v) => { const t = Date.parse(v || ""); return Number.isFinite(t) ? t : 0; };
export const unitTime = (u) => Math.max(ts(u.created_at), ts(u.verifiedAt));
const iso = (t) => (t ? new Date(t).toISOString() : undefined);

// Три языковые версии адреса с перекрёстными hreflang.
export function entry(path, lastModified, priority) {
  const languages = Object.fromEntries(LANGS.map((l) => [l, `${SITE_URL}${withLang(l, path)}`]));
  return LANGS.map((l) => ({ url: `${SITE_URL}${withLang(l, path)}`, lastModified, priority, alternates: { languages } }));
}

export async function sitemapParts() {
  const list = await getBuildingsList();
  const buildings = list.map((b) => ({ slug: b.slug, t: Math.max(0, ...b.units.map(unitTime)) }));
  const units = [];
  for (const b of list) for (const u of b.units) units.push({ slug: u.slug, t: unitTime(u) });
  const newest = Math.max(0, ...units.map((u) => u.t));
  const parts = [];
  for (let i = 0; i * CHUNK < buildings.length; i++) parts.push({ name: `buildings-${i + 1}`, kind: "building", items: buildings.slice(i * CHUNK, (i + 1) * CHUNK) });
  for (let i = 0; i * CHUNK < units.length; i++) parts.push({ name: `property-${i + 1}`, kind: "property", items: units.slice(i * CHUNK, (i + 1) * CHUNK) });
  return { parts, newest };
}

const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function urlsetXml(entries) {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'];
  for (const e of entries) {
    out.push("<url>", `<loc>${xmlEsc(e.url)}</loc>`);
    for (const [l, href] of Object.entries(e.alternates?.languages || {})) out.push(`<xhtml:link rel="alternate" hreflang="${l}" href="${xmlEsc(href)}" />`);
    if (e.lastModified) out.push(`<lastmod>${iso(ts(e.lastModified)) || e.lastModified}</lastmod>`);
    if (e.priority != null) out.push(`<priority>${e.priority}</priority>`);
    out.push("</url>");
  }
  out.push("</urlset>");
  return out.join("\n");
}

export function partEntries(part) {
  const pr = part.kind === "building" ? 0.8 : 0.7;
  const out = [];
  for (const it of part.items) out.push(...entry(`/${part.kind}/${it.slug}`, iso(it.t), pr));
  return out;
}

export { iso };
