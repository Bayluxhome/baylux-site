// T-20261206-01 (Дмитрий 06.12): снятые объявления и дома вместо 404.
// Порядок для /property/<slug>, которого нет в каталоге:
//   1) дом с тем же адресом жив → 301 на дом (как раньше, buildingForDeadUnit);
//   2) объявление есть в базе в любом статусе (снято, в архиве) → 301 на раздел по сделке и городу
//      (аренда/посуточно/купить Батуми или Тбилиси, иначе каталог по сделке);
//   3) иначе → 410 Gone.
// Для /building/<slug>: старый адрес дома → новый; дом есть в базе → раздел по городу и сделке; иначе 410.
// Из базы только читаем (status любой), ничего не меняем и не удаляем.
import { supa, fetchAll } from "@/lib/supabase";
import { slugify, cleanAddress } from "@/data/sheet";
import { normDeal } from "@/lib/classify";
import { DAILY_ENABLED } from "@/config";
import { findUnit, findBuilding, buildingForDeadUnit, legacyBuildingSlug, getUnitsForSearch } from "@/data/source";

const LANDING = {
  "Батуми": { sale: "/kupit-kvartiru-batumi", rent: "/arenda-batumi", daily: "/posutochno-batumi", all: "/nedvizhimost-batumi" },
  "Тбилиси": { sale: "/kupit-kvartiru-tbilisi", rent: "/arenda-tbilisi", daily: "/posutochno-tbilisi", all: "/nedvizhimost-tbilisi" },
};

export function landingFor(city, deal) {
  if (deal === "daily" && !DAILY_ENABLED) deal = "rent"; // T-20261206-02: посуточно скрыто → долгосрочная аренда, без лишнего 301
  const L = LANDING[city];
  if (L && deal && L[deal]) return L[deal];
  if (L) return L.all;
  if (["sale", "rent", "daily"].includes(deal)) return `/catalog?deal=${deal}`;
  return "/catalog";
}

// Архив всей базы: slug объявления → {deal, city}; slug дома → {city, deals}. Строится один раз на инстанс
// при первом запросе снятого адреса и живёт 6 ч (снятые объявления не «оживают» часто).
const ARCHIVE_TTL = 6 * 3600_000;
let archive = { at: 0, promise: null };

async function buildArchive() {
  const rows = await fetchAll("listings", "building_name,complex,type,price,deal,district", (q) => q.order("created_at", { ascending: false }), 60);
  const units = new Map();
  const buildings = new Map();
  for (const r of rows) {
    const deal = normDeal(r.deal) || "";
    const city = String(r.district || "").trim();
    const name = cleanAddress(r.building_name) || "Объект";
    const us = slugify(name + "-" + (r.type || "") + "-" + (r.price || ""));
    if (!units.has(us)) units.set(us, { deal, city });
    const cx = String(r.complex || "").trim();
    for (const bs of new Set([slugify(cx ? `${cx} ${name}` : name), slugify(name)])) {
      if (!buildings.has(bs)) buildings.set(bs, { city, deals: new Set() });
      if (deal) buildings.get(bs).deals.add(deal);
    }
  }
  return { units, buildings, rows: rows.length };
}

function getArchive() {
  const now = Date.now();
  if (archive.promise && now - archive.at < ARCHIVE_TTL) return archive.promise;
  const p = buildArchive().catch((e) => { archive = { at: 0, promise: null }; throw e; });
  archive = { at: now, promise: p };
  return p;
}

// Кандидаты slug: как есть, без хвоста id (…-a1b2c3) и без хвоста -2/-3 у домов.
function variants(slug) {
  const out = [slug];
  const m1 = /^(.+)-[a-z0-9]{6}$/.exec(slug);
  if (m1 && /\d/.test(slug.slice(-6))) out.push(m1[1]);
  const m2 = /^(.+)-\d{1,2}$/.exec(slug);
  if (m2) out.push(m2[1]);
  return out;
}

// kind: "property" | "building". Ответ: {action:"live"} | {action:"redirect", to:"/путь без языка"} | {action:"gone"}
export async function resolveDead(kind, rawSlug) {
  let slug = String(rawSlug || "");
  try { slug = decodeURIComponent(slug); } catch { /* как есть */ }
  if (/[^a-z0-9-]/.test(slug)) slug = slugify(slug);
  if (!slug) return { action: "gone" };
  // Снимок каталога неполный (сбой Supabase) — ничего не решаем, страница ответит сама.
  const { meta } = await getUnitsForSearch();
  if (meta && meta.ok === false) return { action: "live" };
  if (kind === "property") {
    if (await findUnit(slug)) return slug === rawSlug ? { action: "live" } : { action: "redirect", to: `/property/${slug}` };
    const b = await buildingForDeadUnit(slug);
    if (b) return { action: "redirect", to: `/building/${b}` };
    if (!supa) return { action: "gone" };
    const { units } = await getArchive();
    for (const v of variants(slug)) {
      const hit = units.get(v);
      if (hit) return { action: "redirect", to: landingFor(hit.city, hit.deal) };
    }
    return { action: "gone" };
  }
  if (kind === "building") {
    if (await findBuilding(slug)) return slug === rawSlug ? { action: "live" } : { action: "redirect", to: `/building/${slug}` };
    const moved = await legacyBuildingSlug(slug);
    if (moved) return { action: "redirect", to: `/building/${moved}` };
    if (!supa) return { action: "gone" };
    const { buildings } = await getArchive();
    for (const v of variants(slug)) {
      const hit = buildings.get(v);
      if (hit) return { action: "redirect", to: landingFor(hit.city, hit.deals.size === 1 ? [...hit.deals][0] : "") };
    }
    return { action: "gone" };
  }
  return { action: "live" };
}
