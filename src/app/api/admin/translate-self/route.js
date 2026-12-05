// Прогон недостающих переводов описаний (T-20261205-02, «да» Дмитрия 05.12 21:20).
// Только опубликованные (status approved) объявления собственников/агентов/команды (source self_owner / self_agent / team), не парсинг.
// Переводит Claude Haiku (lib/translate.js) и пишет ТОЛЬКО пустые колонки desc_ru/desc_en/desc_ka. Оригинал и заполненные переводы не трогает.
// GET → dry-run (сколько нужно, ничего не пишет и не тратит). POST ?live=1&limit=N → переводит N объявлений (до 25 за вызов),
// отчёт: токены и $ (Haiku 5.5: $0.10 / $0.50 за 1M). ?id=<uuid> — одно объявление. Только суперадмин.
import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { supa, fetchAll } from "@/lib/supabase";
import { revalidateListings } from "@/lib/cache";
import { sourceOf } from "@/lib/adminListings";
import { translateDescriptions, translateUsage, resetTranslateUsage, PRICE_IN, PRICE_OUT } from "@/lib/translate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SELF = new Set(["self_owner", "self_agent", "team"]);
const LANGS = ["ru", "en", "ka"];
const empty = (v) => !v || !String(v).trim();

async function run(req, write) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(session)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  const url = new URL(req.url);
  const live = write && url.searchParams.get("live") === "1";
  const limit = Math.min(parseInt(url.searchParams.get("limit") || "10", 10) || 10, 25);
  const onlyId = url.searchParams.get("id");
  const skip = new Set(String(url.searchParams.get("skip") || "").split(",").filter(Boolean)); // не переведённые в прошлых вызовах

  const rows = await fetchAll("listings", "id, status, lang, about, desc_ru, desc_en, desc_ka, owner_email, seller_type, batch_id, source_url",
    (q) => (onlyId ? q.eq("id", onlyId) : q.eq("status", "approved")));
  const need = rows.filter((r) => SELF.has(sourceOf(r))).map((r) => {
    const src = LANGS.includes(r.lang) ? r.lang : "ru";
    const text = String(r["desc_" + src] || r.about || "").trim();
    const missing = LANGS.filter((l) => l !== src && empty(r["desc_" + l]));
    return { r, src, text, missing };
  }).filter((x) => x.text && x.missing.length);
  const todo = need.filter((x) => !skip.has(String(x.r.id)));
  const chars = todo.reduce((s, x) => s + x.text.length * x.missing.length, 0);

  if (!live) {
    return Response.json({
      ok: true, mode: "dry-run (ничего не записано, ничего не потрачено)", publishedSelfNeedTranslation: need.length, left: todo.length,
      charsToTranslate: chars, sample: todo.slice(0, 15).map((x) => ({ id: x.r.id, src: x.src, missing: x.missing.join("/"), len: x.text.length })),
    }, { headers: { "Cache-Control": "no-store" } });
  }

  resetTranslateUsage();
  const targets = todo.slice(0, limit);
  const done = [], failed = [];
  let updated = 0;
  const CONC = 5;
  for (let i = 0; i < targets.length; i += CONC) {
    const res = await Promise.all(targets.slice(i, i + CONC).map(async (x) => {
      const t = await translateDescriptions(x.text, x.src, { only: x.missing }).catch(() => ({}));
      const upd = {};
      for (const l of x.missing) if (t["desc_" + l]) upd["desc_" + l] = t["desc_" + l];
      if (empty(x.r["desc_" + x.src])) upd["desc_" + x.src] = x.text; // оригинал в свою колонку, если её не было
      return { x, upd };
    }));
    for (const { x, upd } of res) {
      const got = x.missing.filter((l) => upd["desc_" + l]);
      if (!got.length) { failed.push({ id: x.r.id, missing: x.missing.join("/") }); continue; }
      const { error } = await supa.from("listings").update(upd).eq("id", x.r.id);
      if (error) { failed.push({ id: x.r.id, error: error.message }); continue; }
      updated++;
      done.push({ id: x.r.id, src: x.src, added: got.join("/"), notGot: x.missing.filter((l) => !upd["desc_" + l]).join("/") });
    }
  }
  if (updated > 0) revalidateListings();
  const u = translateUsage();
  const perListing = updated ? u.usd / updated : 0;
  return Response.json({
    ok: true, mode: "LIVE (записано)", model: process.env.TRANSLATE_MODEL || process.env.HAIKU_LISTING_MODEL || "claude-haiku-5-5",
    left: todo.length, processed: targets.length, updated, failedCount: failed.length,
    tokens: { calls: u.calls, input: u.input, output: u.output, errors: u.errors }, usd: u.usd,
    price: { inPerM: PRICE_IN * 1e6, outPerM: PRICE_OUT * 1e6 },
    estimateLeftUsd: +(perListing * Math.max(0, todo.length - targets.length)).toFixed(4),
    done, failed,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(req) { return run(req, false); }
export async function POST(req) { return run(req, true); }
