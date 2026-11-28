"use client";
import { useEffect, useRef } from "react";
import "mapbox-gl/dist/mapbox-gl.css";
import { MAPBOX_TOKEN } from "@/config";
import { useLang } from "@/components/LangContext";
import { addBuildingLayers, buildingAtPixel, buildingNear, highlightBuilding } from "@/lib/geo/mapBuildings";
import "./map-geo.css";

// T-20261129-02: выбор дома кликом по зданию. Клик по зданию ставит точку в центр этого здания и подсвечивает контур,
// поэтому объявление сразу привязано к дому, а не к месту между домами. Клик мимо зданий ставит точку как раньше.
// Точка из адреса (геокодинг) тоже притягивается к зданию, если оно ближе 40 м: onPick получает уже поправленную точку.
// onPick(lat, lng, info): info = { building: true|false, snapped: true|false }.

export default function MapPicker({ onPick, point }) {
  const { t } = useLang() || {};
  const tt = t || ((k) => k);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const ownRef = useRef(null); // точка, которую поставила сама карта (чтобы не притягивать её повторно)
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const glRef = useRef(null);
  const markerRef = useRef(null);

  function place(lng, lat) {
    const gl = glRef.current, map = mapRef.current;
    if (!gl || !map) return;
    if (!markerRef.current) markerRef.current = new gl.Marker({ color: "#01274B" }).setLngLat([lng, lat]).addTo(map);
    else markerRef.current.setLngLat([lng, lat]);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mapboxgl = (await import("mapbox-gl")).default;
      if (cancelled || !elRef.current || mapRef.current) return;
      mapboxgl.accessToken = MAPBOX_TOKEN;
      glRef.current = mapboxgl;
      const hasPoint = point && point.lat != null;
      const map = new mapboxgl.Map({
        container: elRef.current,
        style: "mapbox://styles/mapbox/streets-v12",
        center: hasPoint ? [point.lng, point.lat] : [41.636, 41.641],
        zoom: hasPoint ? 17 : 13, // 17 — на этом уровне видны номера домов
      });
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-left");
      map.on("load", () => { try { map.setLanguage("ru"); } catch (e) { /* подписи останутся по умолчанию */ } addBuildingLayers(map); });
      map.on("click", (e) => {
        const b = buildingAtPixel(map, e.point);
        const lng = b && b.center ? b.center[0] : e.lngLat.lng, lat = b && b.center ? b.center[1] : e.lngLat.lat;
        highlightBuilding(map, b);
        place(lng, lat);
        ownRef.current = { lat, lng };
        if (onPickRef.current) onPickRef.current(lat, lng, { building: !!b, snapped: false });
      });
      if (hasPoint) place(point.lng, point.lat);
    })();
    return () => { cancelled = true; if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; } };
  }, []);

  // Внешняя точка (из геокодинга адреса) — ставим маркер и приближаем до номеров домов.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !point || point.lat == null) return;
    const cur = markerRef.current && markerRef.current.getLngLat();
    if (cur && Math.abs(cur.lat - point.lat) < 1e-6 && Math.abs(cur.lng - point.lng) < 1e-6) return;
    place(point.lng, point.lat);
    map.flyTo({ center: [point.lng, point.lat], zoom: Math.max(map.getZoom(), 17), duration: 600 });
    // Точка пришла из адреса: когда карта доехала, притягиваем её к зданию (в контуре или ближе 40 м).
    const own = ownRef.current;
    if (own && Math.abs(own.lat - point.lat) < 1e-6 && Math.abs(own.lng - point.lng) < 1e-6) return;
    const want = { lat: point.lat, lng: point.lng };
    map.once("idle", () => {
      const cur = markerRef.current && markerRef.current.getLngLat();
      if (!cur || Math.abs(cur.lat - want.lat) > 1e-6 || Math.abs(cur.lng - want.lng) > 1e-6) return; // точку уже передвинули
      const b = buildingNear(map, [want.lng, want.lat]);
      highlightBuilding(map, b);
      if (!b || !b.center) return;
      if (b.inside) return; // точка уже в доме: адрес не трогаем, дом просто подсвечен
      place(b.center[0], b.center[1]);
      ownRef.current = { lat: b.center[1], lng: b.center[0] };
      if (onPickRef.current) onPickRef.current(b.center[1], b.center[0], { building: true, snapped: true });
    });
  }, [point && point.lat, point && point.lng]);

  return (<><div ref={elRef} className="map-pick" /><p className="map-pick-note">{tt("mp_hint")}</p></>);
}
