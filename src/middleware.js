import { NextResponse } from "next/server";
import { DAILY_ENABLED } from "@/config";

// ───────────────────────────── Язык в адресе ─────────────────────────────
// С 21.09.2026 каждая страница живёт по трём адресам: /ru/…, /en/…, /ka/….
// Файлы маршрутов не переносили: middleware снимает префикс и переписывает запрос на
// прежний путь (/ru/catalog → /catalog), а язык передаёт заголовком x-bx-lang —
// его первым читает getLang(). Для посетителя адрес остаётся /ru/catalog.
//
// Зачем: Google обходит сайт из США, без cookie, и видел только английскую версию —
// русских и грузинских страниц для него не существовало. Теперь у каждого языка свой URL
// и hreflang (см. lib/i18nPath.altFor).
//
// Адрес без префикса (/catalog, старые ссылки из Telegram и подборок) → редирект на язык
// посетителя: cookie bxLang → домен .ge / страна GE → грузинский → СНГ → русский → английский.
const LANGS = ["ru", "en", "ka"];
const RU_GEO = new Set(["RU", "BY", "KZ", "KG", "TJ", "TM", "UZ", "AM", "AZ", "MD", "UA"]);
const LANG_RE = /^\/(ru|en|ka)(?=\/|$)/;

function pickLang(req) {
  const c = req.cookies.get("bxLang")?.value;
  if (LANGS.includes(c)) return c;
  const host = (req.headers.get("host") || "").toLowerCase();
  const country = req.headers.get("x-vercel-ip-country") || req.geo?.country || "";
  if (host.endsWith(".ge") || country === "GE") return "ka";
  if (RU_GEO.has(country)) return "ru";
  return "en";
}

// ───────────────────────────── Закрытая демо-витрина ─────────────────────────────
const COOKIE = "bx_demo";
const MAXAGE = 60 * 60 * 24 * 30; // 30 дней

function demo(req) {
  const key = process.env.DEMO_KEY || "";
  const provided = req.nextUrl.searchParams.get("key");
  const cookieVal = req.cookies.get(COOKIE)?.value;
  const allowed = !!key && (provided === key || cookieVal === key); // fail-closed
  if (!allowed) return new NextResponse("Not Found", { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  if (provided === key) res.cookies.set(COOKIE, key, { httpOnly: true, secure: true, sameSite: "lax", path: "/demo", maxAge: MAXAGE });
  return res;
}

// ───────────────────────────── Снятые объявления и дома (T-20261206-01) ─────────────────────────────
// Адрес /property/<slug> или /building/<slug>, которого нет среди живых: спрашиваем /api/seo/resolve
// и отвечаем сразу 301 (на дом или раздел по сделке и городу) или 410 Gone (страница /api/seo/gone).
// Живые адреса не трогаем: список живых slug берём из /api/seo/live (кэш 5 мин). Пока список не загружен
// или API не ответил — запрос идёт как раньше (страница сама даст 301 на дом или 404).
const DEAD_RE = /^\/(property|building)\/([^/]+)\/?$/;
const LIVE_TTL = 5 * 60_000;
let live = { at: 0, u: null, b: null, loading: null };

function refreshLive(origin) {
  if (live.loading) return live.loading;
  live.loading = fetch(`${origin}/api/seo/live`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j && j.ok && Array.isArray(j.u) && Array.isArray(j.b)) live = { at: Date.now(), u: new Set(j.u), b: new Set(j.b), loading: null };
      else live.loading = null;
    })
    .catch(() => { live.loading = null; });
  return live.loading;
}

async function deadCheck(req, event, inner, lang) {
  const m = DEAD_RE.exec(inner);
  if (!m) return null;
  if (!live.u || Date.now() - live.at > LIVE_TTL) {
    const p = refreshLive(req.nextUrl.origin);
    if (event && typeof event.waitUntil === "function") event.waitUntil(p);
  }
  if (!live.u) return null;
  const kind = m[1], slug = m[2];
  if ((kind === "property" ? live.u : live.b).has(slug)) return null;
  let r = null;
  try {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`${req.nextUrl.origin}/api/seo/resolve?k=${kind}&s=${encodeURIComponent(slug)}`, { signal: ctrl.signal });
    clearTimeout(tm);
    if (res.ok) r = await res.json();
  } catch (e) { return null; }
  if (!r) return null;
  if (r.action === "redirect" && typeof r.to === "string" && r.to.startsWith("/") && !r.to.startsWith("//")) {
    const target = req.nextUrl.clone();
    const [p, q] = r.to.split("?");
    target.pathname = `/${lang}${p}`;
    target.search = q ? `?${q}` : "";
    return NextResponse.redirect(target, 301);
  }
  if (r.action === "gone") {
    const g = req.nextUrl.clone();
    g.pathname = "/api/seo/gone";
    g.search = `?lang=${lang}`;
    const h = new Headers(req.headers);
    h.set("x-bx-lang", lang); // параметр запроса при rewrite может потеряться, язык дублируем заголовком
    return NextResponse.rewrite(g, { request: { headers: h } });
  }
  return null;
}

// T-20261206-02: адреса раздела «Посуточно» → долгосрочная аренда (пока DAILY_ENABLED=false).
const DAILY_OFF = { "/posutochno-batumi": "/arenda-batumi", "/posutochno-tbilisi": "/arenda-tbilisi" };

// Путь для проверки витрины: снимаем %-кодирование (до 3 слоёв), обратные и повторные слэши, регистр.
function normPath(p) {
  let s = p;
  for (let i = 0; i < 3; i++) {
    try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch (e) { break; }
  }
  return s.replace(/\\/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
}

export async function middleware(req, event) {
  const url = req.nextUrl;
  const { pathname } = url;

  if (normPath(pathname).startsWith("/demo")) return demo(req);
  // API, файлы Next и статика (адрес с точкой) раньше в middleware не попадали — поведение для них прежнее.
  if (/^\/(api|_next)/.test(pathname) || pathname.includes(".")) return NextResponse.next();

  const m = LANG_RE.exec(pathname);

  // T-20261206-02: раздел «Посуточно» выключен (DAILY_ENABLED в config.js) → 301 на долгосрочную аренду, сразу в языковую ветку.
  if (!DAILY_ENABLED) {
    const innerD = (m ? (pathname.replace(LANG_RE, "") || "/") : pathname).replace(/(.)\/+$/, "$1");
    const toD = DAILY_OFF[innerD] || (innerD === "/catalog" && url.searchParams.get("deal") === "daily" ? "/catalog" : null);
    if (toD) {
      const target = url.clone();
      target.pathname = `/${m ? m[1] : pickLang(req)}${toD}`;
      if (target.searchParams.get("deal") === "daily") target.searchParams.set("deal", "rent");
      return NextResponse.redirect(target, 301);
    }
  }
  const colToken = url.searchParams.get("c") || "";
  const isShared = (p) => p.startsWith("/c/") || (p.startsWith("/property/") && /^[A-Za-z0-9_-]{8,32}$/.test(colToken));

  // Ссылки подборок без префикса (/c/<token>, уже разосланные клиентам) отдаём СРАЗУ, без редиректа:
  // превью ссылок Telegram редирект не проходит и показывало главную сайта вместо подборки
  // (28.09.2026). Страницы подборок noindex — дублей для поисковиков это не создаёт.
  const sharedNoPrefix = !m && isShared(pathname);

  // Снятые объявления и дома: сразу 301/410, до языкового редиректа (без лишнего шага 308 → 404).
  {
    const innerEarly = m ? (pathname.replace(LANG_RE, "") || "/") : pathname;
    if (!isShared(innerEarly)) {
      const dead = await deadCheck(req, event, innerEarly, m ? m[1] : pickLang(req));
      if (dead) return dead;
    }
  }

  // Остальное без префикса → редирект на языковую ветку (параметры запроса сохраняем).
  if (!m && !sharedNoPrefix) {
    const lang = pickLang(req);
    const target = url.clone();
    target.pathname = pathname === "/" ? `/${lang}` : `/${lang}${pathname}`;
    return NextResponse.redirect(target, 308);
  }

  const lang = m ? m[1] : pickLang(req);
  const inner = m ? (pathname.replace(LANG_RE, "") || "/") : pathname;

  const headers = new Headers(req.headers);
  headers.set("x-bx-lang", lang);
  headers.set("x-bx-path", inner);

  // Режим презентации: публичная подборка и открытая из неё карточка объекта — без меню сайта.
  const bare = isShared(inner);
  if (bare) headers.set("x-bx-layout", "bare");

  let res;
  if (m) {
    const rewritten = url.clone();
    rewritten.pathname = inner;
    res = NextResponse.rewrite(rewritten, { request: { headers } });
  } else {
    res = NextResponse.next({ request: { headers } }); // подборка без префикса — путь уже внутренний
  }
  if (bare) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  // Язык из адреса — главнее старой cookie: обновляем её, чтобы редирект с корня вёл сюда же.
  if (m && req.cookies.get("bxLang")?.value !== lang) res.cookies.set("bxLang", lang, { path: "/", maxAge: 31536000, sameSite: "lax" });
  return res;
}

// Всё, кроме API, служебных файлов Next и статики (файлы с расширением: картинки, robots.txt, sitemap.xml…).
// Плюс три правила только ради закрытой витрины /demo (аудит T-20261129-15): основное правило пропускает
// адреса с точкой, поэтому файлы /demo/*.html открывались без ключа. «.html» и «%» ловят и закодированные
// варианты адреса (/demo%2Findex.html, /%64emo/…). Всё прочее, что попало сюда по этим правилам, middleware
// сразу отпускает (см. начало функции middleware).
export const config = { matcher: ["/demo/:path*", "/(.*\\.[hH][tT][mM][lL]?)", "/(.*%.*)", "/((?!api|_next|.*\\..*).*)"] };
