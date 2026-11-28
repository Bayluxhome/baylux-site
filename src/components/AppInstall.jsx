"use client";
// Кнопка «Установить Baylux на телефон» (T-20261129-06, этап 2): блок Tati на главной и меню сайта.
// Android и компьютер: системное окно установки (приглашение запоминает AppShell). iPhone: инструкция из 3 шагов.
// Если системного окна нет (браузер его не дал или уже отклоняли): инструкция через меню браузера.
// Кнопки нет, когда сайт уже открыт как приложение. До загрузки страницы в браузере не рисуется.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLang } from "@/components/LangContext";
import { appEnv } from "@/lib/appClient";

export default function AppInstall({ className = "", onDone }) {
  const { t } = useLang();
  const [env, setEnv] = useState(null);
  const [panel, setPanel] = useState(""); // "" | "ios" | "other"
  const [, tick] = useState(0);
  useEffect(() => {
    setEnv(appEnv());
    const on = () => { tick((n) => n + 1); if (window.__bxInstalled) setEnv((e) => ({ ...(e || {}), standalone: true })); };
    window.addEventListener("bx:install", on);
    return () => window.removeEventListener("bx:install", on);
  }, []);
  if (!env || env.standalone) return null;

  const install = async () => {
    const p = typeof window !== "undefined" ? window.__bxInstallEvt : null;
    if (p) {
      try { p.prompt(); await p.userChoice; } catch { /* окно закрыли */ }
      window.__bxInstallEvt = null;
      onDone?.();
      return;
    }
    setPanel(env.ios ? "ios" : "other");
  };
  const steps = panel === "other" ? ["app_and_1", "app_and_2", "app_and_3"] : ["app_ios_1", "app_ios_2", "app_ios_3"];
  return (
    <>
      <button type="button" className={className} onClick={install}>📱 {t("app_install_baylux")}</button>
      <style>{`
        .th-follow-app{background:var(--navy)}
        button.md-app{width:100%;margin-top:10px;text-align:left;background:none;border:0;border-bottom:1px solid var(--line);font-family:inherit;cursor:pointer}
      `}</style>
      {/* Окно рисуется прямо в body: внутри блоков сайта его перекрывали бы cookie-баннер и меню */}
      {panel && createPortal(
        <div className="bxinst" role="dialog" aria-modal="true" aria-label={t("app_install_baylux")} onClick={(e) => { if (e.target === e.currentTarget) setPanel(""); }}>
          <div className="bxinst-box">
            <img src="/admin-app/icon-192.png" alt="" width={56} height={56} />
            <b>{t(panel === "other" ? "app_and_h" : "app_ios_h")}</b>
            <p>{t("app_install_p")}</p>
            <ol>{steps.map((k) => <li key={k}>{t(k)}</li>)}</ol>
            <button type="button" onClick={() => setPanel("")}>{t("app_close")}</button>
          </div>
          <style>{`
            .bxinst{position:fixed;inset:0;z-index:5000;background:rgba(1,29,60,.55);display:flex;align-items:flex-end;justify-content:center;padding:16px}
            @media(min-width:700px){.bxinst{align-items:center}}
            .bxinst-box{width:min(440px,100%);background:#fff;border-radius:18px;padding:22px 20px calc(18px + env(safe-area-inset-bottom));color:var(--navy);font:400 15px/1.55 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.3);text-align:left}
            .bxinst-box img{border-radius:14px;display:block;margin-bottom:10px}
            .bxinst-box b{display:block;font:700 18px Montserrat,Inter,sans-serif}
            .bxinst-box p{margin:6px 0 0;color:#4A5868;font-size:14px}
            .bxinst-box ol{margin:12px 0 16px;padding-left:22px}
            .bxinst-box li{margin:4px 0}
            .bxinst-box button{width:100%;min-height:46px;border-radius:12px;border:0;background:var(--navy);color:#fff;font:600 15px Inter,sans-serif;cursor:pointer}
          `}</style>
        </div>,
        document.body
      )}
    </>
  );
}
