// Метки первого захода (T-20261205-01, Дмитрий 05.12). Своя cookie bx_utm + копия в localStorage, 90 дней.
// Только для своей аналитики сайта: никому не передаётся, поэтому пишется без согласия на маркетинговые cookies.
// Правило: первая ссылка с utm_* запоминается и больше не меняется. Заход без меток (поиск, Instagram без меток)
// запоминается как «источник по переходу» (r:1) и уступает место первой ссылке с метками.
const KEY = "bx_utm";
const DAYS = 90;
const cut = (v) => String(v || "").trim().slice(0, 100);

function readCookie() {
  try { const m = document.cookie.match(/(?:^|; )bx_utm=([^;]*)/); return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch { return null; }
}
function readLS() {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}
export function getUtm() { return readCookie() || readLS(); }

function refSource() {
  try {
    const r = document.referrer || "";
    if (r) { const h = new URL(r).hostname.replace(/^(www|l|lm|m)\./, ""); if (h && h !== location.hostname.replace(/^www\./, "")) return h; }
  } catch { /* некорректный referrer */ }
  const ua = navigator.userAgent || "";
  if (/Instagram/i.test(ua)) return "instagram";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "facebook";
  if (new URLSearchParams(location.search).get("fbclid")) return "facebook";
  return "";
}

export function captureUtm() {
  try {
    const q = new URLSearchParams(location.search);
    const s = cut(q.get("utm_source")), m = cut(q.get("utm_medium")), c = cut(q.get("utm_campaign"));
    const cur = getUtm();
    let next = null;
    if (s || m || c) { if (!cur || cur.r) next = { s, m, c, t: Date.now() }; }
    else if (!cur) { const h = refSource(); if (h) next = { s: h, m: "referral", c: "", r: 1, t: Date.now() }; }
    if (!next && cur && !readCookie()) next = cur; // cookie стёрта, а localStorage остался: восстановить
    if (!next) return;
    const v = encodeURIComponent(JSON.stringify(next));
    document.cookie = `${KEY}=${v}; Max-Age=${DAYS * 86400}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* нет localStorage */ }
  } catch { /* не мешаем странице */ }
}
