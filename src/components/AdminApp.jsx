"use client";
// Приложение админки Baylux (T-20261129-06): установка на телефон и уведомления.
// Полоска под меню админки: «Установить на телефон», «Включить уведомления», «Проверить», «Выключить».
// Service worker (public/admin-sw.js) регистрируется только здесь, то есть только у сотрудников в админке.
// Android и компьютер: системное окно установки (beforeinstallprompt). iPhone: инструкция из 3 шагов,
// уведомления там работают только из приложения с экрана «Домой» (iOS 16.4+).
import { useEffect, useRef, useState } from "react";
import { useLang } from "@/components/LangContext";

const API = "/api/admin/push";
const SYNC_KEY = "bxPushSync";
const b64ToBytes = (s) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const post = async (body) => {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};

export default function AdminApp() {
  const { t, lang } = useLang();
  const [ready, setReady] = useState(false);
  const [env, setEnv] = useState({ standalone: false, ios: false, supported: false });
  const [srv, setSrv] = useState(null);       // ответ GET /api/admin/push
  const [subOn, setSubOn] = useState(false);  // на этом устройстве уведомления включены
  const [panel, setPanel] = useState("");     // "" | "ios" | "ios_push" | "other"
  const [msg, setMsg] = useState(null);       // { text, bad }
  const [busy, setBusy] = useState(false);
  const promptRef = useRef(null);
  const regRef = useRef(null);

  const say = (text, bad = false) => setMsg({ text, bad });
  const problemText = (s) => (s?.sql ? t("app_sql") : s?.problem === "no_keys" ? t("app_no_keys") : t("app_keys_bad").replace("{code}", s?.problem || "?"));

  useEffect(() => {
    const ua = navigator.userAgent || "";
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setEnv({ standalone, ios, supported });
    setReady(true);

    const onPrompt = (e) => { e.preventDefault(); promptRef.current = e; };
    const onInstalled = () => { promptRef.current = null; setEnv((x) => ({ ...x, standalone: true })); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    let alive = true;
    (async () => {
      let s = null;
      try { s = await (await fetch(API, { cache: "no-store" })).json(); } catch { /* без сети полоска просто покажет кнопки */ }
      if (!alive) return;
      if (s && s.ok) setSrv(s);
      if (!("serviceWorker" in navigator)) return;
      try {
        const reg = await navigator.serviceWorker.register("/admin-sw.js", { scope: "/" });
        regRef.current = reg;
        if (!supported) return;
        const sub = await reg.pushManager.getSubscription();
        if (!alive) return;
        const on = !!sub && Notification.permission === "granted";
        setSubOn(on);
        // Раз в 12 часов сверяем подписку с сервером: обновляются права, язык и адрес подписки.
        let last = 0;
        try { last = Number(localStorage.getItem(SYNC_KEY) || 0); } catch { /* приватный режим */ }
        if (on && s && s.configured && Date.now() - last > 12 * 3600e3) {
          const r = await post({ action: "subscribe", sub: sub.toJSON(), lang });
          if (r.ok) { try { localStorage.setItem(SYNC_KEY, String(Date.now())); } catch { /* ок */ } }
        }
      } catch { /* service worker недоступен: кнопки объяснят причину при нажатии */ }
    })();
    return () => { alive = false; window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const install = async () => {
    setMsg(null);
    const p = promptRef.current;
    if (p) {
      try { p.prompt(); await p.userChoice; } catch { /* окно закрыли */ }
      promptRef.current = null;
      return;
    }
    setPanel(env.ios ? "ios" : "other");
  };

  const enable = async () => {
    setMsg(null);
    if (env.ios && !env.standalone) { setPanel("ios_push"); return; }
    if (!env.supported) { say(t("app_unsupported"), true); return; }
    if (!srv || !srv.configured || srv.sql) { say(srv ? problemText(srv) : t("app_err"), true); return; }
    setBusy(true);
    try {
      // Разрешение спрашиваем сразу по нажатию: iPhone не покажет окно, если перед ним было ожидание.
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { say(t("app_denied"), true); return; }
      let reg = regRef.current;
      if (!reg) { reg = await navigator.serviceWorker.register("/admin-sw.js", { scope: "/" }); regRef.current = reg; }
      if (!reg.active) await new Promise((res) => {
        const w = reg.installing || reg.waiting;
        if (!w) return res();
        w.addEventListener("statechange", () => { if (w.state === "activated") res(); });
        setTimeout(res, 8000);
      });
      let sub = await reg.pushManager.getSubscription();
      if (sub) {
        // Подписка от старого ключа (ключи в Vercel заменили) не подойдёт: создаём заново.
        const cur = sub.options && sub.options.applicationServerKey ? btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "";
        if (cur && cur !== srv.publicKey) { try { await sub.unsubscribe(); } catch { /* создадим новую */ } sub = null; }
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(srv.publicKey) });
      const r = await post({ action: "subscribe", sub: sub.toJSON(), lang });
      if (!r.ok) { say(r.error === "sql_needed" ? t("app_sql") : t("app_err"), true); return; }
      try { localStorage.setItem(SYNC_KEY, String(Date.now())); } catch { /* ок */ }
      setSubOn(true);
      say(t("app_on_done"));
    } catch { say(t("app_err"), true); }
    finally { setBusy(false); }
  };

  const test = async () => {
    setMsg(null); setBusy(true);
    try {
      const r = await post({ action: "test" });
      if (r.ok) say(t("app_test_sent").replace("{n}", r.sent));
      else if (r.error === "not_configured") say(problemText(r), true);
      else if (r.error === "sql_needed") say(t("app_sql"), true);
      else say(t("app_test_fail"), true);
    } catch { say(t("app_err"), true); }
    finally { setBusy(false); }
  };

  const disable = async () => {
    setMsg(null); setBusy(true);
    try {
      const reg = regRef.current;
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) { await post({ action: "unsubscribe", endpoint: sub.endpoint }); try { await sub.unsubscribe(); } catch { /* уже снята */ } }
      setSubOn(false);
      say(t("app_off_done"));
    } catch { say(t("app_err"), true); }
    finally { setBusy(false); }
  };

  if (!ready) return null;
  const steps = panel === "other" ? ["app_and_1", "app_and_2", "app_and_3"] : ["app_ios_1", "app_ios_2", "app_ios_3"];

  return (
    <div className="admapp">
      <div className="wrap">
        <div className="admapp-row">
          <span className="admapp-ttl">{t("app_title")}</span>
          {!env.standalone && <button type="button" className="admapp-b" onClick={install}>📱 {t("app_install")}</button>}
          {!subOn && <button type="button" className="admapp-b" onClick={enable} disabled={busy}>🔔 {t("app_push_on")}</button>}
          {subOn && <span className="admapp-ok">🔔 {t("app_push_enabled")}</span>}
          {subOn && <button type="button" className="admapp-b" onClick={test} disabled={busy}>{t("app_push_test")}</button>}
          {subOn && <button type="button" className="admapp-b ghost" onClick={disable} disabled={busy}>{t("app_push_off")}</button>}
        </div>
        {msg && <p className={"admapp-msg" + (msg.bad ? " bad" : "")} role="status">{msg.text}</p>}
        {panel && (
          <div className="admapp-panel">
            <b>{t(panel === "other" ? "app_and_h" : "app_ios_h")}</b>
            {panel === "ios_push" && <p>{t("app_ios_push")}</p>}
            <ol>{steps.map((k) => <li key={k}>{t(k)}</li>)}</ol>
            <button type="button" className="admapp-b" onClick={() => setPanel("")}>{t("app_close")}</button>
          </div>
        )}
      </div>
      <style>{`
        .admapp{background:#fff;border-bottom:1px solid var(--line);padding:8px 0}
        .admapp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
        .admapp-ttl{flex:none;width:92px;font-size:11px;font-weight:800;letter-spacing:.12em;color:var(--gold-dk,#96690c);text-transform:uppercase}
        .admapp-b{display:inline-flex;align-items:center;gap:6px;padding:7px 13px;border-radius:999px;font-size:14px;font-weight:600;color:var(--navy);border:1px solid var(--line);background:#fff;cursor:pointer;white-space:nowrap;font-family:inherit}
        .admapp-b:hover{border-color:var(--gold)}
        .admapp-b:disabled{opacity:.6;cursor:default}
        .admapp-b.ghost{color:var(--ink-soft)}
        .admapp-ok{font-size:14px;font-weight:600;color:#1a7a34;white-space:nowrap}
        .admapp-msg{margin:8px 0 0;font-size:14px;color:#1a7a34}
        .admapp-msg.bad{color:#b42318}
        .admapp-panel{margin-top:10px;padding:14px 16px;border:1px solid var(--gold,#c9a24a);border-radius:12px;background:rgba(201,169,97,.08);font-size:15px;color:var(--navy);max-width:560px}
        .admapp-panel p{margin:8px 0 0}
        .admapp-panel ol{margin:8px 0 12px;padding-left:22px;line-height:1.6}
        @media(max-width:640px){.admapp-ttl{width:100%}}
        /* Телефон: поля не мельче 16 px, иначе iPhone увеличивает страницу при вводе и не возвращает масштаб */
        @media(max-width:768px){input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:16px!important}}
        /* Безопасная зона iPhone (вырез, полоска «Домой») при viewport-fit=cover */
        @supports(padding:env(safe-area-inset-bottom)){body{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}}
      `}</style>
    </div>
  );
}
