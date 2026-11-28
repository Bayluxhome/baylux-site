"use client";
// Уведомления клиенту в приложении Baylux (T-20261129-06, этап 2).
//   <AppPush />            — блок в кабинете и в «Избранном»: «Включить уведомления», «Проверить», «Выключить»,
//                            с list — подписки Tati, которые приходят на это устройство, и «Остановить».
//   <AppPush subUrl="…" /> — кнопка под ответом Tati рядом с подпиской в Telegram: «Получать уведомления в приложении».
//                            subUrl — ссылка подписки из ответа чата, из неё берётся код подписки.
// Новые квартиры по подписке приходят уведомлением (не больше 3 в день, 22:00–09:00 не слать: api/cron/sub-push).
// iPhone: уведомления работают только из установленного приложения, поэтому в браузере вместо включения
// показывается установка.
import { useEffect, useRef, useState } from "react";
import { useLang } from "@/components/LangContext";
import AppInstall from "@/components/AppInstall";
import { appEnv, pushConfig, pushApi, enablePush, disablePush, currentSub, tokenDone } from "@/lib/appClient";

const tokenOf = (u) => { const m = String(u || "").match(/[?&]start=s_([A-Za-z0-9_-]{8,40})$/); return m ? m[1] : ""; };

export default function AppPush({ subUrl = "", list = false }) {
  const { t, lang } = useLang();
  const token = tokenOf(subUrl);
  const [env, setEnv] = useState(null);
  const [on, setOn] = useState(false);
  const [done, setDone] = useState(false);   // эта подписка Tati уже приходит сюда
  const [msg, setMsg] = useState(null);      // { text, bad }
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState(null);
  const cfg = useRef(null);
  const ep = useRef("");

  const loadSubs = async () => {
    if (!list || !ep.current) return;
    try { const r = await pushApi({ action: "subs", endpoint: ep.current, lang }); if (r.ok) setItems(r.items || []); } catch { /* список не обязателен */ }
  };
  useEffect(() => {
    let alive = true;
    const e = appEnv();
    setEnv(e);
    if (token) setDone(tokenDone(token));
    (async () => {
      cfg.current = await pushConfig();
      const sub = e.supported ? await currentSub() : null;
      if (!alive) return;
      if (sub) { ep.current = sub.endpoint; setOn(true); loadSubs(); } else if (token) setDone(false);
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!env) return null;
  const say = (text, bad = false) => setMsg({ text, bad });
  const needInstall = env.ios && !env.standalone;
  if (!needInstall && !env.supported) return null; // браузер без уведомлений: ничего не предлагаем

  const enable = async () => {
    setMsg(null); setBusy(true);
    const r = await enablePush(cfg.current, { lang, token });
    setBusy(false);
    if (!r.ok) { say(t(r.code === "denied" ? "app_denied" : r.code === "unsupported" ? "app_unsupported" : r.code === "not_configured" ? "app_c_soon" : "app_err"), true); return; }
    ep.current = r.endpoint; setOn(true);
    if (token) {
      if (r.bound) { setDone(true); say(t("app_c_sub_done")); }
      else say(t(r.bindError === "sql_needed" ? "app_c_soon" : r.bindError === "expired" || r.bindError === "used" || r.bindError === "not_found" ? "app_c_sub_old" : "app_err"), true);
    } else say(t("app_c_done"));
    loadSubs();
  };
  const test = async () => {
    setMsg(null); setBusy(true);
    try { const r = await pushApi({ action: "test", endpoint: ep.current }); say(r.ok ? t("app_test_sent").replace("{n}", r.sent) : t("app_test_fail"), !r.ok); } catch { say(t("app_err"), true); }
    setBusy(false);
  };
  const off = async () => {
    setMsg(null); setBusy(true);
    const ok = await disablePush();
    setBusy(false);
    if (ok) { setOn(false); setItems(null); ep.current = ""; say(t("app_off_done")); } else say(t("app_err"), true);
  };
  const act = async (id, action) => {
    setBusy(true);
    try { const r = await pushApi({ action, endpoint: ep.current, id, lang }); if (r.ok) setItems(r.items || []); else say(t("app_err"), true); } catch { say(t("app_err"), true); }
    setBusy(false);
  };

  // Кнопка под ответом Tati
  if (token) {
    return (
      <div className="bxpush-sub">
        {done ? <span className="bxpush-ok">🔔 {t("app_c_sub_on")}</span>
          : needInstall ? <AppInstall className="th-navy" />
          : <button type="button" className="th-navy" onClick={enable} disabled={busy}>🔔 {t("app_c_sub_btn")}</button>}
        {!done && <span className="th-soft th-small">{t(needInstall ? "app_ios_push" : "app_c_sub_note")}</span>}
        {msg && <span className={"bxpush-msg" + (msg.bad ? " bad" : "")} role="status">{msg.text}</span>}
        <style>{`
          .bxpush-sub{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding-left:36px;margin-top:8px}
          .bxpush-sub .th-small{flex:1 1 220px}
          .bxpush-sub button{cursor:pointer}
          .bxpush-ok{font:600 14px Inter,sans-serif;color:#1a7a34}
          .bxpush-msg{flex:1 1 100%;font-size:14px;color:#1a7a34}
          .bxpush-msg.bad{color:#b42318}
          @media(max-width:700px){.bxpush-sub{padding-left:0}}
        `}</style>
      </div>
    );
  }

  // Блок в кабинете и в «Избранном»
  return (
    <section className="bxpush">
      <h2>🔔 {t("app_c_title")}</h2>
      <p>{t(needInstall ? "app_ios_push" : "app_c_p")}</p>
      <div className="bxpush-row">
        {needInstall ? <AppInstall className="btn btn-gold" />
          : !on ? <button type="button" className="btn btn-gold" onClick={enable} disabled={busy}>{t("app_push_on")}</button>
          : <>
              <span className="bxpush-ok">{t("app_push_enabled")}</span>
              <button type="button" className="btn btn-ghost" onClick={test} disabled={busy}>{t("app_push_test")}</button>
              <button type="button" className="btn btn-ghost" onClick={off} disabled={busy}>{t("app_push_off")}</button>
            </>}
      </div>
      {msg && <p className={"bxpush-msg" + (msg.bad ? " bad" : "")} role="status">{msg.text}</p>}
      {list && on && items && items.length > 0 && (
        <div className="bxpush-list">
          <b>{t("app_c_list")}</b>
          {items.map((s) => (
            <div key={s.id}>
              <span>{s.label}<i>{t(s.state === "off" ? "msub_off" : s.state === "paused" ? "msub_paused" : "msub_on")}</i></span>
              {s.state === "off"
                ? <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act(s.id, "sub_resume")}>{t("msub_resume")}</button>
                : <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act(s.id, "sub_stop")}>{t("msub_stop")}</button>}
            </div>
          ))}
        </div>
      )}
      <style>{`
        .bxpush{margin:18px 0;padding:16px;border:1px solid var(--line,#e6e2d8);border-radius:14px;background:#fff}
        .bxpush h2{font-size:18px;color:var(--navy);margin:0 0 4px}
        .bxpush p{color:var(--ink-soft);font-size:13px;margin:0 0 10px;line-height:1.5}
        .bxpush-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
        .bxpush-ok{font-weight:600;color:#1a7a34;font-size:14px}
        .bxpush p.bxpush-msg{margin:10px 0 0;font-size:14px;color:#1a7a34}
        .bxpush p.bxpush-msg.bad{color:#b42318}
        .bxpush-list{margin-top:14px}
        .bxpush-list b{display:block;color:var(--navy);font-size:14px;margin-bottom:2px}
        .bxpush-list div{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line,#eee)}
        .bxpush-list span{flex:1 1 220px;min-width:0;font-weight:600;color:var(--navy)}
        .bxpush-list i{display:block;font-style:normal;font-weight:400;font-size:13px;color:var(--ink-soft)}
      `}</style>
    </section>
  );
}
