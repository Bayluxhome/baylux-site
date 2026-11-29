"use client";
// Блок аккаунта и общий выход (T-20261129-17). Используется в шапке (компьютер), в меню ☰ (телефон)
// и в кабинете (приложение): аватар-буква, имя, @username или e-mail, роль, пункты, «Выйти».
// Данные: /api/me. Выход: POST /api/logout — один для входа через Telegram, Google и по ссылке на почту.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLang } from "@/components/LangContext";
import { withLang } from "@/lib/i18nPath";
import { currentSub, syncPush } from "@/lib/appClient";
import "./account.css";

const ACC_KEY = "bxAcc";           // кто был в аккаунте на этом устройстве в прошлый раз
const SYNC_KEY = "bxPushSync2";    // тот же ключ, что в lib/appClient.js: когда подписку сверяли с сервером
const lsDel = (k) => { try { localStorage.removeItem(k); } catch { /* приватный режим */ } };

export function useMe() {
  const [me, setMe] = useState(null);
  useEffect(() => {
    let live = true;
    fetch("/api/me", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live) setMe(j); }).catch(() => { if (live) setMe({ in: false }); });
    return () => { live = false; };
  }, []);
  return me;
}

// Вошёл другой человек (или тот же после выхода): уведомления этого устройства сразу привязываются к нему,
// не дожидаясь сверки раз в 12 часов.
export function noteAccount(me, lang) {
  if (!me || !me.in) return;
  const who = String(me.email || me.username || me.name || "in");
  try {
    if (localStorage.getItem(ACC_KEY) === who) return;
    localStorage.setItem(ACC_KEY, who);
    localStorage.removeItem(SYNC_KEY);
  } catch { return; }
  syncPush(lang).catch(() => {});
}

export async function logout(lang) {
  let endpoint = "";
  try {
    const sub = await Promise.race([currentSub(), new Promise((res) => setTimeout(() => res(null), 1500))]);
    if (sub && sub.endpoint) endpoint = sub.endpoint;
  } catch { /* уведомления не включены */ }
  let ok = false;
  try {
    const r = await fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint }) });
    ok = r.ok;
  } catch { /* нет сети */ }
  lsDel(ACC_KEY); lsDel(SYNC_KEY);
  // Запасной путь, если новый адрес не ответил: старый выход простым переходом.
  window.location.href = ok ? withLang(lang, "/") : "/api/tg-logout";
}

const subOf = (me) => (me.username ? "@" + me.username : me.email || "");
const nameOf = (me) => me.name || subOf(me);
const letterOf = (me) => { const s = String(me.name || me.username || me.email || "").trim(); return s ? Array.from(s)[0].toUpperCase() : "•"; };

export function AccountAvatar({ me, small = false }) {
  return <span className={"acc-av" + (small ? " sm" : "")} aria-hidden="true">{letterOf(me)}</span>;
}

export function AccountHead({ me }) {
  const { t } = useLang();
  if (!me || !me.in) return null;
  const sub = subOf(me), name = nameOf(me) || t("cabinet");
  return (
    <div className="acc-head">
      <AccountAvatar me={me} />
      <div className="acc-who">
        <b>{name}</b>
        {sub && sub !== name && <span>{sub}</span>}
        {me.admin && <i>{t("acc_role_admin")}</i>}
      </div>
    </div>
  );
}

export function LogoutButton({ className = "acc-out" }) {
  const { t, lang } = useLang();
  const [busy, setBusy] = useState(false);
  return <button type="button" className={className} disabled={busy} onClick={() => { setBusy(true); logout(lang); }}>{t("my_logout")}</button>;
}

// variant: "drawer" (меню ☰) | "pop" (выпадающее окно в шапке)
export default function AccountMenu({ me, variant = "drawer", onNav }) {
  const { t, lang } = useLang();
  const L = (p) => withLang(lang, p);
  if (!me) return null; // ещё не знаем, вошёл ли человек: не мигаем кнопкой «Войти»
  if (!me.in) return <Link className="btn btn-gold acc-login" href={L("/my")} onClick={onNav}>{t("login")}</Link>;
  return (
    <div className={"acc acc-" + variant}>
      <AccountHead me={me} />
      <nav className="acc-links" aria-label={t("acc_menu")}>
        <Link href={L("/my")} onClick={onNav}>{t("cabinet")}</Link>
        <Link href={L("/my/objects")} onClick={onNav}>{t("my_title")}</Link>
        <Link href={L("/my") + "#subs"} onClick={onNav}>{t("acc_subs")}</Link>
        {me.admin && <Link href={L("/admin/day")} onClick={onNav}>{t("cab_nav_admin")}</Link>}
      </nav>
      <LogoutButton />
    </div>
  );
}
