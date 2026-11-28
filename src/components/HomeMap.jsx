"use client";
// Блок «Искать на карте» на новой главной (T-20261128-06, п. H, Дмитрий 28.11 23:56).
// Живая карта Батуми с точками объявлений:
//   - наши объекты и объявления собственников (tier 3–4) всегда видны золотыми метками и не прячутся в кластеры;
//   - остальные собираются в кластеры (круг с числом), при приближении распадаются на метки с ценой;
//   - фильтры: Все / Аренда / Продажа / Посуточно и «цена до»;
//   - клик по метке = карточка объекта (несколько объектов в одной точке = список);
//   - «Открыть большую карту» ведёт на /map;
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

const DEALS = ["all", "rent", "sale", "daily"];
const DEAL_OF = { 1: "rent", 2: "sale", 3: "daily" };
const DEALCLASS = { sale: "b-sale", rent: "b-rent", daily: "b-daily" };
const PRICES = { rent: [300, 500, 700, 1000, 1500, 2500], sale: [50000, 80000, 120000, 200000, 350000], daily: [30, 50, 80, 120, 200] };
const CENTER = [41.632, 41.642]; // [lng, lat] Батуми
const SRC = "hm-pts";
const MAX_ZOOM = 19;

const money = (n) => "$" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
function shortPrice(p) {
  const n = p.priceNum;
  if (!n) return "•";
  const sym = p.gel ? "₾" : "$";
  if (n >= 1000) { const k = n / 1000; return sym + (k >= 100 ? Math.round(k) : Math.round(k * 10) / 10) + "k"; }
  return sym + n;
}
const toPoint = (a) => ({
  id: a[0], slug: a[1], lat: a[2], lng: a[3], deal: DEAL_OF[a[4]], priceNum: a[5], gel: a[6] === 1, price: a[7],
  type: a[8], rooms: a[9], area: a[10], img: a[11], tier: a[12], name: a[13], city: a[14], kind: a[15] ? "complex" : "house",
});
const safeImg = (u) => (typeof u === "string" && (/^https:\/\//.test(u) || /^\/[^/]/.test(u)) ? u : "");

export default function HomeMap() {
  const ctx = useLang() || {};
  const lang = ["ru", "en", "ka"].includes(ctx.lang) ? ctx.lang : "ru";
  const t = ctx.t || ((k) => k);

  const [state, setState] = useState("idle"); // idle | loading | ready | err
  const [pts, setPts] = useState([]);
  const [rate, setRate] = useState(2.7);
  const [deal, setDeal] = useState("all");
  const [max, setMax] = useState(0);
  const [pick, setPick] = useState(null); // ids из подборки Tati или null
  const [card, setCard] = useState(null); // объекты выбранной метки
  const [mapOk, setMapOk] = useState(false);

  const boxRef = useRef(null);
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const glRef = useRef(null);
  const wantRef = useRef(false);
  const shownRef = useRef([]);      // текущий отфильтрованный список (индекс = свойство i точки)
  const clMarkers = useRef(new Map()); // метки кластеров и одиночных точек
  const topMarkers = useRef([]);
  const fitRef = useRef(false);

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

  // Грузим, когда блок подходит к экрану.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") { load(); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { load(); io.disconnect(); } }, { rootMargin: "500px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Tati: «покажи на карте».
  useEffect(() => {
    const h = (e) => {
      const ids = Array.isArray(e.detail?.ids) ? e.detail.ids.map(String).slice(0, 50) : [];
      load();
      setCard(null);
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
        const usd = p.gel ? p.priceNum / rate : p.priceNum;
        if (!usd || usd > max) return false;
      }
      return true;
    });
  }, [pts, deal, max, pick, rate]);

  function clearMarkers() {
    clMarkers.current.forEach((m) => m.remove());
    clMarkers.current = new Map();
    topMarkers.current.forEach((m) => m.remove());
    topMarkers.current = [];
  }

  // Метки кластеров и одиночных точек: пересобираем по тому, что сейчас на экране.
  function syncClusters() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC) || !map.isSourceLoaded(SRC)) return;
    const feats = map.querySourceFeatures(SRC);
    const seen = new Set();
    for (const f of feats) {
      const pr = f.properties || {};
      const key = pr.cluster ? "c" + pr.cluster_id : "p" + pr.i;
      if (seen.has(key)) continue;
      seen.add(key);
      if (clMarkers.current.has(key)) continue;
      const coords = f.geometry.coordinates;
      const el = document.createElement("div");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      let act;
      if (pr.cluster) {
        const n = pr.point_count;
        el.className = "hm-cl" + (n >= 100 ? " l" : n >= 20 ? " m" : "");
        el.textContent = String(pr.point_count_abbreviated ?? n);
        el.setAttribute("aria-label", `${n} ${t("map_objects")}`);
        const cid = pr.cluster_id;
        act = () => {
          const src = map.getSource(SRC);
          if (!src) return;
          const leaves = () => src.getClusterLeaves(cid, 40, 0, (err, ls) => {
            if (err || !ls) return;
            const list = ls.map((x) => shownRef.current[x.properties.i]).filter(Boolean);
            if (list.length) setCard(list);
          });
          src.getClusterExpansionZoom(cid, (err, z) => {
            if (err) return;
            if (z > MAX_ZOOM - 0.5 || map.getZoom() >= MAX_ZOOM - 1) leaves();
            else map.easeTo({ center: coords, zoom: Math.min(z + 0.3, MAX_ZOOM) });
          });
        };
      } else {
        const p = shownRef.current[pr.i];
        if (!p) continue;
        el.className = "price-pin";
        el.textContent = shortPrice(p);
        el.setAttribute("aria-label", `${p.name}: ${p.price}`);
        act = () => setCard([p]);
      }
      el.addEventListener("click", (ev) => { ev.stopPropagation(); act(); });
      el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); act(); } });
      clMarkers.current.set(key, new gl.Marker({ element: el, anchor: "center" }).setLngLat(coords).addTo(map));
    }
    clMarkers.current.forEach((m, key) => { if (!seen.has(key)) { m.remove(); clMarkers.current.delete(key); } });
  }

  // Данные на карту: приоритетные (tier 3–4) отдельными золотыми метками, остальные в кластерный источник.
  function draw() {
    const map = mapRef.current, gl = glRef.current;
    if (!map || !gl || !map.getSource(SRC)) return;
    clearMarkers();
    const list = shownRef.current;
    const feats = [];
    const groups = new Map();
    list.forEach((p, i) => {
      if (p.tier >= 3) {
        const k = p.lat.toFixed(4) + "," + p.lng.toFixed(4);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      } else feats.push({ type: "Feature", properties: { i }, geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
    });
    map.getSource(SRC).setData({ type: "FeatureCollection", features: feats });
    groups.forEach((g) => {
      const p = g[0];
      const el = document.createElement("div");
      el.className = "price-pin jk hm-top";
      el.textContent = g.length > 1 ? `★ ${g.length}` : `★ ${shortPrice(p)}`;
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", `${p.name}: ${g.length > 1 ? g.length + " " + t("map_objects") : p.price}`);
      const act = () => setCard(g);
      el.addEventListener("click", (ev) => { ev.stopPropagation(); act(); });
      el.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); act(); } });
      topMarkers.current.push(new gl.Marker({ element: el, anchor: "center" }).setLngLat([p.lng, p.lat]).addTo(map));
    });
    if (fitRef.current && list.length) {
      fitRef.current = false;
      if (list.length === 1) map.easeTo({ center: [list[0].lng, list[0].lat], zoom: 15.5 });
      else {
        const bb = new gl.LngLatBounds();
        list.forEach((p) => bb.extend([p.lng, p.lat]));
        map.fitBounds(bb, { padding: 70, maxZoom: 16, duration: 600 });
      }
    }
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
          attributionControl: { compact: true }, cooperativeGestures: true,
        });
      } catch { setState("err"); return; }
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
      map.addControl(new mapboxgl.FullscreenControl(), "top-right");
      const ready = () => {
        if (map.getSource(SRC)) return;
        try {
          map.addSource(SRC, { type: "geojson", data: { type: "FeatureCollection", features: [] }, cluster: true, clusterRadius: 48, clusterMaxZoom: MAX_ZOOM + 1, maxzoom: MAX_ZOOM + 2 });
          // Невидимый слой: без слоя Mapbox не считает источник нужным и не строит кластеры.
          map.addLayer({ id: "hm-l", type: "circle", source: SRC, paint: { "circle-radius": 1, "circle-opacity": 0 } });
        } catch { return; }
        try { map.setLanguage(lang); } catch { /* подписи по умолчанию */ }
        setMapOk(true);
      };
      map.on("load", ready);
      map.on("styledata", () => { if (map.isStyleLoaded()) ready(); });
      map.on("render", syncClusters);
      map.on("click", () => setCard(null));
    })();
    return () => { cancelled = true; };
  }, [state]);

  useEffect(() => () => {
    clearMarkers();
    if (mapRef.current) { try { mapRef.current.remove(); } catch { /* карта уже снята */ } mapRef.current = null; }
  }, []);

  useEffect(() => {
    shownRef.current = shown;
    if (mapOk) draw();
  }, [shown, mapOk]);

  const prices = deal === "all" ? [] : PRICES[deal];
  const pickMissing = pick ? pick.length - shown.length : 0;

  return (
    <section className="wrap hm" id="home-map" ref={boxRef}>
      <div className="th-sec-head">
        <h2>{t("hm_h")}</h2>
        <Link href={withLang(lang, "/map")}>{t("hm_big")} →</Link>
      </div>
      <div className="hm-bar">
        {pick ? (
          <div className="hm-pick" role="status">
            <b>{t("hm_pick").replace("{n}", shown.length)}</b>
            {pickMissing > 0 && <span>{t("hm_pick_miss").replace("{n}", pickMissing)}</span>}
            <button type="button" className="hm-chip" onClick={() => { setPick(null); setCard(null); }}>{t("hm_reset")}</button>
          </div>
        ) : (
          <>
            <div className="hm-chips" role="group" aria-label={t("hm_h")}>
              {DEALS.map((d) => (
                <button type="button" key={d} className={"hm-chip" + (deal === d ? " on" : "")} aria-pressed={deal === d}
                  onClick={() => { setDeal(d); setMax(0); setCard(null); }}>{d === "all" ? t("hm_all") : t("deal_" + d)}</button>
              ))}
            </div>
            {prices.length > 0 && (
              <label className="hm-price">
                <span className="th-sr">{t("hm_price")}</span>
                <select value={max} onChange={(e) => { setMax(Number(e.target.value) || 0); setCard(null); }}>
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
        {card && card.length > 0 && (
          <div className="map-card hm-card" role="dialog" aria-label={translitAddress(card[0].name, lang, card[0].kind)}>
            <div className="mc-head">
              <div>
                <div className="mc-title">{translitAddress(card[0].name, lang, card[0].kind)}</div>
                <div className="mc-sub">📍 {cityLabel(lang, card[0].city)}{card.length > 1 ? ` · ${card.length} ${t("map_objects")}` : ""}{card[0].tier >= 3 ? ` · ★ ${t("hm_top")}` : ""}</div>
              </div>
              <button type="button" className="mc-close" aria-label={t("map_close")} onClick={() => setCard(null)}>✕</button>
            </div>
            <div className="mc-list">
              {card.map((u) => (
                <Link key={u.id} className="mc-unit" href={withLang(lang, "/property/" + u.slug)}>
                  {safeImg(u.img) ? <img className="mc-u-img" src={safeImg(u.img)} alt="" loading="lazy" /> : <span className="mc-u-img" />}
                  <span className="mc-u-main"><span className={"mc-badge " + (DEALCLASS[u.deal] || "")}>{t("deal_" + u.deal)}</span> {typeLabel(lang, u.type)}{u.rooms ? `, ${u.rooms} ${t("rooms_short")}` : ""}{u.area ? ` · ${u.area} ${t("sqm")}` : ""}</span>
                  <span className="mc-u-price">{u.price}{u.deal === "rent" ? t("ps_rent") : u.deal === "daily" ? t("ps_daily") : ""}</span>
                </Link>
              ))}
            </div>
            <Link className="mc-all" href={withLang(lang, "/property/" + card[0].slug)}>{t("hm_open")}</Link>
          </div>
        )}
      </div>
      <div className="hm-legend">
        <span><i className="hm-dot hm-dot-top" />{t("hm_top")}</span>
        <span><i className="hm-dot" />{t("hm_other")}</span>
        <Link className="th-navy hm-bigbtn" href={withLang(lang, "/map")}>{t("hm_big")}</Link>
      </div>
    </section>
  );
}
