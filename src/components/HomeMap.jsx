"use client";
// Блок «Искать на карте» на новой главной (T-20261128-06, п. H) и большая карта /map (variant="screen").
// T-20261129-02 (Дмитрий 29.11): метки привязаны к домам.
//   - все метки одного вида (золотых ★ нет); в списке дома наши и собственники идут первыми;
//   - одна метка на дом: «3 · от $450»; метка стоит в центре здания (привязка из listing_geo, а для остальных
//     точек дом ищется прямо на карте при приближении, до 40 м);
//   - круги с числом (кластеры) только на мелком масштабе, с масштаба 16 всегда дома;
//   - клик по дому на карте (даже без меток) подсвечивает его контур и открывает список объявлений этого дома;
//     пустой дом → «нет объявлений · подписаться на этот дом» (заявка);
//   - кнопка «3D» наклоняет карту, дома становятся объёмными;
//   - фильтры: Все / Аренда / Продажа / Посуточно и «цена до»;
//   - Tati: «покажи на карте» → событие bx:tati-map { ids } → на карте остаются только её варианты.
// T-20261129-08: «Только проверенные» (отметка «Проверено Baylux») и поиск по нарисованной области:
//   кнопка «Нарисовать область» → обводим пальцем или мышью → на карте остаются только объявления внутри контура;
//   область, сделка и «цена до» записываются в адрес страницы (ссылку можно отправить); «Подписаться на эту область» даёт
//   ссылку на бота (api/map-subscribe), дальше подписка работает как подписка из чата Tati.
// Точки грузятся один раз из /api/map-points, когда блок подходит к экрану (главная от этого не тяжелеет).
// Метки и кластеры — HTML-оверлеи (как в MapView): им не нужны шрифты стиля Mapbox.
// T-20261129-05 (3D зависало, карта долго открывалась):
//   - поиск дома для точек без привязки шёл на каждой остановке карты пачкой до 80 точек, каждая точка = десятки запросов
//     по всему экрану (замер: 0,3 с на точку при наклоне, до 29 с подряд). Теперь один запрос на точку, порциями по 14 мс,
//     в 3D не выполняется вовсе;
//   - метки пересчитываются не на каждом кадре, а раз в 200 мс и только для видимой части экрана (не больше MAX_PINS);
//   - курсор над домом: не чаще раза в 120 мс, не во время движения, запрос только по слоям зданий;
//   - наклон не больше 60°, объёмные дома с масштаба 16, подписи без анимации;
//   - потеря графического контекста: карта пересоздаётся сама, без перезагрузки страницы;
//   - библиотека карты и точки грузятся одновременно и заранее (за полтора экрана до блока), карта показывается, не дожидаясь точек;
//   - п. 7: слабое устройство определяется само (isWeakDevice) → лёгкий режим: объёмные дома только по кнопке «3D» (с подсказкой),
//     упрощённый вид, меньше меток. Если в 3D первые 3 секунды движения идут медленнее 25 кадров/с, 3D один раз выключается само.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import "mapbox-gl/dist/mapbox-gl.css";
import { MAPBOX_TOKEN } from "@/config";
import { useLang } from "@/components/LangContext";
import { withLang } from "@/lib/i18nPath";
import { typeLabel, cityLabel, translitAddress } from "@/lib/dict";
import { addBuildingLayers, buildingAtPixel, buildingNear, hasBuildingAt, highlightBuilding, inBuilding, isWeakDevice, simplifyStyle, Tilt3D, BLD_ZOOM } from "@/lib/geo/mapBuildings";
import { parseArea, areaToString, inArea, simplifyLine, ringArea } from "@/lib/geo/area";
import "./map-geo.css";
import { DAILY_ENABLED } from "@/config";

const DEALS = ["all", "rent", "sale", ...(DAILY_ENABLED ? ["daily"] : [])]; // T-20261206-02
const DEAL_OF = { 1: "rent", 2: "sale", 3: "daily" };
const DEALCLASS = { sale: "b-sale", rent: "b-rent", daily: "b-daily" };
const PRICES = { rent: [300, 500, 700, 1000, 1500, 2500], sale: [50000, 80000, 120000, 200000, 350000], daily: [30, 50, 80, 120, 200] };
const CENTER = [41.632, 41.642]; // [lng, lat] Батуми
const SRC = "hm-pts";
const AREA_SRC = "hm-area";
const EMPTY_FC = { type: "FeatureCollection", features: [] };
const MAX_ZOOM = 19;
const CLUSTER_MAX = 15;   // с масштаба 16 кластеров нет: только дома
const SNAP_ZOOM = 15.5;   // с этого масштаба ищем дом для точек без привязки
const MAX_PITCH = 60;     // сильнее не наклоняем: у горизонта карта грузит и рисует в разы больше домов
const MAX_PINS = 140;     // меток домов на экране одновременно (ближайшие к центру)
const MAX_PINS_LIGHT = 60; // то же в лёгком режиме
const FPS_MIN = 25;       // ниже этого в 3D → лёгкий режим
const SYNC_MS = 200;      // метки пересчитываются не чаще
const SNAP_SLICE_MS = 14; // порция поиска домов за один проход
const usdOf = (p, rate) => (p.priceNum ? (p.gel ? p.priceNum / rate : p.priceNum) : 0);

const money = (n) => "$" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
function shortPrice(p) {
  const n = p.priceNum;
  if (!n) return "•";
  const sym = p.gel ? "₾" : "$";
  if (n >= 1000) { const k = n / 1000; return sym + (k >= 100 ? Math.round(k) : Math.round(k * 10) / 10) + "k"; }
  return sym + n;
}
const toPoint = (a) => ({
  bk: a[16] || "", rough: a[17] === 1, vf: a[18] === 1,
  id: a[0], slug: a[1], lat: a[2], lng: a[3], deal: DEAL_OF[a[4]], priceNum: a[5], gel: a[6] === 1, price: a[7],
  type: a[8], rooms: a[9], area: a[10], img: a[11], tier: a[12], name: a[13], city: a[14], kind: a[15] ? "complex" : "house",
});
const safeImg = (u) => (typeof u === "string" && (/^https:\/\//.test(u) || /^\/[^/]/.test(u)) ? u : "");

export default function HomeMap({ variant = "home" }) {
  const screen = variant === "screen";
  const ctx = useLang() || {};
  const lang = ["ru", "en", "ka"].includes(ctx.lang) ? ctx.lang : "ru";
  const t = ctx.t || ((k) => k);

  const [state, setState] = useState("idle"); // idle | loading | ready | err
  const [pts, setPts] = useState([]);
  const [rate, setRate] = useState(2.7);
  const [deal, setDeal] = useState("all");
  const [max, setMax] = useState(0);
  const [pick, setPick] = useState(null); // ids из подборки Tati или null
  const [card, setCard] = useState(null); // { items, title, at: [lng, lat], bld } — выбранный дом
  const [mapOk, setMapOk] = useState(false);
  const [snapV, setSnapV] = useState(0);  // растёт, когда на карте нашлись дома для точек без привязки
  const [want, setWant] = useState(false); // блок подошёл к экрану: пора создавать карту
  const [gen, setGen] = useState(0);       // растёт, когда карту надо пересоздать (потерян графический контекст)
  const [note, setNote] = useState("");    // короткая подсказка поверх карты (3D на слабом устройстве)
  const [vfOnly, setVfOnly] = useState(false); // «Только проверенные»
  const [area, setArea] = useState(null);      // нарисованная область: [[lng, lat], …] или null
  const [drawing, setDrawing] = useState(false);
  const [sub, setSub] = useState(null);        // подписка на область: null | { st: "busy" | "ok" | "err", url }
  const [urlReady, setUrlReady] = useState(false); // параметры из адреса страницы прочитаны

  const boxRef = useRef(null);
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const glRef = useRef(null);
  const wantRef = useRef(false);
  const housesRef = useRef([]);         // дома текущего фильтра (индекс = свойство h точки на карте)
  const markers = useRef(new Map());    // метки кластеров и домов
  const fitRef = useRef(false);
  const rtRef = useRef(new Map());      // id объявления → { key, lng, lat }: дом, найденный на карте в этом сеансе
  const triedRef = useRef(new Set());   // ключи домов, для которых здание уже искали
  const libRef = useRef(null);          // обещание с библиотекой карты (грузится один раз, одновременно с точками)
  const syncT = useRef(0);              // таймер пересчёта меток
  const snapT = useRef(0);              // таймер следующей порции поиска домов
  const snapDirty = useRef(false);      // найдены новые дома, метки ещё не пересобраны
  const lostT = useRef(0);              // таймер ожидания восстановления графического контекста
  const lostN = useRef(0);              // сколько раз карту уже пересоздавали
  const camRef = useRef(null);          // вид карты перед пересозданием
  const lightRef = useRef(false);       // лёгкий режим (слабое устройство)
  const noteT = useRef(0);
  const drawPts = useRef([]);           // точки линии, пока область рисуют (пиксели внутри карты)
  const drawLine = useRef(null);        // <polyline> с этой линией
  const areaFit = useRef(false);        // область пришла из ссылки: показать её целиком
  // Имена параметров в адресе страницы: на большой карте короткие, на главной с буквой m (там свои параметры).
  const QK = screen ? { deal: "deal", max: "max", vf: "verified" } : { deal: "mdeal", max: "mmax", vf: "mverified" };
  const tRef = useRef(t); tRef.current = t;
  const langRef = useRef(lang); langRef.current = lang;

  function say(text) {
    setNote(text);
    clearTimeout(noteT.current);
    noteT.current = setTimeout(() => setNote(""), 6000);
  }

  function loadLib() {
    if (!libRef.current) libRef.current = import("mapbox-gl").then((m) => m.default).catch((e) => { libRef.current = null; throw e; });
    return libRef.current;
  }

  function load() {
    if (wantRef.current) return;
    wantRef.current = true;
    setState("loading");
    setWant(true);
    if (!mapRef.current) setGen((g) => g + 1); // повтор после ошибки: карту создаём заново
    loadLib().catch(() => { /* ошибку покажет создание карты */ });
    fetch("/api/map-points?lang=" + lang)
      .then((r) => r.json())
      .then((j) => {
        if (!j || !j.ok || !Array.isArray(j.pts)) throw new Error("bad");
        setPts(j.pts.map(toPoint)); setRate(Number(j.rate) || 2.7); setState("ready");
      })
      .catch(() => { wantRef.current = false; setState("err"); });
  }

  // Грузим, когда блок подходит к экрану (большая карта — сразу).
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (screen || typeof IntersectionObserver === "undefined") { load(); return; }
    // за полтора экрана до блока: к моменту доскролла библиотека, стиль и точки уже загружены
    const ahead = Math.round(Math.max(700, (window.innerHeight || 800) * 1.5));
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { load(); io.disconnect(); } }, { rootMargin: ahead + "px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Ссылка с областью и фильтрами (T-20261129-08): читаем один раз при открытии страницы.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const d = sp.get(QK.deal), poly = parseArea(sp.get("area"));
      if (DEALS.includes(d) && d !== "all") { setDeal(d); const m = Number(sp.get(QK.max)) || 0; if (m > 0) setMax(m); }
      if (sp.get(QK.vf) === "1") setVfOnly(true);
      if (poly) {
        setArea(poly); areaFit.current = true;
        load();
        if (!screen) setTimeout(() => { try { boxRef.current?.scrollIntoView({ block: "start" }); } catch { /* старый браузер */ } }, 300);
      }
    } catch { /* адрес не разобрался: карта без фильтров */ }
    setUrlReady(true);
  }, []);

  // Фильтры и область → в адрес страницы (без перезагрузки и без новой записи в истории).
  useEffect(() => {
    if (!urlReady) return;
    try {
      const u = new URL(window.location.href), sp = u.searchParams;
      const set = (k, v) => { if (v) sp.set(k, v); else sp.delete(k); };
      set(QK.deal, deal !== "all" ? deal : "");
      set(QK.max, deal !== "all" && max ? String(max) : "");
      set(QK.vf, vfOnly ? "1" : "");
      set("area", area ? areaToString(area) : "");
      const next = u.pathname + (sp.toString() ? "?" + sp.toString() : "") + u.hash;
      if (next !== window.location.pathname + window.location.search + window.location.hash) window.history.replaceState(window.history.state, "", next);
    } catch { /* адрес не меняем */ }
  }, [urlReady, deal, max, vfOnly, area]);

  // Подписка относится к конкретной области и фильтру: поменяли их → ссылку на бота прячем.
  useEffect(() => { setSub(null); }, [area, deal, max]);

  // Tati: «покажи на карте».
  useEffect(() => {
    const h = (e) => {
      const ids = Array.isArray(e.detail?.ids) ? e.detail.ids.map(String).slice(0, 50) : [];
      load();
      closeCard();
      if (ids.length) { setDeal("all"); setMax(0); setPick(ids); fitRef.current = true; }
      try { boxRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); } catch { /* старый браузер */ }
    };
    window.addEventListener("bx:tati-map", h);
    return () => window.removeEventListener("bx:tati-map", h);
  }, []);

  const shown = useMemo(() => {
    const set = pick ? new Set(pick) : null;
    return pts.filter((p) => {
      if (set) return set.has(p.id);
      if (deal !== "all" && p.deal !== deal) return false;
      if (max && deal !== "all") {
        const usd = usdOf(p, rate);
        if (!usd || usd > max) return false;
      }
      if (vfOnly && !p.vf) return false;
      if (area && !inArea(p.lat, p.lng, area)) return false;
      return true;
    });
  }, [pts, deal, max, pick, rate, vfOnly, area]);

  // Объявления → дома. Ключ дома: здание (b: — из базы или найденное на карте в этом сеансе), иначе сама точка (c:, ~10 м).
  const houses = useMemo(() => {
    const m = new Map();
    for (const p of shown) {
      const rt = p.bk ? null : rtRef.current.get(p.id);
      const key = p.bk ? "b:" + p.bk : rt ? rt.key : "c:" + p.lat.toFixed(4) + "," + p.lng.toFixed(4);
      let h = m.get(key);
      if (!h) { h = { key, lng: rt ? rt.lng : p.lng, lat: rt ? rt.lat : p.lat, items: [] }; m.set(key, h); }
      h.items.push(p);
    }
    const list = Array.from(m.values());
    for (const h of list) {
      // в списке дома: наши и собственники первыми, дальше по цене
      h.items.sort((a, b) => (b.tier - a.tier) || (usdOf(a, rate) - usdOf(b, rate)));
      const deals = new Set(h.items.map((x) => x.deal));
      const priced = h.items.filter((x) => x.priceNum);
      h.min = deals.size === 1 && priced.length ? priced.reduce((a, b) => (usdOf(b, rate) < usdOf(a, rate) ? b : a)) : null;
    }
    return list;
  }, [shown, snapV, rate]);

  function clearMarkers() {
    markers.current.forEach((m) => m.remove());
    markers.current = new Map();
  }

  function closeCard() {
    setCard(null);
    if (mapRef.current) highlightBuilding(mapRef.current, null);
  }

  // Название пустого дома: улица и номер по обратному геокодированию (тот же сервис, что в форме подачи).
  async function titleFor(at) {
    const key = process.env.NEXT_PUBLIC_MAPTILER_KEY;
    if (!key) return;
    try {
      const r = await fetch(`https://api.maptiler.com/geocoding/${at[0]},${at[1]}.json?key=${key}&language=${langRef.current}&limit=1`);
      const j = await r.json();
      const f = j?.features?.[0];
      if (!f) return;
      const street = f.text || (f.place_name || "").split(",")[0] || "";
      const house = f.address || f.properties?.address || "";
      const line = (street + (house ? ", " + house : "")).trim();
      if (line) setCard((c) => (c && c.at === at ? { ...c, title: line } : c));
    } catch { /* останется общий заголовок */ }
  }

  // ── Область на карте (T-20261129-08 п. 4) ──
  // Пока рисуют, поверх карты лежит прозрачный слой: он забирает палец и мышь, карта не двигается.
  const drawXY = (e) => { const r = e.currentTarget.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const drawShow = () => { if (drawLine.current) drawLine.current.setAttribute("points", drawPts.current.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ")); };
  function drawStart(e) {
    if (e.button != null && e.button > 0) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* захват не обязателен */ }
    drawPts.current = [drawXY(e)];
    drawShow();
  }
  function drawMove(e) {
    const pts = drawPts.current;
    if (!pts.length) return;
    const p = drawXY(e), l = pts[pts.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 3) return;
    pts.push(p);
    drawShow();
  }
  function drawEnd() {
    const raw = drawPts.current;
    drawPts.current = [];
    drawShow();
    if (!raw.length) return;
    const map = mapRef.current;
    const line = simplifyLine(raw, 3);
    if (!map || line.length < 3 || ringArea(line) < 900) { say(tRef.current("hm_draw_small")); return; } // меньше 30×30 пикселей = случайное касание
    let poly;
    try { poly = line.map(([x, y]) => { const ll = map.unproject([x, y]); return [Math.round(ll.lng * 1e5) / 1e5, Math.round(ll.lat * 1e5) / 1e5]; }); } catch { return; }
    setArea(poly);
    setDrawing(false);
    setPick(null);
    clearTimeout(noteT.current); setNote("");
  }
  function clearArea() { setArea(null); setDrawing(false); closeCard(); }
  async function subscribeArea() {
    if (!area || (sub && sub.st === "busy")) return;
    setSub({ st: "busy" });
    try {
      const r = await fetch("/api/map-subscribe", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area: areaToString(area), deal: deal === "all" ? "" : deal, max: deal === "all" ? 0 : max, lang }),
      });
      const j = await r.json();
      if (!j || !j.ok || !/^https:\/\/t\.me\//.test(String(j.url || ""))) throw new Error("bad");
      setSub({ st: "ok", url: j.url });
    } catch { setSub({ st: "err" }); }
  }

  // Клик по зданию: подсветить контур и показать объявления этого дома (или «нет объявлений»).
  function selectBuilding(b) {
    const map = mapRef.current;
    if (!map || !b) return;
    highlightBuilding(map, b);
    const items = housesRef.current.filter((h) => inBuilding(b, [h.lng, h.lat])).flatMap((h) => h.items);
    const at = b.center || [0, 0];
    setCard({ items, at, bld: true, title: "" });
    if (!items.length) titleFor(at);
  }

  // Клик по метке дома: список сразу, контур дома — как только здание видно на карте.
  function selectHouse(h) {
    const map = mapRef.current;
    if (!map) return;
    const at = [h.lng, h.lat];
    setCard({ items: h.items, at, bld: false, title: "" });
    const light = () => { const b = buildingNear(map, at, 20); highlightBuilding(map, b); };
    if (map.getZoom() >= BLD_ZOOM + 0.5) light();
    else { highlightBuilding(map, null); map.easeTo({ center: at, zoom: 16.5, duration: 600 }); map.once("idle", light); }
  }

  // Метки кластеров и домов: пересобираем по тому, что сейчас на экране. Вызывается не на каждом кадре,
  // а через syncSoon (раз в SYNC_MS): при вращении в 3D это была лишняя работа 60 раз в секунду.
  function syncMarkers() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC) || !map.isSourceLoaded(SRC)) return;
    const tt = tRef.current;
    let feats = [];
    try { feats = map.querySourceFeatures(SRC); } catch { return; }
    const cv = map.getCanvas();
    const W = cv.clientWidth, H = cv.clientHeight, pad = 90;
    const picked = new Map(); // ключ → { f, d }: только то, что попадает в экран
    for (const f of feats) {
      const pr = f.properties || {};
      const key = pr.cluster ? "c" + pr.cluster_id : "h" + pr.h;
      if (picked.has(key)) continue;
      let px;
      try { px = map.project(f.geometry.coordinates); } catch { continue; }
      if (px.x < -pad || px.x > W + pad || px.y < -pad || px.y > H + pad) continue;
      const dx = px.x - W / 2, dy = px.y - H / 2;
      picked.set(key, { f, d: pr.cluster ? -1 : dx * dx + dy * dy });
    }
    let list = Array.from(picked.entries());
    const pins = list.filter((x) => x[1].d >= 0);
    const cap = lightRef.current ? MAX_PINS_LIGHT : MAX_PINS;
    if (pins.length > cap) {
      pins.sort((x, y) => x[1].d - y[1].d);
      list = list.filter((x) => x[1].d < 0).concat(pins.slice(0, cap));
    }
    const seen = new Set();
    for (const [key, { f }] of list) {
      const pr = f.properties || {};
      seen.add(key);
      if (markers.current.has(key)) continue;
      const coords = f.geometry.coordinates;
      const el = document.createElement("div");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      let act;
      if (pr.cluster) {
        const n = pr.sum || pr.point_count;
        el.className = "hm-cl" + (n >= 100 ? " l" : n >= 20 ? " m" : "");
        el.textContent = n >= 1000 ? Math.round(n / 100) / 10 + "k" : String(n);
        el.setAttribute("aria-label", `${n} ${tt("map_objects")}`);
        const cid = pr.cluster_id;
        act = () => {
          const src = map.getSource(SRC);
          if (!src) return;
          src.getClusterExpansionZoom(cid, (err, z) => {
            if (err) return;
            map.easeTo({ center: coords, zoom: Math.min((z || CLUSTER_MAX) + 0.3, MAX_ZOOM) });
          });
        };
      } else {
        const h = housesRef.current[pr.h];
        if (!h) { seen.delete(key); continue; }
        const n = h.items.length;
        el.className = "price-pin hm-pin" + (n > 1 ? " many" : "");
        el.textContent = n > 1 ? (h.min ? `${n} · ${tt("hm_from").replace("{p}", shortPrice(h.min))}` : `${n} ${tt("hm_ads")}`) : shortPrice(h.items[0]);
        el.setAttribute("aria-label", `${h.items[0].name}: ${n > 1 ? n + " " + tt("map_objects") : h.items[0].price}`);
        act = () => selectHouse(h);
      }
      el.addEventListener("click", (ev) => { ev.stopPropagation(); act(); });
      el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); act(); } });
      markers.current.set(key, new gl.Marker({ element: el, anchor: "center" }).setLngLat(coords).addTo(map));
    }
    markers.current.forEach((m, key) => { if (!seen.has(key)) { m.remove(); markers.current.delete(key); } });
  }

  function syncSoon() {
    if (syncT.current) return;
    syncT.current = setTimeout(() => { syncT.current = 0; syncMarkers(); }, SYNC_MS);
  }

  // Дома на карту: один объект источника = один дом (n объявлений); кластер показывает сумму объявлений.
  function draw() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC)) return;
    clearMarkers();
    syncSoon();
    const list = housesRef.current;
    map.getSource(SRC).setData({
      type: "FeatureCollection",
      features: list.map((h, i) => ({ type: "Feature", properties: { h: i, n: h.items.length }, geometry: { type: "Point", coordinates: [h.lng, h.lat] } })),
    });
    if (fitRef.current && list.length) {
      fitRef.current = false;
      if (list.length === 1) map.easeTo({ center: [list[0].lng, list[0].lat], zoom: 16.5 });
      else {
        const bb = new gl.LngLatBounds();
        list.forEach((h) => bb.extend([h.lng, h.lat]));
        map.fitBounds(bb, { padding: 70, maxZoom: 16, duration: 600 });
      }
    }
  }

  // При приближении: для домов на экране без привязки ищем здание в тайлах карты (в контуре или до 40 м).
  // Нашли → метка переезжает в центр здания, объявления одного здания собираются в одну метку. В базу ничего не пишется.
  // Работает порциями по SNAP_SLICE_MS и только на плоской карте: в 3D это и было зависание (T-20261129-05).
  function snapPass() {
    const map = mapRef.current;
    clearTimeout(snapT.current); snapT.current = 0;
    if (!map || map.getZoom() < SNAP_ZOOM || map.isMoving() || map.getPitch() > 20) return;
    const flush = () => { if (snapDirty.current) { snapDirty.current = false; setSnapV((v) => v + 1); } };
    const bounds = map.getBounds();
    const vis = housesRef.current.filter((h) => h.key[0] === "c" && !triedRef.current.has(h.key) && bounds.contains([h.lng, h.lat]));
    if (!vis.length) { flush(); return; }
    const t0 = performance.now();
    const byKey = new Map(housesRef.current.map((h) => [h.key, h]));
    let left = 0;
    for (const h of vis) {
      if (performance.now() - t0 > SNAP_SLICE_MS) { left++; continue; }
      triedRef.current.add(h.key);
      const b = buildingNear(map, [h.lng, h.lat]);
      if (!b || !b.key || !b.center) continue;
      // ключ здания тот же, что у привязки из базы: объявления одного дома сходятся в одну метку
      const have = byKey.get("b:" + b.key);
      const rt = { key: "b:" + b.key, lng: have ? have.lng : b.center[0], lat: have ? have.lat : b.center[1] };
      for (const p of h.items) rtRef.current.set(p.id, rt);
      snapDirty.current = true;
    }
    if (left) snapT.current = setTimeout(snapPass, 80);
    else flush();
  }

  // Графический контекст потерян и сам не вернулся: пересоздаём карту на том же месте, страницу не перезагружаем.
  function recreate() {
    const map = mapRef.current;
    if (!map) return;
    const giveUp = lostN.current >= 3; // три пересоздания не помогли: показываем «не загрузилась» с кнопкой «Повторить»
    lostN.current++;
    try { const c = map.getCenter(); camRef.current = { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing() }; } catch { camRef.current = null; }
    clearMarkers();
    clearTimeout(syncT.current); syncT.current = 0;
    clearTimeout(snapT.current); snapT.current = 0;
    try { map.remove(); } catch { /* карта уже снята */ }
    mapRef.current = null;
    setCard(null);
    setMapOk(false);
    if (giveUp) { wantRef.current = false; setState("err"); return; }
    setGen((g) => g + 1);
  }

  // Карта создаётся, как только блок подошёл к экрану: точек не ждёт (они добавятся, когда придут).
  // gen растёт при пересоздании после потери графического контекста.
  useEffect(() => {
    if (!want || mapRef.current || !elRef.current) return;
    let cancelled = false;
    (async () => {
      let mapboxgl;
      try { mapboxgl = await loadLib(); } catch { wantRef.current = false; setState("err"); return; }
      if (cancelled || !elRef.current || mapRef.current) return;
      mapboxgl.accessToken = MAPBOX_TOKEN;
      glRef.current = mapboxgl;
      const cam = camRef.current;
      let map;
      try {
        map = new mapboxgl.Map({
          container: elRef.current, style: "mapbox://styles/mapbox/streets-v12", center: cam ? cam.center : CENTER, zoom: cam ? cam.zoom : 12.4,
          bearing: cam ? cam.bearing : 0, maxZoom: MAX_ZOOM, maxPitch: MAX_PITCH, fadeDuration: 0,
          attributionControl: { compact: true }, cooperativeGestures: !screen,
        });
      } catch { wantRef.current = false; setState("err"); return; }
      mapRef.current = map;
      const cv = map.getCanvas();
      cv.addEventListener("webglcontextlost", () => { clearTimeout(lostT.current); lostT.current = setTimeout(() => { if (mapRef.current === map) recreate(); }, 2500); });
      cv.addEventListener("webglcontextrestored", () => { clearTimeout(lostT.current); lostT.current = 0; });
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
      // Лёгкий режим: объём включается только кнопкой «3D» (наклон жестом оставляет дома плоскими).
      lightRef.current = isWeakDevice();
      const allow = { v: !lightRef.current };
      const fps = { last: 0, sum: 0, n: 0, done: false, autoOff: false };
      const tilt = new Tilt3D(tRef.current(lightRef.current ? "hm_3d_slow" : "hm_3d"), {
        onToggle: (on) => {
          if (!on) return;
          allow.v = true;
          if (map.__bxSync3d) map.__bxSync3d();
          if (lightRef.current) say(tRef.current("hm_3d_slow"));
        },
      });
      map.addControl(tilt, "top-left");
      // Первые 3 секунды движения в 3D считаем кадры. Медленнее FPS_MIN → один раз выключаем объём сами и включаем лёгкий режим.
      map.on("render", () => {
        if (fps.done || fps.autoOff) return;
        if (map.getPitch() <= 20 || !map.isMoving() || document.hidden) { fps.last = 0; return; }
        const now = performance.now();
        if (fps.last) { const d = now - fps.last; if (d < 10000) { fps.sum += d; fps.n++; } }
        fps.last = now;
        if (fps.sum < 3000) return;
        fps.done = true;
        if (fps.n / (fps.sum / 1000) >= FPS_MIN) return;
        fps.autoOff = true;
        lightRef.current = true;
        try { sessionStorage.setItem("bx_map_light", "1"); } catch { /* хранилище закрыто */ }
        allow.v = false;
        simplifyStyle(map);
        tilt.set(false);
        tilt.setLabel(tRef.current("hm_3d_slow"));
        map.easeTo({ pitch: 0, duration: 400 });
        say(tRef.current("hm_3d_off"));
        syncSoon();
      });
      map.on("pitch", () => { if (map.getPitch() <= 5 && !fps.autoOff) { fps.last = 0; fps.sum = 0; fps.n = 0; fps.done = false; } });
      // Полный экран раскрывает весь блок карты (панель с кнопками + карта), а не только холст: иначе слой рисования
      // области, кнопка «Нарисовать область» и карточка дома в полном экране не видны (T-20261129-13 п. 2).
      map.addControl(new mapboxgl.FullscreenControl(boxRef.current ? { container: boxRef.current } : undefined), "top-right");
      const ready = () => {
        if (map.getSource(SRC)) return;
        try {
          map.addSource(SRC, {
            type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 46, clusterMaxZoom: CLUSTER_MAX,
            clusterProperties: { sum: ["+", ["get", "n"]] },
          });
          // Невидимый слой: без слоя Mapbox не считает источник нужным и не строит кластеры.
          map.addLayer({ id: "hm-l", type: "circle", source: SRC, paint: { "circle-radius": 1, "circle-opacity": 0 } });
        } catch { return; }
        try { // нарисованная область: заливка и пунктирный контур
          map.addSource(AREA_SRC, { type: "geojson", data: EMPTY_FC });
          map.addLayer({ id: "hm-area-f", type: "fill", source: AREA_SRC, paint: { "fill-color": "#C9A961", "fill-opacity": 0.14 } });
          map.addLayer({ id: "hm-area-l", type: "line", source: AREA_SRC, paint: { "line-color": "#01274B", "line-width": 2.5, "line-dasharray": [2, 1.5] } });
        } catch { /* без контура: фильтр по области всё равно работает */ }
        addBuildingLayers(map, { allow3d: () => allow.v });
        if (lightRef.current) simplifyStyle(map);
        try { map.setLanguage(langRef.current); } catch { /* подписи по умолчанию */ }
        setMapOk(true);
      };
      map.on("load", ready);
      map.on("styledata", () => { if (map.isStyleLoaded()) ready(); });
      map.on("move", syncSoon);
      map.on("moveend", syncSoon);
      map.on("sourcedata", (e) => { if (e && e.sourceId === SRC) syncSoon(); });
      map.on("idle", () => { syncSoon(); snapPass(); });
      map.on("click", (e) => {
        const b = buildingAtPixel(map, e.point);
        if (b) selectBuilding(b); else closeCard();
      });
      let hoverAt = 0, hoverOn = false;
      const setHover = (on) => { if (on !== hoverOn) { hoverOn = on; cv.style.cursor = on ? "pointer" : ""; } };
      map.on("mousemove", (e) => {
        if (map.isMoving()) return; // во время вращения и сдвига курсор не пересчитываем
        if (map.getZoom() < BLD_ZOOM) { setHover(false); return; }
        const now = performance.now();
        if (now - hoverAt < 120) return;
        hoverAt = now;
        setHover(hasBuildingAt(map, e.point));
      });
    })();
    return () => { cancelled = true; };
  }, [want, gen]);

  useEffect(() => () => {
    clearTimeout(syncT.current); clearTimeout(snapT.current); clearTimeout(lostT.current); clearTimeout(noteT.current);
    clearMarkers();
    if (mapRef.current) { try { mapRef.current.remove(); } catch { /* карта уже снята */ } mapRef.current = null; }
  }, []);

  useEffect(() => {
    housesRef.current = houses;
    if (mapOk) draw();
  }, [houses, mapOk]);

  // Контур области на карте; область из ссылки показываем целиком.
  useEffect(() => {
    const map = mapRef.current, gl = glRef.current;
    if (!mapOk || !map) return;
    const src = map.getSource(AREA_SRC);
    if (!src) return;
    try { src.setData(area ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...area, area[0]]] } } : EMPTY_FC); } catch { return; }
    if (area && areaFit.current && gl) {
      areaFit.current = false;
      try { const bb = new gl.LngLatBounds(); area.forEach((p) => bb.extend(p)); map.fitBounds(bb, { padding: 60, maxZoom: 17, duration: 0 }); } catch { /* вид по умолчанию */ }
    }
  }, [area, mapOk]);

  const prices = deal === "all" ? [] : PRICES[deal];
  const pickMissing = pick ? pick.length - shown.length : 0;
  const first = card && card.items[0];
  const cardTitle = card ? (first ? translitAddress(first.name, lang, first.kind) : (card.title || t("hm_house"))) : "";
  const subscribe = () => {
    if (!card) return;
    const where = `${card.title || t("hm_house")} (${card.at[1].toFixed(5)}, ${card.at[0].toFixed(5)})`;
    window.dispatchEvent(new CustomEvent("baylux:lead", { detail: { type: t("hm_sub_type"), typeKey: "other", object: where, title: t("hm_sub_btn"), source: "map_house" } }));
  };

  return (
    <section className={"hm" + (screen ? " hm-screen" : " wrap")} id="home-map" ref={boxRef}>
      {!screen && (
        <div className="th-sec-head">
          <h2>{t("hm_h")}</h2>
          <Link href={withLang(lang, "/map")}>{t("hm_big")} →</Link>
        </div>
      )}
      <div className="hm-bar">
        {pick ? (
          <div className="hm-pick" role="status">
            <b>{t("hm_pick").replace("{n}", shown.length)}</b>
            {pickMissing > 0 && <span>{t("hm_pick_miss").replace("{n}", pickMissing)}</span>}
            <button type="button" className="hm-chip" onClick={() => { setPick(null); closeCard(); }}>{t("hm_reset")}</button>
          </div>
        ) : (
          <>
            <div className="hm-chips" role="group" aria-label={t("hm_h")}>
              {DEALS.map((d) => (
                <button type="button" key={d} className={"hm-chip" + (deal === d ? " on" : "")} aria-pressed={deal === d}
                  onClick={() => { setDeal(d); setMax(0); closeCard(); }}>{d === "all" ? t("hm_all") : t("deal_" + d)}</button>
              ))}
            </div>
            {prices.length > 0 && (
              <label className="hm-price">
                <span className="th-sr">{t("hm_price")}</span>
                <select value={max} onChange={(e) => { setMax(Number(e.target.value) || 0); closeCard(); }}>
                  <option value={0}>{t("hm_price_any")}</option>
                  {prices.map((p) => <option key={p} value={p}>{t("hm_price_to").replace("{p}", money(p))}</option>)}
                </select>
              </label>
            )}
            <div className="hm-chips hm-tools">
            <button type="button" className={"hm-chip hm-vf" + (vfOnly ? " on" : "")} aria-pressed={vfOnly} onClick={() => { setVfOnly((v) => !v); closeCard(); }}>✓ {t("f_verified")}</button>
            {area
              ? <button type="button" className="hm-chip on" onClick={clearArea}>✕ {t("hm_draw_clear")}</button>
              : <button type="button" className={"hm-chip" + (drawing ? " on" : "")} aria-pressed={drawing} disabled={!mapOk} onClick={() => { closeCard(); setDrawing((d) => !d); }}>{drawing ? t("hm_draw_cancel") : "✎ " + t("hm_draw")}</button>}
            {area && (
              <span className="hm-area">
                {sub && sub.st === "ok"
                  ? <><a className="hm-chip hm-gold" href={sub.url} target="_blank" rel="noopener noreferrer">{t("hm_area_sub_open")}</a><span className="hm-area-note">{t("hm_area_sub_note")}</span></>
                  : <button type="button" className="hm-chip hm-gold" disabled={!!sub && sub.st === "busy"} onClick={subscribeArea}>🔔 {t("hm_area_sub")}</button>}
                {sub && sub.st === "err" && <span className="hm-area-note" role="alert">{t("hm_area_sub_err")}</span>}
              </span>
            )}
            </div>
          </>
        )}
        {state === "ready" && <span className="hm-n">{t("hm_n").replace("{n}", shown.length)}</span>}
      </div>
      <div className="hm-box">
        <div className="hm-map" ref={elRef} />
        {(state === "err" || !mapOk) && (
          <div className="hm-wait">
            {state === "err"
              ? <><span>{t("hm_err")}</span><button type="button" className="hm-chip on" onClick={load}>{t("hm_retry")}</button></>
              : <span>{t("hm_loading")}</span>}
          </div>
        )}
        {note && <div className="hm-note" role="status">{note}</div>}
        {drawing && mapOk && (
          <>
            <div className="hm-draw" onPointerDown={drawStart} onPointerMove={drawMove} onPointerUp={drawEnd} onPointerCancel={drawEnd}>
              <svg aria-hidden="true"><polyline ref={drawLine} points="" /></svg>
            </div>
            {!note && <div className="hm-draw-hint" role="status">{t("hm_draw_hint")}</div>}
          </>
        )}
        {card && (
          <div className="map-card hm-card" role="dialog" aria-label={cardTitle}>
            <div className="mc-head">
              <div>
                <div className="mc-title">{cardTitle}</div>
                <div className="mc-sub">
                  {first
                    ? <>📍 {cityLabel(lang, first.city)} · {t("hm_house_n").replace("{n}", card.items.length)}</>
                    : t("hm_house_empty")}
                </div>
              </div>
              <button type="button" className="mc-close" aria-label={t("map_close")} onClick={closeCard}>✕</button>
            </div>
            {first ? (
              <>
                <div className="mc-list">
                  {card.items.map((u) => (
                    <Link key={u.id} className="mc-unit" href={withLang(lang, "/property/" + u.slug)}>
                      {safeImg(u.img) ? <img className="mc-u-img" src={safeImg(u.img)} alt="" loading="lazy" /> : <span className="mc-u-img" />}
                      <span className="mc-u-main"><span className={"mc-badge " + (DEALCLASS[u.deal] || "")}>{t("deal_" + u.deal)}</span> {typeLabel(lang, u.type)}{u.rooms ? `, ${u.rooms} ${t("rooms_short")}` : ""}{u.area ? ` · ${u.area} ${t("sqm")}` : ""}</span>
                      <span className="mc-u-price">{u.price}{u.deal === "rent" ? t("ps_rent") : u.deal === "daily" ? t("ps_daily") : ""}</span>
                    </Link>
                  ))}
                </div>
                {card.items.length === 1 && <Link className="mc-all" href={withLang(lang, "/property/" + first.slug)}>{t("hm_open")}</Link>}
              </>
            ) : (
              <button type="button" className="mc-all hm-sub" onClick={subscribe}>{t("hm_sub_btn")}</button>
            )}
          </div>
        )}
      </div>
      <div className="hm-legend">
        <span>{t("hm_hint")}</span>
        {!screen && <Link className="th-navy hm-bigbtn" href={withLang(lang, "/map")}>{t("hm_big")}</Link>}
      </div>
    </section>
  );
}
