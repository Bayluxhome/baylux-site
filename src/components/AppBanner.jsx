"use client";
// Полоска «Установить приложение» НАД шапкой сайта (T-20261129-06 п. 8, Дмитрий 29.11 03:37), «умный баннер»:
// значок Baylux · текст · кнопка «Установить» · крестик. Только на телефоне (iPhone, Android) и только в браузере:
// в уже установленном приложении её нет. Крестик скрывает на 14 дней (localStorage, с try/catch).
// Android: системное окно установки (приглашение запоминает AppShell); iPhone: инструкция из 3 шагов;
// если системного окна нет: инструкция через меню браузера. Полоска стоит в обычном потоке страницы
// и уезжает при прокрутке (шапка липкая, остаётся). До загрузки страницы в браузере не рисуется.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useLang } from "@/components/LangContext";
import { stripLang } from "@/lib/i18nPath";
import { appEnv } from "@/lib/appClient";

const KEY = "bxAppBnrOff"; // когда полоску закрыли крестиком (мс)
const HIDE_MS = 14 * 864e5;
const hidden = () => { try { const v = Number(localStorage.getItem(KEY) || 0); return v > 0 && Date.now() - v < HIDE_MS; } catch { return false; } };
const isPhone = (env) => {
  const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  return env.ios ? !/iPad/.test(ua) && !(navigator.platform === "MacIntel") : /Android/i.test(ua) && /Mobile/i.test(ua);
};

export default function AppBanner() {
  const { t } = useLang();
  // В админке своя полоска «Приложение» (AdminApp), вторая там не нужна.
  const admin = /^\/admin(\/|$)/.test(stripLang(usePathname() || "/"));
  const [show, setShow] = useState(false);
  const [ios, setIos] = useState(false);
  const [panel, setPanel] = useState(""); // "" | "ios" | "other"

  useEffect(() => {
    const env = appEnv();
    if (env.standalone || !isPhone(env) || hidden()) return undefined;
    setIos(env.ios);
    setShow(true);
    const on = () => { if (window.__bxInstalled) { setShow(false); setPanel(""); } };
    window.addEventListener("bx:install", on);
    return () => window.removeEventListener("bx:install", on);
  }, []);
  // Класс на <html>: по нему блок разговора с Tati на главной становится ниже на высоту полоски.
  useEffect(() => {
    if (!show || admin) return undefined;
    document.documentElement.classList.add("bx-bnr");
    return () => document.documentElement.classList.remove("bx-bnr");
  }, [show, admin]);

  if (!show || admin) return null;
  const close = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* приватный режим: скроется до перезагрузки */ } setShow(false); };
  const install = async () => {
    const p = window.__bxInstallEvt;
    if (p) {
      let res = null;
      try { p.prompt(); res = await p.userChoice; } catch { /* окно закрыли */ }
      window.__bxInstallEvt = null;
      if (res && res.outcome === "accepted") setShow(false);
      return;
    }
    setPanel(ios ? "ios" : "other");
  };
  const steps = panel === "other" ? ["app_and_1", "app_and_2", "app_and_3"] : ["app_ios_1", "app_ios_2", "app_ios_3"];
  return (
    <>
      <div className="bxbnr" role="region" aria-label={t("app_install_baylux")}>
        <button type="button" className="bxbnr-x" onClick={close} aria-label={t("app_bnr_x")} title={t("app_bnr_x")}>×</button>
        <img src="/admin-app/icon-192.png" alt="" width={36} height={36} />
        <span className="bxbnr-t">{t("app_bnr_t")}</span>
        <button type="button" className="bxbnr-go" onClick={install}>{t("app_bnr_btn")}</button>
      </div>
      <style>{`
        .bxbnr{display:none}
        @media(max-width:820px){
          .bxbnr{display:flex;align-items:center;gap:8px;min-height:54px;box-sizing:border-box;padding:7px 12px 7px 4px;padding-left:max(4px,env(safe-area-inset-left));padding-right:max(12px,env(safe-area-inset-right));background:#F3F5F8;border-bottom:1px solid var(--line);color:var(--navy);font:500 12.5px/1.3 Inter,system-ui,sans-serif}
          .bxbnr img{flex:none;border-radius:9px;display:block}
          .bxbnr-t{flex:1 1 auto;min-width:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
          .bxbnr-x{flex:none;width:30px;height:40px;border:0;background:none;color:#5b6777;font:400 24px/1 Inter,system-ui,sans-serif;cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent}
          .bxbnr-go{flex:none;min-height:36px;padding:0 12px;border:0;border-radius:18px;background:var(--navy);color:#fff;font:600 13px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap}
          body.th-lock .bxbnr{display:none}
          @media(max-width:380px){.bxbnr{font-size:12px}.bxbnr-t{-webkit-line-clamp:3}}
          html.bx-bnr .th-talk:not(.th-full){height:min(600px,calc(100dvh - 144px))}
        }
        @media print{.bxbnr{display:none!important}}
      `}</style>
      {/* Окно инструкции рисуется прямо в body: внутри блоков сайта его перекрывали бы cookie-баннер и меню */}
      {panel && createPortal(
        <div className="bxbni" role="dialog" aria-modal="true" aria-label={t("app_install_baylux")} onClick={(e) => { if (e.target === e.currentTarget) setPanel(""); }}>
          <div className="bxbni-box">
            <img src="/admin-app/icon-192.png" alt="" width={56} height={56} />
            <b>{t(panel === "other" ? "app_and_h" : "app_ios_h")}</b>
            <p>{t("app_install_p")}</p>
            <ol>{steps.map((k) => <li key={k}>{t(k)}</li>)}</ol>
            <button type="button" onClick={() => setPanel("")}>{t("app_close")}</button>
          </div>
          <style>{`
            .bxbni{position:fixed;inset:0;z-index:5000;background:rgba(1,29,60,.55);display:flex;align-items:flex-end;justify-content:center;padding:16px}
            .bxbni-box{width:min(440px,100%);background:#fff;border-radius:18px;padding:22px 20px calc(18px + env(safe-area-inset-bottom));color:var(--navy);font:400 15px/1.55 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.3);text-align:left}
            .bxbni-box img{border-radius:14px;display:block;margin-bottom:10px}
            .bxbni-box b{display:block;font:700 18px Montserrat,Inter,sans-serif}
            .bxbni-box p{margin:6px 0 0;color:#4A5868;font-size:14px}
            .bxbni-box ol{margin:12px 0 16px;padding-left:22px}
            .bxbni-box li{margin:4px 0}
            .bxbni-box button{width:100%;min-height:46px;border-radius:12px;border:0;background:var(--navy);color:#fff;font:600 15px Inter,sans-serif;cursor:pointer}
          `}</style>
        </div>,
        document.body
      )}
    </>
  );
}
