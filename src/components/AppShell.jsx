"use client";
// Приложение Baylux для всех (T-20261129-06, этап 2). Подключён в общем каркасе сайта.
// У обычного посетителя в браузере НИЧЕГО не рисует и service worker не ставит: только запоминает
// системное приглашение к установке (Android, компьютер) для кнопки «Установить Baylux».
// В установленном приложении (значок на экране): нижняя панель на телефоне
// Tati · Поиск · Избранное · Кабинет (· Админка для сотрудников), service worker для уведомлений,
// сверка подписки раз в 12 часов, поля ввода не мельче 16 px.
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLang } from "@/components/LangContext";
import { stripLang, withLang } from "@/lib/i18nPath";
import { appEnv, swReg, syncPush, pushWasOn } from "@/lib/appClient";

const Ic = ({ d }) => (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>);
const ICONS = {
  tati: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>,
  fav: <path d="M12 20.5s-7.5-4.6-7.5-10A4.3 4.3 0 0112 7.6a4.3 4.3 0 017.5 2.9c0 5.4-7.5 10-7.5 10z" />,
  cab: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0115 0" /></>,
  admin: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 14h3M8 16.5h6" /></>,
};

export default function AppShell() {
  const { t, lang } = useLang();
  const path = stripLang(usePathname() || "/");
  const [app, setApp] = useState(false);
  const [staff, setStaff] = useState(false);
  const [fav, setFav] = useState(0);

  useEffect(() => {
    // Системное приглашение к установке приходит один раз, раньше любой кнопки: запоминаем его для AppInstall.
    const onPrompt = (e) => { e.preventDefault(); window.__bxInstallEvt = e; window.dispatchEvent(new Event("bx:install")); };
    const onInstalled = () => { window.__bxInstallEvt = null; window.__bxInstalled = true; window.dispatchEvent(new Event("bx:install")); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const env = appEnv();
    if (env.standalone) {
      setApp(true);
      document.documentElement.classList.add("bx-app");
      fetch("/api/me").then((r) => r.json()).then((j) => setStaff(!!j.admin)).catch(() => {});
    }
    // Service worker: только в приложении или там, где человек сам включал уведомления.
    if (env.standalone || pushWasOn()) swReg(true).then(() => syncPush(lang)).catch(() => {});
    const upd = () => { try { setFav(JSON.parse(localStorage.getItem("bxFav") || "[]").length); } catch { /* нет localStorage */ } };
    upd();
    window.addEventListener("bxfav", upd);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); window.removeEventListener("bxfav", upd); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!app) return null;
  const L = (p) => withLang(lang, p);
  const items = [
    { k: "tati", href: L("/") + "#tati", label: "Tati", on: path === "/" },
    { k: "search", href: L("/catalog"), label: t("search"), on: /^\/(catalog|map|property|building|novostroyki|new)(\/|$)/.test(path) },
    { k: "fav", href: L("/favorites"), label: t("favorites"), on: path === "/favorites", n: fav },
    { k: "cab", href: L("/my"), label: t("cabinet"), on: /^\/my(\/|$)/.test(path) },
    ...(staff ? [{ k: "admin", href: L("/admin/day"), label: t("cab_nav_admin"), on: /^\/admin(\/|$)/.test(path) }] : []),
  ];
  return (
    <>
      <nav className="bxnav" aria-label="Baylux">
        {items.map((it) => (
          <Link key={it.k} href={it.href} className={it.on ? "on" : ""} aria-current={it.on ? "page" : undefined}>
            <span className="bxnav-ic"><Ic d={ICONS[it.k]} />{it.n > 0 && <i>{it.n}</i>}</span>
            <span>{it.label}</span>
          </Link>
        ))}
      </nav>
      <style>{`
        .bxnav{display:none}
        @media(max-width:820px){
          .bxnav{position:fixed;left:0;right:0;bottom:0;z-index:900;display:flex;background:#fff;border-top:1px solid var(--line);box-shadow:0 -4px 18px rgba(1,39,75,.08);padding:4px 4px calc(4px + env(safe-area-inset-bottom))}
          .bxnav a{flex:1 1 0;min-width:0;min-height:52px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:600 11px Inter,system-ui,sans-serif;color:#5b6777;text-decoration:none;-webkit-tap-highlight-color:transparent}
          .bxnav a span:last-child{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
          .bxnav a.on{color:var(--navy)}
          .bxnav a.on svg{stroke:var(--gold-dk,#96690c)}
          .bxnav-ic{position:relative;display:flex}
          .bxnav-ic i{position:absolute;top:-4px;right:-10px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--gold,#c9a24a);color:#fff;font:700 10px/16px Inter,sans-serif;text-align:center}
          html.bx-app body{padding-bottom:calc(62px + env(safe-area-inset-bottom))}
          body.th-lock .bxnav{display:none}
          html.bx-app .bx-chatw{bottom:calc(74px + env(safe-area-inset-bottom))!important}
          html.bx-app .cookie-bar{bottom:calc(60px + env(safe-area-inset-bottom))}
          /* поля не мельче 16 px: иначе iPhone увеличивает страницу при вводе и не возвращает масштаб */
          html.bx-app input:not([type=checkbox]):not([type=radio]),html.bx-app select,html.bx-app textarea{font-size:16px!important}
        }
      `}</style>
    </>
  );
}
