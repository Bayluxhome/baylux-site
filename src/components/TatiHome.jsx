"use client";
// Главная «Tati, ваш персональный риелтор» (T-20261128-06, макет варианта A).
// Блок: фото Батуми + счётчик + большая карточка Tati (режимы Снять/Купить/Сдать/Продать, поле, скрепка, микрофон)
// и пример разговора рядом. После первого сообщения карточка превращается в окно разговора, как в мессенджере
// (этап 2, 28.11): сообщения сверху вниз, поле ввода, скрепка и микрофон внизу под последним сообщением,
// на телефоне разговор на весь экран с кнопкой «назад». Разговор общий с маленьким виджетом (localStorage bxChatHist), на других страницах
// он продолжается в ChatWidget. Пропсы:
//   count — число объектов на сайте; lab — скрытая страница /admin/tati-lab: объявления создаются с is_test,
//   заявки помечаются словом ТЕСТ.
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useLang } from "@/components/LangContext";
import { withLang } from "@/lib/i18nPath";
import { typeLabel } from "@/lib/dict";
import { compressImage } from "@/lib/imageCompress";
import AppInstall from "@/components/AppInstall";
import AppPush from "@/components/AppPush";
import { liveSupported, createAudioCtx, startLive } from "@/lib/sttLive";
import { trackMeta } from "@/components/MetaPixel";

// T-20261205-01: встроенный браузер Instagram/Facebook (там микрофон часто закрыт приложением)
const inApp = () => typeof navigator !== "undefined" && /Instagram|FBAN|FBAV|FB_IAB/i.test(navigator.userAgent || "");
// T-20261201-01: точка на карте в карточке-черновике (та же карта, что в форме /add); грузится только при черновике.
const MapPicker = dynamic(() => import("@/components/MapPicker"), { ssr: false });

const HIST_KEY = "bxChatHist";
const DRAFT_KEY = "bxTatiDraft";
// T-20261201-01 п.9: отправленное из чата объявление (24 ч). Повторная карточка той же квартиры = правка, не новое.
const SENT_KEY = "bxTatiSent";
const normA = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9ა-ჰ]+/g, "");
const HIST_TTL = 7 * 24 * 3600 * 1000;
const MODES = ["rent", "buy", "let", "sell"];
const SR_LANG = { ru: "ru-RU", en: "en-US", ka: "ka-GE" };
const MAX_PHOTOS = 10;
const MAX_REC_MS = 180000;  // страховка: запись не дольше 3 минут
const SILENCE_MS = 60000;   // страховка: 60 с тишины = стоп (без отправки, текст остаётся в поле)
const AVATAR = "/tati-avatar.svg";
const SUB_RE = /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=s_[A-Za-z0-9_-]+$/;
// «Покажи на карте» (RU/EN/KA): короткая команда выполняется сразу на странице, без запроса к модели (п. H).
const MAP_RE = /(покаж[а-яё]*|показать|открой[а-яё]*|посмотреть|глянуть)\s+(мне\s+)?(их\s+|это\s+|все\s+|всё\s+|варианты\s+|объекты\s+|квартиры\s+)?на\s+карте|^\s*на\s+карте[\s.!?]*$|show\s+(me\s+)?(them\s+|these\s+|it\s+|all\s+)?on\s+(the\s+|a\s+)?map|რუკაზე\s+(მაჩვენე|მიჩვენე|აჩვენე|ნახვა)|(მაჩვენე|მიჩვენე|აჩვენე)\s+რუკაზე|^\s*რუკაზე[\s.!?]*$/i;
const WA_NUMBER = "995599200796"; // WhatsApp Baylux: только живая переписка с человеком (Дмитрий 29.11); подписки и уведомления только в Telegram

const safeUrl = (u) => (typeof u === "string" && /^\/[A-Za-z0-9%_\-./?=&]*$/.test(u) ? u : "");
const safeImg = (u) => (typeof u === "string" && (/^https:\/\//.test(u) || /^\/[^/]/.test(u)) ? u : "");
function cleanCards(arr) {
  return (Array.isArray(arr) ? arr : []).slice(0, 5).map((c) => ({
    id: String(c?.id || "").slice(0, 100), title: String(c?.title || "").slice(0, 120), price: String(c?.price || "").slice(0, 60),
    address: String(c?.address || "").slice(0, 160), url: safeUrl(c?.url), img: safeImg(c?.img),
  })).filter((c) => c.id && c.url);
}
function loadHist() {
  try {
    const j = JSON.parse(localStorage.getItem(HIST_KEY) || "null");
    if (!j || !Array.isArray(j.msgs) || !j.ts || Date.now() - j.ts > HIST_TTL) return null;
    const msgs = j.msgs
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000), ...(m.voice ? { voice: true } : {}), ...(m.cards ? { cards: cleanCards(m.cards), catalogUrl: safeUrl(m.catalogUrl) } : {}), ...(typeof m.sub === "string" && SUB_RE.test(m.sub) ? { sub: m.sub, ...(m.subOn ? { subOn: true } : {}) } : {}) }))
      .slice(-60);
    return { id: /^[A-Za-z0-9_-]{8,64}$/.test(String(j.id || "")) ? String(j.id) : "", msgs };
  } catch { return null; }
}
function saveHist(id, msgs) {
  try {
    if (!msgs.length) { localStorage.removeItem(HIST_KEY); return; }
    localStorage.setItem(HIST_KEY, JSON.stringify({ v: 1, id: id || "", ts: Date.now(), msgs: msgs.slice(-60) }));
  } catch { /* без localStorage разговор живёт до перезагрузки */ }
}
function stripMd(s) {
  return String(s).replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1").replace(/\*\*/g, "").replace(/`([^`\n]+)`/g, "$1").replace(/^\s{0,3}#{1,6}\s+/, "");
}
function decodeSafe(s) { try { return decodeURI(s); } catch { return s; } }
function Reply({ text }) {
  const lc = useLang() || {};
  const t = lc.t || ((k) => "WhatsApp");
  return String(text).split(/\r?\n/).map((raw, i) => {
    const body = stripMd(raw);
    if (!body.trim()) return <div key={i} style={{ height: 6 }} />;
    const parts = body.split(/(https?:\/\/[^\s)]+)/g);
    return (
      <div key={i}>
        {parts.map((p, k) => /^https:\/\/wa\.me\//.test(p)
          ? <a key={k} href={p.replace(/[.,;:!?]+$/, "")} target="_blank" rel="noopener noreferrer" className="th-wa-human">{t("wa_human")}</a>
          : /^https?:\/\//.test(p)
          ? <a key={k} href={p.replace(/[.,;:!?]+$/, "")} target="_blank" rel="noopener" className="th-link">{decodeSafe(p.replace(/[.,;:!?]+$/, "").replace(/^https?:\/\/(www\.)?bayluxhome\.com/, ""))}</a>
          : <span key={k}>{p}</span>)}
      </div>
    );
  });
}
function gePhone(raw) {
  const s = String(raw || "").replace(/[^\d]/g, "");
  if (s.startsWith("995") && s.length === 12) return "+" + s;
  if (s.length === 9) return "+995" + s;
  return null;
}
async function sha256Hex(file) {
  try {
    const buf = await file.arrayBuffer();
    const d = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return ""; }
}

const IcMic = ({ s = 28 }) => (<svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0014 0M12 18v3" /></svg>);
const IcClip = () => (<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M21 12.5l-8.5 8.5a5 5 0 01-7-7L14 5.5a3.3 3.3 0 014.7 4.7L10.2 18.7a1.7 1.7 0 01-2.4-2.4L15.5 8.6" /></svg>);
const IcX = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>);
const IcSend = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>);

export default function TatiHome({ count = 0, lab = false }) {
  const ctx = useLang() || {};
  const lang = ["ru", "en", "ka"].includes(ctx.lang) ? ctx.lang : "ru";
  const t = ctx.t || ((k) => k);
  const L = (p) => withLang(lang, p);

  const [mode, setMode] = useState("rent");
  // T-20261129-18: /?tati=sell (кнопка «Рассказать Tati» на форме подачи) сразу включает нужный режим.
  useEffect(() => { try { const m = new URLSearchParams(window.location.search).get("tati"); if (MODES.includes(m)) setMode(m); } catch { /* без URLSearchParams */ } }, []);
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [mic, setMic] = useState("idle"); // idle | rec | wait
  const [hint, setHint] = useState("");
  const [live, setLive] = useState(null);   // живая расшифровка: { fin, part }, пока идёт запись
  const [vbar, setVbar] = useState(false);  // кнопки «Отправить / Стереть» после голоса
  const [photos, setPhotos] = useState([]); // [{ file, url, cover }] cover = собственник сам отметил обложку
  const [geo, setGeo] = useState(null);     // точка черновика { lat, lng, key, manual } (T-20261201-01)
  const [geoBusy, setGeoBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const [sent, setSent] = useState(null);
  const [book, setBook] = useState(null);   // { cards, pick, name, phone, state }
  const [auth, setAuth] = useState(null);   // { in, name }
  const [phone, setPhone] = useState("");
  const [pub, setPub] = useState({ state: "idle", msg: "" }); // idle | wait | busy | done | err
  const [botUrl, setBotUrl] = useState("");
  const [phoneOk, setPhoneOk] = useState(""); // номер, подтверждённый в боте кнопкой «Поделиться номером»
  const [full, setFull] = useState(false); // телефон: разговор на весь экран
  // Последний запрос клиента: подставляется в текст «Написать человеку в WhatsApp»
  const lastAsk = (() => { for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (m && m.role === "user" && typeof m.content === "string" && m.content.trim()) return m.content.trim().slice(0, 300); } return ""; })();

  const conv = useRef("");
  const loaded = useRef(false);
  const voiceNext = useRef(false);
  const endRef = useRef(null);
  const chatRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const rec = useRef(null);
  const sttOn = useRef(null);
  const liveOn = useRef(true);   // false после ответа сервера «живая расшифровка выключена»
  const inputVal = useRef("");
  const sendRef = useRef(null);
  const busyRef = useRef(false);
  const subWatch = useRef(null); // ожидание «Старт» в боте после нажатия «Подписаться в Telegram»
  const loginTimer = useRef(null);
  const loginToken = useRef("");
  const fullRef = useRef(false);
  const cardRef = useRef(null);

  useEffect(() => {
    window.__bxTatiHome = true;
    document.body.classList.add("th-on");
    window.dispatchEvent(new CustomEvent("bx:tati-home", { detail: true }));
    const h = loadHist();
    if (h) { conv.current = h.id; setMsgs(h.msgs); }
    try { const s = JSON.parse(localStorage.getItem(SENT_KEY) || "null"); if (s && s.id && Date.now() - (s.ts || 0) < 864e5) setSent(s); } catch { /* нет записи */ }
    try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); if (d && d.deal && Date.now() - (d.ts || 0) < HIST_TTL) { setDraft(d); setMode(d.deal === "sale" ? "sell" : "let"); } } catch { /* нет черновика */ }
    loaded.current = true;
    fetch("/api/me?phone=1", { cache: "no-store" }).then((r) => r.json()).then((j) => { setAuth({ in: !!j.in, name: j.name || "", tg: !!j.tg }); gotPhone(j.phone); }).catch(() => setAuth({ in: false, name: "" }));
    fetch("/api/tati/stt", { cache: "no-store" }).then((r) => r.json()).then((j) => { sttOn.current = !!j.on; }).catch(() => { sttOn.current = false; });
    return () => {
      window.__bxTatiHome = false;
      document.body.classList.remove("th-on");
      window.dispatchEvent(new CustomEvent("bx:tati-home", { detail: false }));
      clearInterval(loginTimer.current);
      try { rec.current?.stop?.(); } catch { /* запись уже остановлена */ }
    };
  }, []);
  useEffect(() => { if (loaded.current) saveHist(conv.current, msgs); }, [msgs]);
  useEffect(() => {
    if (!loaded.current) return;
    try { if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, ts: Date.now() })); else localStorage.removeItem(DRAFT_KEY); } catch { /* нет localStorage */ }
  }, [draft]);
  // Прокручиваем только окно разговора, а не страницу.
  useEffect(() => { const el = chatRef.current; if (el && (msgs.length || busy)) el.scrollTop = el.scrollHeight; }, [msgs, busy, book, draft, pub]);

  // Телефон: разговор на весь экран. «Назад» (кнопка или жест телефона) сворачивает его обратно в карточку.
  const isPhone = () => typeof window !== "undefined" && window.matchMedia("(max-width:700px)").matches;
  function openFull() {
    if (fullRef.current || !isPhone()) return;
    fullRef.current = true; setFull(true);
    try { window.history.pushState({ ...(window.history.state || {}), thFull: 1 }, ""); } catch { /* без истории работает кнопка «назад» */ }
  }
  function closeFull() {
    if (!fullRef.current) return;
    if (window.history.state && window.history.state.thFull) { try { window.history.back(); return; } catch { /* закроем сами */ } }
    fullRef.current = false; setFull(false);
  }
  useEffect(() => {
    const onPop = () => { if (fullRef.current) { fullRef.current = false; setFull(false); } };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (!full) return;
    document.body.classList.add("th-lock");
    // Высота окна разговора = видимая часть экрана (клавиатура телефона её уменьшает): поле ввода всегда видно.
    const vv = window.visualViewport;
    const fit = () => {
      const el = cardRef.current; if (!el) return;
      el.style.height = (vv ? vv.height : window.innerHeight) + "px";
      el.style.top = (vv ? vv.offsetTop : 0) + "px";
      const c = chatRef.current; if (c) c.scrollTop = c.scrollHeight;
    };
    fit();
    vv?.addEventListener("resize", fit); vv?.addEventListener("scroll", fit); window.addEventListener("resize", fit);
    return () => {
      document.body.classList.remove("th-lock");
      vv?.removeEventListener("resize", fit); vv?.removeEventListener("scroll", fit); window.removeEventListener("resize", fit);
      const el = cardRef.current; if (el) { el.style.height = ""; el.style.top = ""; }
    };
  }, [full]);
  useEffect(() => () => { document.body.classList.remove("th-lock"); }, []);
  // Компьютер: после первого сообщения курсор сразу в нижнем поле, можно продолжать печатать.
  const talk = msgs.length > 0;
  // ── Подписка в Telegram: после нажатия кнопки ждём, пока человек нажмёт «Старт» в боте (Дмитрий 29.11 04:22) ──
  async function subActive(token) {
    try { const j = await fetch("/api/tati/sub-status?t=" + encodeURIComponent(token), { cache: "no-store" }).then((r) => r.json()); return !!(j && j.ok && j.active); } catch { return false; }
  }
  function subStop() { const w = subWatch.current; if (w) { clearInterval(w.timer); subWatch.current = null; } }
  function subDone(w) {
    if (subWatch.current !== w) return;
    subStop();
    setMsgs((m) => [...m.map((x) => (x.sub === w.url ? { ...x, subOn: true } : x)), { role: "assistant", content: t("th_sub_on") }]);
    trackMeta("Subscribe", { content_category: "telegram_selection", content_name: "tati_home" }); // только при согласии на маркетинг
  }
  async function subTick(w) {
    if (subWatch.current !== w || w.busy) return false;
    if (Date.now() > w.until) { subStop(); return false; }
    w.busy = true;
    const on = await subActive(w.token);
    w.busy = false;
    if (on) subDone(w);
    return on;
  }
  function subWatchStart(url) {
    const token = String(url).split("start=s_")[1] || "";
    if (!token) return;
    subStop();
    const w = { url, token, until: Date.now() + 10 * 60e3, warned: false, away: false, busy: false, timer: 0 };
    w.timer = setInterval(() => { if (document.hidden) { w.away = true; return; } subTick(w); }, 3000);
    subWatch.current = w;
  }
  useEffect(() => {
    // Вернулся из Telegram на сайт: несколько быстрых проверок; подтверждения нет = один раз подсказываем нажать «Старт».
    const back = async () => {
      const w = subWatch.current;
      if (!w || document.hidden) { if (w) w.away = true; return; }
      if (!w.away) return;
      w.away = false;
      for (const ms of [0, 1500, 2500, 3000]) {
        if (ms) await new Promise((r) => setTimeout(r, ms));
        if (subWatch.current !== w || document.hidden) return;
        if (await subTick(w)) return;
      }
      if (subWatch.current === w && !w.warned) { w.warned = true; setMsgs((m) => [...m, { role: "assistant", content: t("th_sub_wait") }]); }
    };
    const blur = () => { if (subWatch.current) subWatch.current.away = true; }; // Telegram открылся отдельным приложением
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("blur", blur);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); window.removeEventListener("blur", blur); subStop(); };
  }, []);
  useEffect(() => {
    if (!talk || !loaded.current || isPhone()) return;
    inputRef.current?.focus({ preventScroll: true });
    // Окно разговора целиком на экране: шапка сайта сверху, поле ввода внизу.
    try { cardRef.current?.parentElement?.scrollIntoView({ behavior: "smooth", block: "start" }); } catch { /* старый браузер */ }
  }, [talk]);

  // Номер из бота: грузинский сразу подставляем в объявление как подтверждённый.
  function gotPhone(p) {
    const ge = gePhone(p);
    if (!ge) return;
    setPhoneOk(ge);
    setPhone((cur) => (gePhone(cur) ? cur : ge));
  }

  function fresh() {
    if (busy) return;
    conv.current = ""; setMsgs([]); setInput(""); setDraft(null); setSent(null);
    try { localStorage.removeItem(SENT_KEY); } catch { /* нет localStorage */ }
    setBook(null); setPub({ state: "idle", msg: "" });
    closeFull();
    try { localStorage.removeItem(HIST_KEY); } catch { /* нет localStorage */ }
  }

  // Карта под «Свежими объектами» (HomeMap) показывает варианты Tati. На телефоне сначала сворачиваем разговор.
  function showOnMap(cards) {
    const ids = (cards || []).map((c) => c.id);
    const go = () => window.dispatchEvent(new CustomEvent("bx:tati-map", { detail: { ids } }));
    if (fullRef.current) { closeFull(); setTimeout(go, 450); } else go();
  }

  async function send(e, preset) {
    e?.preventDefault?.();
    const text = String(preset ?? input).trim();
    if (!text || busy) return;
    const voice = voiceNext.current; voiceNext.current = false;
    setVbar(false);
    const wantsMap = MAP_RE.test(text);
    if (wantsMap && text.length <= 40) {
      const lc = [...msgs].reverse().find((m) => m.cards && m.cards.length);
      setMsgs([...msgs, { role: "user", content: text, ...(voice ? { voice: true } : {}) }, { role: "assistant", content: lc ? t("th_map_done") : t("th_map_none") }]);
      setInput(""); setHint(""); setBook(null);
      showOnMap(lc ? lc.cards : []);
      return;
    }
    const next = [...msgs, { role: "user", content: text, ...(voice ? { voice: true } : {}) }];
    setMsgs(next); setInput(""); setBusy(true); setHint(""); setBook(null);
    openFull();
    try {
      const r = await fetch("/api/chat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId: conv.current || undefined, messages: next.slice(-20).map((m) => ({ role: m.role, content: m.content })), lang, home: true, mode, ...(sent ? { ownerSent: true } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.conversationId) conv.current = j.conversationId;
      const cards = cleanCards(j.cards);
      const sub = typeof j.subscribe === "string" && SUB_RE.test(j.subscribe) ? j.subscribe : "";
      setMsgs([...next, { role: "assistant", content: j.reply || "…", ...(cards.length ? { cards, catalogUrl: safeUrl(j.catalogUrl) } : {}), ...(sub ? { sub } : {}) }]);
      if (j.draft && j.draft.deal) { setDraft(j.draft); setPub({ state: "idle", msg: "" }); }
      if (wantsMap && cards.length) showOnMap(cards);
    } catch {
      setMsgs([...next, { role: "assistant", content: "…" }]);
    } finally { setBusy(false); }
  }

  // ── Голос ──
  // Распознанный текст кладём в поле ввода и НЕ отправляем сам: человек правит и жмёт «Отправить» (на телефоне клавиатуру не открываем).
  function putText(text, note) {
    setInput((cur) => (cur ? cur + " " : "") + text);
    voiceNext.current = true;
    setHint(note);
    setVbar(true);
    if (!isPhone()) inputRef.current?.focus();
  }
  function clearVoice() {
    setInput(""); voiceNext.current = false; setVbar(false); setHint("");
  }
  // Кнопки во время записи: «Отправить» = стоп и сразу Tati; «Отмена» = стоп, запись выбрасываем.
  const voiceSend = () => { try { rec.current?.stop?.("send"); } catch { setMic("idle"); } };
  const voiceCancel = () => { try { rec.current?.stop?.("cancel"); } catch { setMic("idle"); } };
  function browserSpeech() {
    const SR = typeof window !== "undefined" && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) { setHint(t(inApp() ? "th_mic_inapp" : "th_mic_off")); return; }
    try {
      const r = new SR();
      r.lang = SR_LANG[lang] || "ru-RU"; r.interimResults = false; r.maxAlternatives = 1;
      let got = false;
      r.onresult = (ev) => { const tx = ev.results?.[0]?.[0]?.transcript || ""; if (tx.trim()) { got = true; putText(tx.trim(), t("th_mic_browser")); } };
      r.onerror = (ev) => { setMic("idle"); setHint(ev.error === "not-allowed" || ev.error === "service-not-allowed" ? t("th_mic_denied") : t("th_mic_fail")); };
      r.onend = () => { setMic("idle"); if (!got) setHint((h) => h || t("th_mic_fail")); rec.current = null; };
      rec.current = r; setMic("rec"); setHint(""); r.start();
    } catch { setMic("idle"); setHint(t("th_mic_off")); }
  }
  async function serverRecord() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setHint(t(inApp() ? "th_mic_inapp" : "th_mic_off")); return; }
    // Живая расшифровка (Scribe Realtime): звуковой контекст создаём сразу по нажатию, токен берём параллельно с разрешением микрофона.
    const ctx = liveOn.current && liveSupported() ? createAudioCtx() : null;
    const tokenP = ctx ? fetch("/api/tati/stt-token", { method: "POST", cache: "no-store" }).then((r) => r.json()).then((j) => { if (j && j.error === "off") liveOn.current = false; return j && j.ok && j.token ? j : null; }).catch(() => null) : null;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { try { ctx?.close(); } catch { /* закрыт */ } setHint(t(inApp() ? "th_mic_inapp" : "th_mic_denied")); return; }
    // how: чем закончилась запись. keep = повторное нажатие на микрофон (текст в поле), send = «Отправить»,
    // cancel = «Отмена», auto = страховка (60 с тишины или 3 минуты): без отправки, текст остаётся в поле.
    let liveSess = null, liveDead = !ctx, liveText = "", stopReq = false, how = "keep";
    let lastVoice = Date.now(), lastSeen = "", an = null, anBuf = null;
    if (ctx) { try { an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an); anBuf = new Uint8Array(an.fftSize); } catch { an = null; } }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    const mr = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    const chunks = [];
    mr.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    mr.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      clearTimeout(mr._cap); clearInterval(mr._sil); rec.current = null;
      try { ctx?.close(); } catch { /* закрыт */ }
      setLive(null);
      if (how === "cancel") { setMic("idle"); setHint(""); return; }
      const finish = (text) => {
        if (how === "send" && !busyRef.current) {
          voiceNext.current = true; setHint("");
          sendRef.current?.(null, ((inputVal.current ? inputVal.current + " " : "") + text).trim());
        } else putText(text, t(how === "auto" ? "th_mic_paused" : "th_mic_check"));
      };
      // Живая расшифровка дала текст: обычное распознавание не нужно. Иначе откат: та же запись уходит в /api/tati/stt.
      if (liveText) { setMic("idle"); finish(liveText); return; }
      const blob = new Blob(chunks, { type: mr.mimeType || type || "audio/webm" });
      if (blob.size < 800) { setMic("idle"); setHint(t("th_mic_fail")); return; }
      setMic("wait");
      try {
        const fd = new FormData();
        fd.append("audio", blob, "voice"); fd.append("lang", lang);
        const j = await fetch("/api/tati/stt", { method: "POST", body: fd }).then((r) => r.json());
        if (j.ok && j.text) finish(j.text); else setHint(j.error === "off" ? t("th_mic_off") : j.error === "empty" ? t("th_mic_empty") : t("th_mic_fail"));
      } catch { setHint(t("th_mic_fail")); }
      setMic("idle");
    };
    const stopMr = () => { try { if (mr.state !== "inactive") mr.stop(); } catch { setMic("idle"); } };
    rec.current = { stop(h) { if (stopReq) { if (h === "cancel") how = h; return; } how = h || "keep"; stopReq = true; if (liveSess && !liveDead) liveSess.stop(); else stopMr(); } };
    setMic("rec"); setHint("");
    mr.start();
    if (ctx) {
      setLive({ fin: "", part: "" });
      liveSess = startLive({
        stream, ctx, tokenP, lang,
        onText: (fin, part) => { const cur = fin + "|" + part; if (cur !== lastSeen) { lastSeen = cur; lastVoice = Date.now(); } setLive({ fin, part }); },
        onDone: (text) => { liveDead = true; liveText = text; stopMr(); },
        onFail: () => { liveDead = true; lastVoice = Date.now(); setLive(null); if (stopReq) stopMr(); }, // запись продолжается, уйдёт в обычное распознавание
      });
    }
    // Страховка, без отправки: 60 с тишины (живая расшифровка: нет новых слов; без неё: по уровню звука) или 3 минуты записи.
    mr._sil = setInterval(() => {
      if (liveDead && an) { try { an.getByteTimeDomainData(anBuf); let pk = 0; for (let i = 0; i < anBuf.length; i++) { const d = Math.abs(anBuf[i] - 128); if (d > pk) pk = d; } if (pk > 10) lastVoice = Date.now(); } catch { /* нет данных */ } }
      if (Date.now() - lastVoice > SILENCE_MS) { try { rec.current?.stop?.("auto"); } catch { /* уже остановлена */ } }
    }, 500);
    mr._cap = setTimeout(() => { try { rec.current?.stop?.("auto"); } catch { /* уже остановлена */ } }, MAX_REC_MS);
  }
  function toggleMic() {
    if (mic === "wait") return;
    if (mic === "rec") { try { rec.current?.stop?.("keep"); } catch { setMic("idle"); } return; }
    if (sttOn.current) serverRecord(); else browserSpeech();
  }

  // ── Фото ──
  function addFiles(list) {
    const files = [...(list || [])].filter((f) => f && String(f.type || "").startsWith("image/"));
    if (!files.length) return;
    setPhotos((cur) => [...cur, ...files.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_PHOTOS));
    if (!draft) { if (mode !== "let" && mode !== "sell") setMode("let"); setHint(t("th_photo_hint")); }
  }
  function removePhoto(i) { setPhotos((cur) => { const x = cur[i]; if (x) URL.revokeObjectURL(x.url); return cur.filter((_, k) => k !== i); }); }
  function setCover(i) { setPhotos((cur) => cur.map((p, k) => ({ ...p, cover: k === i ? !p.cover : false }))); }

  // ── Точка на карте по адресу черновика (T-20261201-01): тот же геокодер MapTiler, что в форме /add. ──
  const isUpd = !!(draft && sent && !lab && sent.deal === draft.deal && normA(sent.addr) === normA(draft.address));
  const geoKey = draft ? [draft.address, draft.city].filter(Boolean).join(", ") : "";
  useEffect(() => {
    if (!geoKey) { setGeo(null); return; }
    if (geo && geo.key === geoKey) return; // адрес не менялся: точку (в том числе поправленную вручную) не трогаем
    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    if (!key) return;
    let off = false;
    setGeoBusy(true);
    fetch(`https://api.maptiler.com/geocoding/${encodeURIComponent(geoKey + ", Georgia")}.json?key=${key}&limit=1&country=ge`)
      .then((r) => r.json())
      .then((j) => { const c = j?.features?.[0]?.center; if (!off) setGeo(Array.isArray(c) && c.length === 2 ? { lat: c[1], lng: c[0], key: geoKey, manual: false } : { key: geoKey, none: true }); })
      .catch(() => { if (!off) setGeo({ key: geoKey, none: true }); })
      .finally(() => { if (!off) setGeoBusy(false); });
    return () => { off = true; };
  }, [geoKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Подтверждение через бота Telegram (тот же механизм, что вход в кабинет) ──
  async function checkLogin() {
    if (!loginToken.current) return;
    try {
      const j = await fetch("/api/tg-login-poll?token=" + loginToken.current, { cache: "no-store" }).then((r) => r.json());
      if (j.ok) {
        clearInterval(loginTimer.current); loginToken.current = "";
        const me = await fetch("/api/me", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ in: true }));
        setAuth({ in: true, name: me.name || "", tg: true }); setPub({ state: "idle", msg: "" });
        gotPhone(j.phone);
      } else if (j.expired) { clearInterval(loginTimer.current); loginToken.current = ""; setPub({ state: "idle", msg: "" }); }
    } catch { /* сеть: проверим на следующем тике */ }
  }
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") checkLogin(); };
    document.addEventListener("visibilitychange", onVis); window.addEventListener("focus", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("focus", onVis); };
  }, []);
  async function confirmTg() {
    const win = window.open("about:blank", "_blank"); // сразу по нажатию, иначе телефон блокирует окно
    try {
      // phone=1: бот попросит «Поделиться номером» и только потом завершит вход (подтверждение номера, этап 2).
      const { token, url } = await fetch("/api/tg-login-init?phone=1", { cache: "no-store" }).then((r) => r.json());
      if (!token) { win?.close(); setPub({ state: "err", msg: t("th_d_err") }); return; }
      loginToken.current = token; setBotUrl(url);
      if (win && !win.closed) win.location.href = url; else window.location.href = url;
      setPub({ state: "wait", msg: "" });
      clearInterval(loginTimer.current);
      let tries = 0;
      loginTimer.current = setInterval(() => { tries++; if (tries > 240) { clearInterval(loginTimer.current); setPub({ state: "idle", msg: "" }); return; } checkLogin(); }, 2500);
    } catch { win?.close(); setPub({ state: "err", msg: t("th_d_err") }); }
  }

  async function publish() {
    if (!draft || pub.state === "busy") return;
    const ph = gePhone(phone);
    if (!ph) { setPub({ state: "err", msg: t("th_d_phone_bad") }); return; }
    setPub({ state: "busy", msg: "" });
    try {
      const urls = [], hashes = [];
      // Обложка (T-20261201-01): отмеченную собственником ставим первой; иначе выберет модель после загрузки.
      const own = photos.findIndex((p) => p.cover);
      const list = own > 0 ? [photos[own], ...photos.filter((_, k) => k !== own)] : photos;
      for (const p of list.slice(0, MAX_PHOTOS)) {
        const hash = await sha256Hex(p.file);
        const blob = await compressImage(p.file, { maxDim: 1600, targetKB: 200, watermark: true });
        const fd = new FormData(); fd.append("photo", blob, "photo.jpg");
        const j = await fetch("/api/upload-photo", { method: "POST", body: fd }).then((r) => r.json()).catch(() => ({}));
        if (j.ok && j.url) { urls.push(j.url); hashes.push(hash); }
      }
      if (own < 0 && urls.length > 1) {
        const c = await fetch("/api/tati/cover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photos: urls }) }).then((r) => r.json()).catch(() => ({}));
        const i = Number.isInteger(c?.cover) ? c.cover : -1;
        if (i > 0 && i < urls.length) { urls.unshift(urls.splice(i, 1)[0]); hashes.unshift(hashes.splice(i, 1)[0]); }
      }
      const rules = [draft.pets === "no" ? t("th_d_pets_no") : "", draft.kids === "no" ? t("th_d_kids_no") : ""].filter(Boolean).join(", ");
      const about = [draft.description, rules, draft.term ? `${t("th_d_term")}: ${draft.term}` : "", draft.available_from ? `${t("th_d_from")}: ${draft.available_from}` : ""].filter(Boolean).join("\n");
      const payload = {
        deal: draft.deal, type: draft.type, city: draft.city, address: draft.address, price: String(draft.price), currency: draft.currency,
        rooms: String(draft.rooms ?? ""), area: String(draft.area || ""), floor: draft.floor || "", about, amenities: draft.amenities || [], condition: draft.condition || "",
        contact: ph, photos: urls, photo_hashes: hashes, lang, sellerType: draft.seller_type === "agent" ? "agent" : "owner", ...(lab ? { isTest: true } : {}), ...(isUpd ? { updateId: sent.id } : {}),
        complex: draft.complex || "", noCommission: draft.seller_type !== "agent", // собственник сам = без комиссии
        ...(geo && typeof geo.lat === "number" && geo.key === geoKey ? { lat: geo.lat, lng: geo.lng } : {}),
      };
      const r = await fetch("/api/add-listing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (j.ok) {
        setPub({ state: "done", msg: j.test ? t("th_d_ok_test") : j.updated ? t("th_d_updated") : j.status === "approved" ? t("th_d_ok") : t("th_d_ok_pending") });
        if (!j.test && j.id && !j.updated) trackMeta("SubmitApplication", { content_category: "listing", content_name: "tati_home" }); // только при согласии на маркетинг
        if (!j.test && j.id) { const s = { id: j.id, deal: draft.deal, addr: draft.address, ts: Date.now() }; setSent(s); try { localStorage.setItem(SENT_KEY, JSON.stringify(s)); } catch { /* нет localStorage */ } }
        photos.forEach((p) => URL.revokeObjectURL(p.url)); setPhotos([]);
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* нет localStorage */ }
      } else if (j.error === "auth") { setAuth({ in: false, name: "" }); setPub({ state: "idle", msg: "" }); }
      else setPub({ state: "err", msg: j.error === "limit" ? t("th_d_limit") : j.error === "need_sql" ? t("th_d_need_sql") : j.error === "phone" ? t("th_d_phone_bad") : t("th_d_err") });
    } catch { setPub({ state: "err", msg: t("th_d_err") }); }
  }

  // ── Запись на показ: заявка в «Заявки». Время и место подтверждает Татьяна (правило 26.11). ──
  async function sendBook(e) {
    e.preventDefault();
    if (!book || book.state === "busy") return;
    const contact = String(book.phone || "").trim();
    if (contact.replace(/[^\dA-Za-z@]/g, "").length < 5) { setBook({ ...book, state: "err" }); return; }
    setBook({ ...book, state: "busy" });
    const card = book.cards.find((c) => c.id === book.pick) || null;
    const list = (card ? [card] : book.cards).map((c) => [c.title, c.price, c.address].filter(Boolean).join(", ")).join(" | ");
    try {
      const r = await fetch("/api/lead", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: (lab ? "ТЕСТ " : "") + String(book.name || "").trim(), phone: contact, typeKey: "viewing", type: t("th_book_h"),
          object: card ? [card.title, card.address].filter(Boolean).join(", ") : "", listingId: card ? card.id : "",
          comment: `${lab ? "[ТЕСТ tati-lab] " : "[Tati] "}${t("th_book_h")}: ${list}`.slice(0, 1000), source: lab ? "tati-lab" : "tati-home",
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok) { setBook(null); setMsgs((m) => [...m, { role: "assistant", content: t("th_book_ok") }]); }
      else setBook({ ...book, state: "err" });
    } catch { setBook({ ...book, state: "err" }); }
  }

  const recUi = mic === "rec" && !!sttOn.current; // запись с кнопками «Отправить / Отмена» (не распознавание браузера)
  const recHint = t(recUi ? "th_mic_live" : "th_mic_on");
  const micHint = hint || (mic === "rec" ? recHint : mic === "wait" ? t("th_mic_wait") : t("th_mic_idle"));
  inputVal.current = input;
  sendRef.current = send;
  busyRef.current = busy;
  // Строка под микрофоном: пока говорят, серым черновик и чёрным окончательный текст + «Отправить / Отмена»;
  // после остановки без отправки — «Отправить / Стереть» (текст уже в поле ввода, его можно править).
  const liveLine = (cls) => (recUi || live || (vbar && input.trim())) ? (
    <div className={"th-live" + (cls ? " " + cls : "")}>
      {live && <p className="th-live-tx" aria-live="polite">{live.fin && <b>{live.fin} </b>}{live.part && <span>{live.part}</span>}{!live.fin && !live.part && <span>…</span>}</p>}
      {recUi ? (
        <div className="th-live-acts th-live-rec">
          <button type="button" className="th-live-send th-live-go" onClick={voiceSend}><IcSend /> {t("th_send")}</button>
          <button type="button" className="th-live-clear th-live-x" onClick={voiceCancel}><IcX /> {t("th_live_cancel")}</button>
        </div>
      ) : !live && (
        <div className="th-live-acts">
          <button type="button" className="th-live-send" disabled={busy} onClick={() => send(null, input)}>{t("th_send")}</button>
          <button type="button" className="th-live-clear" onClick={clearVoice}>{t("th_live_clear")}</button>
        </div>
      )}
    </div>
  ) : null;
  const dealLabel = draft ? t(draft.deal === "sale" ? "th_d_sale" : draft.deal === "daily" ? "th_d_daily" : "th_d_rent") : "";
  const fmtPrice = (d) => (d.currency === "GEL" ? "₾" : "$") + String(d.price).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (d.deal === "rent" ? t("ps_rent") : d.deal === "daily" ? t("ps_daily") : "");
  const examples = [t("th_eg1"), t("th_eg2"), t("th_eg3")];
  const lastCards = [...msgs].reverse().find((m) => m.cards && m.cards.length);

  const micBtn = (big) => (
    <button type="button" onClick={toggleMic} aria-label={t("th_mic_aria")} aria-pressed={mic === "rec"} disabled={mic === "wait"}
      className={"th-mic" + (big ? " th-mic-big" : "") + (mic === "rec" ? " on" : "") + (mic === "wait" ? " wait" : "")}>
      <IcMic s={big ? 38 : 28} />
    </button>
  );

  const composer = (inTalk) => (
    <form className="th-inputbar" onSubmit={send}>
      <label htmlFor="tati-input" className="th-sr">{t("th_input_label")}</label>
      <input id="tati-input" ref={inputRef} value={input} onChange={(e) => { setInput(e.target.value); if (!e.target.value) { voiceNext.current = false; setVbar(false); } }} onFocus={inTalk ? openFull : undefined}
        maxLength={1000} placeholder={inTalk ? t("th_ph_talk") : t("th_ph_" + mode)} autoComplete="off" enterKeyHint="send" />
      <button type="button" className="th-sq" aria-label={t("th_attach")} onClick={() => fileRef.current?.click()}><IcClip />{photos.length > 0 && <i>{photos.length}</i>}</button>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
      <span className={inTalk ? "th-mic-talk" : "th-mic-inline"}>{micBtn(false)}</span>
      <button type="submit" className="th-sq th-sendbtn" aria-label={t("th_send")} disabled={busy || !input.trim()}><IcSend /></button>
    </form>
  );
  const modeBtns = (
    <div className="th-modes" role="group" aria-label={t("th_title")}>
      {MODES.map((m) => (
        <button type="button" key={m} className={"th-mode" + (mode === m ? " on" : "")} aria-pressed={mode === m} onClick={() => { setMode(m); if (!isPhone()) inputRef.current?.focus(); }}>{t("th_m_" + m)}</button>
      ))}
    </div>
  );

  return (
    <>
      <section className="th-hero">
        <div className="th-hero-photo" aria-hidden="true" />
        <div className="wrap th-hero-in">
          <div className="th-hero-txt">
            <div className="th-badge">{t("th_badge")}</div>
            <h1>{t("th_h1_pre")} <span className="accent">{t("georgia")}</span><br />{t("th_h1_post")}</h1>
            <p>{t("th_sub")}</p>
          </div>
          <div className="th-stats">
            {count > 0 && <div><b>{count}</b><span>{t("st_objects")}</span></div>}
            <div><b>0%</b><span>{t("st_commission")}</span></div>
            <div><b>24/7</b><span>{t("th_st_tati")}</span></div>
            <div className="th-stat-l"><b>3</b><span>{t("st_langs")}</span></div>
          </div>
        </div>
      </section>

      <section className={"wrap th-card-wrap" + (full ? " th-wrap-full" : "")} id="tati">
        {!talk ? (
          <div className="th-card">
            <div className="th-left">
              <div className="th-head">
                <div className="th-ava"><img src={AVATAR} alt="Tati" width={72} height={72} /><span className="th-dot" /></div>
                <div>
                  <h2>{t("th_title")}</h2>
                  <div className="th-online">{t("th_online")}</div>
                </div>
              </div>
              {modeBtns}
              <div className="th-microw">{micBtn(true)}<div className="th-hint" aria-live="polite">{micHint}</div>{liveLine("")}</div>
              {composer(false)}
              {liveLine("th-live-desk")}
              <div className="th-hint th-hint-desk" aria-live="polite">{micHint}</div>
              <div className="th-egs">
                <span>{t("th_eg")}</span>
                {examples.map((x) => <button type="button" key={x} onClick={() => { setInput(x); inputRef.current?.focus(); }}>«{x}»</button>)}
              </div>
              <div className="th-steps">
                {[1, 2, 3].map((n) => (
                  <div key={n}><i>{n}</i><b>{t(`th_s${n}_h`)}</b><span>{t(`th_s${n}_p`)}</span></div>
                ))}
              </div>
            </div>
            <div className="th-right">
              <div className="th-chat-top"><span>{t("th_example")}</span></div>
              <div className="th-chat">
                  <div className="th-b th-b-u"><div className="th-vtag"><IcMic s={14} /> {t("th_voice_tag")} · 0:07</div>{t("th_ex_u")}</div>
                  <div className="th-row"><img src={AVATAR} alt="" width={28} height={28} /><div className="th-b th-b-a">{t("th_ex_a")}</div></div>
                  <div className="th-row"><img src={AVATAR} alt="" width={28} height={28} /><div className="th-b th-b-a">{t("th_ex_a2")}</div></div>
                  <div className="th-row"><img src={AVATAR} alt="" width={28} height={28} /><div className="th-b th-b-a th-b-hello">{t("th_hello")}</div></div>
              </div>
            </div>
          </div>
        ) : (
          <div className={"th-card th-talk" + (full ? " th-full" : "")} ref={cardRef}>
            <div className="th-talk-head">
              {full && <button type="button" className="th-back" onClick={closeFull} aria-label={t("th_back")}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>}
              <div className="th-ava th-ava-sm"><img src={AVATAR} alt="Tati" width={44} height={44} /><span className="th-dot" /></div>
              <div className="th-talk-who">
                <h2>{t("th_title")}</h2>
                <div className="th-online">{t("th_online")}</div>
              </div>
              <button type="button" className="th-newbtn" onClick={fresh} disabled={busy}>{t("th_new")}</button>
            </div>
            <div className="th-chat" ref={chatRef} aria-live="polite">
              {msgs.map((m, i) => m.role === "user" ? (
                <div key={i} className="th-b th-b-u">{m.voice && <div className="th-vtag"><IcMic s={14} /> {t("th_voice_tag")}</div>}{m.content}</div>
              ) : (
                <div key={i} className="th-turn">
                  <div className="th-row"><img src={AVATAR} alt="" width={28} height={28} /><div className="th-b th-b-a"><Reply text={m.content} /></div></div>
                  {m.sub && (m.subOn ? (
                    <div className="th-sub"><span className="th-sub-ok">{t("th_sub_on")}</span></div>
                  ) : (
                    <div className="th-sub">
                      <a className="th-gold" href={m.sub} target="_blank" rel="noopener noreferrer" onClick={() => subWatchStart(m.sub)}>{t("th_sub_btn")}</a>
                      <span className="th-soft th-small">{t("th_sub_note")}</span>
                    </div>
                  ))}
                  {/* То же самое уведомлением в приложение Baylux (этап 2 приложения): вместо Telegram или вместе с ним */}
                  {m.sub && <AppPush subUrl={m.sub} />}
                  {m.cards && m.cards.length > 0 && (
                    <>
                      <div className="th-cards">
                        {m.cards.map((c) => (
                          <Link key={c.id} href={L(c.url)} target="_blank" className="th-pc">
                            <img src={c.img || "/placeholder-baylux.jpg"} alt={c.title} loading="lazy" />
                            <div><b>{c.price}</b><span>{c.title}</span><span>{c.address}</span></div>
                          </Link>
                        ))}
                      </div>
                      {m === lastCards && !book && (
                        <div className="th-acts">
                          <button type="button" className="th-gold" onClick={() => setBook({ cards: m.cards, pick: m.cards.length === 1 ? m.cards[0].id : "", name: "", phone: "", state: "idle" })}>{t("th_book")}</button>
                          {m.catalogUrl && <Link className="th-navy" href={L(m.catalogUrl)} target="_blank">{t("th_all")}</Link>}
                          <button type="button" className="th-plain" onClick={() => showOnMap(m.cards)}>{t("th_map_btn")}</button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
              {busy && <div className="th-typing">{t("th_typing")}</div>}

              {book && (
                <form className="th-panel" onSubmit={sendBook}>
                  <b>{t("th_book_h")}</b>
                  <p>{t("th_book_p")}</p>
                  {book.cards.length > 1 && (
                    <label>{t("th_book_which")}
                      <select value={book.pick} onChange={(e) => setBook({ ...book, pick: e.target.value })}>
                        <option value="">{t("th_book_any")}</option>
                        {book.cards.map((c) => <option key={c.id} value={c.id}>{[c.price, c.title, c.address].filter(Boolean).join(" · ")}</option>)}
                      </select>
                    </label>
                  )}
                  <label>{t("th_name")}<input value={book.name} onChange={(e) => setBook({ ...book, name: e.target.value })} maxLength={100} autoComplete="name" /></label>
                  <label>{t("th_phone")}<input value={book.phone} onChange={(e) => setBook({ ...book, phone: e.target.value, state: "idle" })} maxLength={100} autoComplete="tel" inputMode="tel" required /></label>
                  {book.state === "err" && <div className="th-err" role="alert">{t("th_book_err")}</div>}
                  <div className="th-acts">
                    <button type="submit" className="th-gold" disabled={book.state === "busy"}>{t("th_book_send")}</button>
                    <button type="button" className="th-plain" onClick={() => setBook(null)}>{t("th_cancel")}</button>
                  </div>
                </form>
              )}

              {draft && (
                <div className="th-panel th-draft">
                  <b>{t("th_d_h")}{lab ? " · [ТЕСТ]" : ""}</b>
                  <div className="th-d-main">
                    <span className="th-d-deal">{dealLabel}</span>
                    <strong>{fmtPrice(draft)}</strong>
                  </div>
                  <div className="th-d-line">{[typeLabel(lang, draft.type), draft.type !== "Студия" && draft.rooms ? `${draft.rooms} ${t("rooms_short")}` : "", draft.area ? `${draft.area} ${t("sqm")}` : "", draft.floor ? `${draft.floor} ${t("th_d_floor")}` : ""].filter(Boolean).join(" · ")}</div>
                  <div className="th-d-line">{[draft.complex ? `${t("th_d_complex")} ${draft.complex}` : "", draft.address, draft.city].filter(Boolean).join(", ")}</div>
                  {(draft.pets === "no" || draft.kids === "no") && <div className="th-d-line">{[draft.pets === "no" ? t("th_d_pets_no") : "", draft.kids === "no" ? t("th_d_kids_no") : ""].filter(Boolean).join(", ")}</div>}
                  {draft.seller_type !== "agent" && <div className="th-d-line"><span className="th-d-nocom">{t("th_d_nocom")}</span></div>}
                  {draft.term && <div className="th-d-line">{t("th_d_term")}: {draft.term}</div>}
                  {draft.available_from && <div className="th-d-line">{t("th_d_from")}: {draft.available_from}</div>}
                  {draft.condition && <div className="th-d-line">{t("cond_" + draft.condition)}</div>}
                  {draft.amenities?.length > 0 && <div className="th-d-line">{draft.amenities.join(", ")}</div>}
                  {draft.description && <p>{draft.description}</p>}
                  <p className="th-soft">{t("th_d_hint")}</p>
                  {isUpd && pub.state !== "done" && <p className="th-soft">{t("th_d_upd_note")}</p>}

                  {pub.state === "done" ? (
                    <>
                      <div className="th-ok" role="status">{pub.msg}</div>
                      <div className="th-acts"><Link className="th-navy" href={L("/my/objects")}>{t("th_d_my")}</Link></div>
                    </>
                  ) : (
                    <>
                      <div className="th-d-map">
                        {/* Карта создаётся, когда адрес уже найден: MapPicker берёт стартовую точку только при создании (key = адрес). */}
                        {geo && geo.key === geoKey && !geoBusy && <MapPicker key={geoKey} point={typeof geo.lat === "number" ? { lat: geo.lat, lng: geo.lng } : null} onPick={(lat, lng) => setGeo({ lat, lng, key: geoKey, manual: true })} />}
                        <p className="th-soft">{geoBusy ? t("th_d_map_load") : geo && typeof geo.lat === "number" ? t("th_d_map") : t("th_d_map_none")}</p>
                      </div>
                      <div className="th-d-ph">
                        {photos.map((p, i) => (
                          <span key={p.url} className={p.cover ? "th-d-cov" : ""}><img src={p.url} alt="" /><button type="button" aria-label={t("th_d_remove")} onClick={() => removePhoto(i)}>×</button><button type="button" className="th-d-star" aria-label={t("th_d_cover_set")} aria-pressed={!!p.cover} onClick={() => setCover(i)}>★</button>{p.cover && <em>{t("th_d_cover")}</em>}</span>
                        ))}
                        {photos.length < MAX_PHOTOS && <button type="button" className="th-d-add" onClick={() => fileRef.current?.click()}>+ {t("th_d_add")}</button>}
                      </div>
                      {photos.length === 0 ? <p className="th-soft">{t("th_d_nophoto")}</p> : photos.length > 1 && <p className="th-soft">{t("th_d_cover_hint")}</p>}
                      {auth && auth.in && (
                        <label>{t("th_d_phone")}<input value={phone} onChange={(e) => { setPhone(e.target.value); if (pub.state === "err") setPub({ state: "idle", msg: "" }); }} placeholder="+995 5XX XX XX XX" autoComplete="tel" inputMode="tel" maxLength={20} /></label>
                      )}
                      {auth && auth.in && (phoneOk && gePhone(phone) === phoneOk
                        ? <div className="th-ok th-ok-sm" role="status">✓ {t("th_d_phone_ok")}</div>
                        : <p className="th-soft">{t("th_d_phone_not")}</p>)}
                      {pub.state === "err" && <div className="th-err" role="alert">{pub.msg}</div>}
                      {auth && auth.in ? (
                        <>
                          <p className="th-soft">{t("th_d_in")} {auth.name || "✓"}</p>
                          <div className="th-acts">
                            <button type="button" className="th-gold" onClick={publish} disabled={pub.state === "busy"}>{pub.state === "busy" ? t("th_d_busy") : lab ? t("th_d_publish_test") : isUpd ? t("th_d_update") : t("th_d_publish")}</button>
                            {auth.tg && !(phoneOk && gePhone(phone) === phoneOk) && <button type="button" className="th-plain" onClick={confirmTg} disabled={pub.state === "wait" || pub.state === "busy"}>{t("th_d_phone_confirm")}</button>}
                          </div>
                          {pub.state === "wait" && <p className="th-soft" role="status">{t("th_d_wait")} {botUrl && <a className="th-link" href={botUrl} target="_blank" rel="noopener noreferrer">{t("th_d_open")}</a>}</p>}
                        </>
                      ) : (
                        <>
                          <p className="th-soft">{t("th_d_confirm_p")}</p>
                          <div className="th-acts">
                            <button type="button" className="th-gold" onClick={confirmTg} disabled={pub.state === "wait"}>{t("th_d_confirm")}</button>
                            <Link className="th-plain" href={L("/my")}>{t("th_d_other")}</Link>
                          </div>
                          {pub.state === "wait" && <p className="th-soft" role="status">{t("th_d_wait")} {botUrl && <a className="th-link" href={botUrl} target="_blank" rel="noopener noreferrer">{t("th_d_open")}</a>}</p>}
                        </>
                      )}
                      <p className="th-soft th-small">{t("th_d_consent")}</p>
                    </>
                  )}
                </div>
              )}
              <div ref={endRef} />
            </div>
            <div className="th-compose">
              {modeBtns}
              {composer(true)}
              {liveLine("")}
              <div className="th-hint" aria-live="polite">{hint || (mic === "rec" ? recHint : mic === "wait" ? t("th_mic_wait") : "")}</div>
            </div>
          </div>
        )}
        {!full && (
          <div className="th-follow">
            <div className="th-follow-txt"><b>{t("th_follow_h")}</b><span>{t("th_follow_p")}</span></div>
            <div className="th-acts">
              <button type="button" className="th-follow-btn th-follow-tg" onClick={() => send(null, t("th_follow_say"))} disabled={busy}>
                {t("th_follow_tg")}
              </button>
              {/* WhatsApp: не подписка, а живой разговор с менеджером (Дмитрий 29.11) */}
              <a className="th-wa-human" href={`https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(t("wa_human_text") + (lastAsk ? " " + t("wa_human_ask") + lastAsk : ""))}`} target="_blank" rel="noopener noreferrer">{t("wa_human")}</a>
              {/* Приложение Baylux справа (Дмитрий 29.11 05:08: Telegram, WhatsApp, справа «Установить») */}
              <AppInstall className="th-follow-btn th-follow-app" />
            </div>
          </div>
        )}
      </section>
    </>
  );
}
