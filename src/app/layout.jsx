import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import LeadModal from "@/components/LeadModal";
import CookieConsent from "@/components/CookieConsent";
import AnalyticsConsent from "@/components/AnalyticsConsent";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import MetaPixel from "@/components/MetaPixel";
import VisitTracker from "@/components/VisitTracker";
import UtmCapture from "@/components/UtmCapture";
import ChatWidget from "@/components/ChatWidget";
import AppShell from "@/components/AppShell";
import AppBanner from "@/components/AppBanner";
import CurrencyManager from "@/components/CurrencyManager";
import { FilterProvider } from "@/components/FilterContext";
import { LangProvider } from "@/components/LangContext";
import { getUsdGel } from "@/lib/rate";
import { getCityCounts } from "@/data/source";
import { headers } from "next/headers";
import { getLang } from "@/lib/serverLang";
import { t as tr } from "@/lib/dict";
import { SITE_URL } from "@/config";
import { orgJsonLd, serializeJsonLd } from "@/lib/jsonld";
import { altFor } from "@/lib/i18nPath";

// Метаданные зависят от языка посетителя (getLang: cookie/домен/гео), поэтому это функция,
// а не статический объект. Иначе грузинский посетитель видел бы грузинский сайт, но русский
// заголовок во вкладке и в поиске — нарушение правила «без хардкода одного языка».
const OG_LOCALE = { ru: "ru_RU", en: "en_US", ka: "ka_GE" };

export async function generateMetadata() {
  const lang = getLang();
  const t = (k) => tr(lang, k);
  // Канонический адрес и hreflang — по пути без префикса (x-bx-path от middleware).
  // Страницы со своим alternates переопределяют этот блок целиком через altFor(lang, path).
  const path = headers().get("x-bx-path") || "/";
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: t("meta_home_t"), template: "%s — Baylux" },
    description: t("meta_home_d"),
    alternates: altFor(lang, path),
    // Приложение Baylux (T-20261129-06, этап 2): один манифест на весь сайт, старт на главной своего языка.
    // Service worker к страницам не подключается (только в установленном приложении и при включении уведомлений).
    manifest: `/app.webmanifest?lang=${lang}`,
    appleWebApp: { capable: true, title: "Baylux", statusBarStyle: "default" },
    openGraph: {
      title: t("meta_og_t"),
      description: t("meta_og_d"),
      type: "website",
      locale: OG_LOCALE[lang] || "ka_GE",
      siteName: "Baylux Home",
      url: `${SITE_URL}/${lang}`,
      images: [{ url: "/hero-batumi.jpg", width: 1200, height: 630, alt: t("meta_og_t") }],
    },
    twitter: {
      card: "summary_large_image",
      title: t("meta_og_t"),
      description: t("meta_og_d"),
      images: ["/hero-batumi.jpg"],
    },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
  };
}

export default async function RootLayout({ children }) {
  // «Голый» режим (публичная подборка /c/<token>): без глобальных Header/Footer — заголовок
  // ставит middleware, поэтому меню нет уже в серверном HTML и оно не мелькает до гидрации.
  // Провайдеры, валюта, форма заявки, аналитика и cookie-согласие сохраняются.
  const bare = headers().get("x-bx-layout") === "bare";
  const rate = await getUsdGel();
  const cityCounts = bare ? null : await getCityCounts(); // счётчики нужны только меню
  // Язык по умолчанию по домену/рынку (.ge→ka, .com→en, Грузия→ka) + уважение cookie.
  const initialLang = getLang();
  // Тёмная шапка с белым логотипом на главной с Tati (T-20261128-06): класс ставим на сервере, чтобы шапка
  // не мигала; при переходах без перезагрузки его ставит и снимает сам компонент TatiHome.
  const bxPath = headers().get("x-bx-path") || "";
  const tatiHome = bxPath === "/admin/tati-lab" || (bxPath === "/" && process.env.HOME_TATI === "on");
  return (
    <html lang={initialLang}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className={tatiHome ? "th-on" : undefined}>
        {/* Организация: одна сущность с @id (переиспользуется в JSON-LD объектов); areaServed — Грузия, address — офис в Батуми */}
        {!bare && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(orgJsonLd(initialLang)) }} />}
        <LangProvider initial={initialLang}>
          <FilterProvider>
            <CurrencyManager rate={rate} />
            {/* Полоска «Установить приложение» над шапкой: только телефон в браузере, не в установленном приложении (T-20261129-06 п. 8) */}
            {!bare && <AppBanner />}
            {!bare && <Header cityCounts={cityCounts} />}
            <main>{children}</main>
            {!bare && <Footer />}
            <LeadModal />
            <CookieConsent />
            <AnalyticsConsent />
            <GoogleAnalytics />
            <MetaPixel />
            <VisitTracker />
            <UtmCapture />
            {/* Чат Tati: с 28.11 виден всем посетителям («да» Дмитрия). Выключить: CHAT_WIDGET=off в Vercel */}
            {!bare && <ChatWidget enabled={process.env.CHAT_WIDGET !== "off"} />}
            {/* Приложение: нижняя панель и service worker только в установленном приложении; у обычных посетителей ничего не рисует */}
            {!bare && <AppShell />}
          </FilterProvider>
        </LangProvider>
      </body>
    </html>
  );
}
