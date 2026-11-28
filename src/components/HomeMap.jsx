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
// Точки грузятся один раз из /api/map-points, когда блок подходит к экрану (главная от этого не тяжелеет).
// Метки и кластеры — HTML-оверлеи (как в MapView): им не нужны шрифты стиля Mapbox.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import "mapbox-gl/dist/mapbox-gl.css";
import { MAPBOX_TOKEN } from "@/config";
import { useLang } from "@/components/LangContext";
import { withLang } from "@/lib/i18nPath";
import { typeLabel, cityLabel, translitAddress } from "@/lib/dict";
import { addBuildingLayers, buildingAtPixel, buildingNear, highlightBuilding, inBuilding, Tilt3D, BLD_ZOOM } from "@/lib/geo/mapBuildings";
import "./map-geo.css";

const DEALS = ["all", "rent", "sale", "daily"];
const DEAL_OF = { 1: "rent", 2: "sale", 3: "daily" };
const DEALCLASS = { sale: "b-sale", rent: "b-rent", daily: "b-daily" };
const PRICES = { rent: [300, 500, 700, 1000, 1500, 2500], sale: [50000, 80000, 120000, 200000, 350000], daily: [30, 50, 80, 120, 200] };
const CENTER = [41.632, 41.642]; // [lng, lat] Батуми
const SRC = "hm-pts";
const MAX_ZOOM = 19;
const CLUSTER_MAX = 15;   // с масштаба 16 кластеров нет: только дома
const SNAP_ZOOM = 15.5;   // с этого масштаба ищем дом для точек без привязки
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
  bk: a[16] || "", rough: a[17] === 1,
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
  const aliasRef = useRef(new Map());   // здание карты → ключ дома из базы (чтобы на одном доме была одна метка)
  const tRef = useRef(t); tRef.current = t;
  const langRef = useRef(lang); langRef.current = lang;

  function load() {
    if (wantRef.current) return;
    wantRef.current = true;
    setState("loading");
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
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { load(); io.disconnect(); } }, { rootMargin: "500px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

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
      return true;
    });
  }, [pts, deal, max, pick, rate]);

  // Объявления → дома. Ключ дома: здание из базы (b:), здание, найденное на карте (m:), иначе сама точка (c:, ~10 м).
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

  // Метки кластеров и домов: пересобираем по тому, что сейчас на экране.
  function syncMarkers() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC) || !map.isSourceLoaded(SRC)) return;
    const tt = tRef.current;
    const feats = map.querySourceFeatures(SRC);
    const seen = new Set();
    for (const f of feats) {
      const pr = f.properties || {};
      const key = pr.cluster ? "c" + pr.cluster_id : "h" + pr.h;
      if (seen.has(key)) continue;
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
        if (!h) continue;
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

  // Дома на карту: один объект источника = один дом (n объявлений); кластер показывает сумму объявлений.
  function draw() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC)) return;
    clearMarkers();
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
  function snapPass() {
    const map = mapRef.current;
    if (!map || map.getZoom() < SNAP_ZOOM || map.isMoving()) return;
    const bounds = map.getBounds();
    const vis = housesRef.current.filter((h) => !triedRef.current.has(h.key) && h.key[0] !== "m" && bounds.contains([h.lng, h.lat]));
    if (!vis.length) return;
    let changed = false, budget = 80;
    // сначала дома из базы: запоминаем, какому зданию карты они соответствуют
    for (const h of vis) {
      if (h.key[0] !== "b") continue;
      triedRef.current.add(h.key);
      const b = buildingNear(map, [h.lng, h.lat], 15);
      if (b && b.key) aliasRef.current.set(b.key, { key: h.key, lng: h.lng, lat: h.lat });
    }
    for (const h of vis) {
      if (h.key[0] !== "c") continue;
      if (budget-- <= 0) break;
      triedRef.current.add(h.key);
      const b = buildingNear(map, [h.lng, h.lat]);
      if (!b || !b.key || !b.center) continue;
      const al = aliasRef.current.get(b.key);
      const rt = al || { key: "m:" + b.key, lng: b.center[0], lat: b.center[1] };
      for (const p of h.items) rtRef.current.set(p.id, rt);
      changed = true;
    }
    if (changed) setSnapV((v) => v + 1);
  }

  // Карта создаётся один раз, когда точки загружены.
  useEffect(() => {
    if (state !== "ready" || mapRef.current || !elRef.current) return;
    let cancelled = false;
    (async () => {
      let mapboxgl;
      try { mapboxgl = (await import("mapbox-gl")).default; } catch { setState("err"); return; }
      if (cancelled || !elRef.current || mapRef.current) return;
      mapboxgl.accessToken = MAPBOX_TOKEN;
      glRef.current = mapboxgl;
      let map;
      try {
        map = new mapboxgl.Map({
          container: elRef.current, style: "mapbox://styles/mapbox/streets-v12", center: CENTER, zoom: 12.4, maxZoom: MAX_ZOOM,
          attributionControl: { compact: true }, cooperativeGestures: !screen,
        });
      } catch { setState("err"); return; }
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
      map.addControl(new Tilt3D(tRef.current("hm_3d")), "top-left");
      map.addControl(new mapboxgl.FullscreenControl(), "top-right");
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
        addBuildingLayers(map);
        try { map.setLanguage(langRef.current); } catch { /* подписи по умолчанию */ }
        setMapOk(true);
      };
      map.on("load", ready);
      map.on("styledata", () => { if (map.isStyleLoaded()) ready(); });
      map.on("render", syncMarkers);
      map.on("idle", snapPass);
      map.on("click", (e) => {
        const b = buildingAtPixel(map, e.point);
        if (b) selectBuilding(b); else closeCard();
      });
      map.on("mousemove", (e) => {
        if (map.getZoom() < BLD_ZOOM) { map.getCanvas().style.cursor = ""; return; }
        let on = false;
        try { on = map.queryRenderedFeatures(e.point).some((f) => f.sourceLayer === "building"); } catch { on = false; }
        map.getCanvas().style.cursor = on ? "pointer" : "";
      });
    })();
    return () => { cancelled = true; };
  }, [state]);

  useEffect(() => () => {
    clearMarkers();
    if (mapRef.current) { try { mapRef.current.remove(); } catch { /* карта уже снята */ } mapRef.current = null; }
  }, []);

  useEffect(() => {
    housesRef.current = houses;
    if (mapOk) draw();
  }, [houses, mapOk]);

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
          </>
        )}
        {state === "ready" && <span className="hm-n">{t("hm_n").replace("{n}", shown.length)}</span>}
      </div>
      <div className="hm-box">
        <div className="hm-map" ref={elRef} />
        {state !== "ready" && (
          <div className="hm-wait">
            {state === "err"
              ? <><span>{t("hm_err")}</span><button type="button" className="hm-chip on" onClick={load}>{t("hm_retry")}</button></>
              : <span>{t("hm_loading")}</span>}
          </div>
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
