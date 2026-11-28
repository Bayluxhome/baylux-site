// Приложение Baylux (T-20261129-06, этап 2): общие функции страниц. Только для браузера.
// Service worker один на весь сайт (public/sw.js, область «/»), сервер — /api/push.
export const SW_URL = "/sw.js";
const API = "/api/push";
const ON_KEY = "bxPushOn";       // на этом устройстве уведомления включали
const SYNC_KEY = "bxPushSync2";  // когда подписку последний раз сверяли с сервером
const TOK_KEY = "bxPushSubs";    // подписки Tati, включённые уведомлением с этого устройства

export function appEnv() {
  if (typeof window === "undefined") return { standalone: false, ios: false, supported: false };
  const ua = navigator.userAgent || "";
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return { standalone, ios, supported };
}
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* приватный режим */ } },
};
export const pushWasOn = () => ls.get(ON_KEY) === "1";
export const tokenDone = (tok) => { try { return JSON.parse(ls.get(TOK_KEY) || "[]").includes(tok); } catch { return false; } };
const tokenAdd = (tok) => { try { const a = JSON.parse(ls.get(TOK_KEY) || "[]"); if (!a.includes(tok)) ls.set(TOK_KEY, JSON.stringify([...a, tok].slice(-30))); } catch { ls.set(TOK_KEY, JSON.stringify([tok])); } };

const b64ToBytes = (s) => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const bytesToB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function pushApi(body) {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
export async function pushConfig() {
  try { return await (await fetch(API, { cache: "no-store" })).json(); } catch { return null; }
}
export async function swReg(create) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  let reg = await navigator.serviceWorker.getRegistration("/");
  // Старый адрес скрипта (этап 1, /admin-sw.js) или регистрации нет: ставим общий.
  if (create && (!reg || !String((reg.active || reg.installing || reg.waiting || {}).scriptURL || "").endsWith(SW_URL))) reg = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  return reg || null;
}
export async function currentSub() {
  try {
    const reg = await swReg(false);
    if (!reg || !reg.pushManager || Notification.permission !== "granted") return null;
    return await reg.pushManager.getSubscription();
  } catch { return null; }
}

// Включить уведомления на этом устройстве. cfg — ответ pushConfig(), полученный ЗАРАНЕЕ: iPhone не покажет окно
// разрешения, если между нажатием и запросом было ожидание сети. token — подписка Tati из чата (необязательно).
// → { ok, bound?, code? }: ios_install | unsupported | not_configured | denied | err
export async function enablePush(cfg, { lang, token } = {}) {
  const env = appEnv();
  if (env.ios && !env.standalone) return { ok: false, code: "ios_install" };
  if (!env.supported) return { ok: false, code: "unsupported" };
  if (!cfg || !cfg.configured || !cfg.publicKey) return { ok: false, code: "not_configured" };
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return { ok: false, code: "denied" };
    const reg = await swReg(true);
    if (!reg.active) await new Promise((res) => {
      const w = reg.installing || reg.waiting;
      if (!w) return res();
      w.addEventListener("statechange", () => { if (w.state === "activated") res(); });
      setTimeout(res, 8000);
    });
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      // Подписка от другого ключа сервера не подойдёт: создаём заново.
      const cur = sub.options && sub.options.applicationServerKey ? bytesToB64(sub.options.applicationServerKey) : "";
      if (cur && cur !== cfg.publicKey) { try { await sub.unsubscribe(); } catch { /* создадим новую */ } sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.publicKey) });
    const r = await pushApi({ action: "subscribe", sub: sub.toJSON(), lang, ...(token ? { token } : {}) });
    if (!r.ok) return { ok: false, code: r.error === "not_configured" ? "not_configured" : "err" };
    ls.set(ON_KEY, "1"); ls.set(SYNC_KEY, String(Date.now()));
    if (token && r.bound) tokenAdd(token);
    return { ok: true, bound: !!r.bound, bindError: r.bind_error || "", endpoint: sub.endpoint };
  } catch { return { ok: false, code: "err" }; }
}

export async function disablePush() {
  try {
    const sub = await currentSub();
    if (sub) { await pushApi({ action: "unsubscribe", endpoint: sub.endpoint }); try { await sub.unsubscribe(); } catch { /* уже снята */ } }
    ls.del(ON_KEY);
    return true;
  } catch { return false; }
}

// Раз в 12 часов сверяем подписку с сервером: обновляются владелец (вошёл / вышел), права сотрудника и язык.
export async function syncPush(lang) {
  try {
    const last = Number(ls.get(SYNC_KEY) || 0);
    if (Date.now() - last < 12 * 3600e3) return;
    const sub = await currentSub();
    if (!sub) return;
    const r = await pushApi({ action: "subscribe", sub: sub.toJSON(), lang });
    if (r.ok) ls.set(SYNC_KEY, String(Date.now()));
  } catch { /* сверим в следующий раз */ }
}
