// Манифест приложения Baylux (T-20261129-06, этап 2): ОДНО приложение на весь сайт.
// Адрес: /app.webmanifest?lang=ru|en|ka. Приложение открывается на главной своего языка (Tati с микрофоном).
// id прежний («/admin», как у приложения админки этапа 1): уже установленные значки сотрудников
// становятся этим же приложением, а не вторым. Запросы не перехватываются, офлайна нет.
import { t as tr } from "@/lib/dict";

export const dynamic = "force-dynamic";
const LANGS = ["ru", "en", "ka"];
const ICON = [{ src: "/admin-app/icon-192.png", sizes: "192x192", type: "image/png" }];

export async function GET(req) {
  const q = new URL(req.url).searchParams.get("lang");
  const lang = LANGS.includes(q) ? q : "ru";
  const t = (k) => tr(lang, k);
  const body = {
    id: "/admin",
    name: "Baylux Home",
    short_name: "Baylux",
    description: t("app_desc"),
    lang,
    dir: "ltr",
    start_url: `/${lang}`,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    theme_color: "#01274B",
    background_color: "#01274B",
    categories: ["business", "lifestyle"],
    icons: [
      { src: "/admin-app/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/admin-app/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/admin-app/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/admin-app/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Tati", url: `/${lang}#tati`, icons: ICON },
      { name: t("app_sc_cab"), url: `/${lang}/my`, icons: ICON },
      { name: t("app_sc_day"), url: `/${lang}/admin/day`, icons: ICON },
    ],
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
