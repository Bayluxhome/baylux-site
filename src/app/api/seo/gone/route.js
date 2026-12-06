import { t as tr } from "@/lib/dict";

// T-20261206-01: ответ 410 Gone для снятых объявлений и домов, которых нет в базе.
// Сюда переписывает middleware (адрес в браузере остаётся прежним), статус 410 доходит до Google.
export const dynamic = "force-dynamic";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function GET(req) {
  const q = req.headers.get("x-bx-lang") || req.nextUrl.searchParams.get("lang");
  const lang = ["ru", "en", "ka"].includes(q) ? q : "en";
  const t = (k) => esc(tr(lang, k));
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${t("gone_h")} — Baylux</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#faf8f3;color:#14213d}main{max-width:560px;margin:12vh auto;padding:0 16px;text-align:center}h1{font-size:26px;margin:0 0 12px}p{color:#555;line-height:1.6}a{display:inline-block;margin:8px 6px;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600}.g{background:#c9a14a;color:#fff}.o{border:1px solid #c9a14a;color:#8a6d2b}</style></head>
<body><main><h1>${t("gone_h")}</h1><p>${t("gone_p")}</p><a class="g" href="/${lang}/catalog">${t("gone_cat")}</a><a class="o" href="/${lang}">${t("gone_home")}</a></main></body></html>`;
  return new Response(html, { status: 410, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex", "Cache-Control": "private, no-store" } });
}
