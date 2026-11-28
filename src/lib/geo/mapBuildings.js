// Здания на карте Mapbox (T-20261129-02): клик по дому, подсветка контура, 3D, привязка точки к дому в браузере.
// Контуры берутся из векторных тайлов самой карты (слой building, данные OpenStreetMap): отдельных запросов и платных сервисов нет.
// Здания есть в тайлах с масштаба 15, поэтому всё здесь работает при приближении (BLD_ZOOM и ближе).
import { polysOf, centerOf, pointInPolys, distToPolysM, areaM2, SNAP_RADIUS_M } from "@/lib/geo/buildings";

export const BLD_ZOOM = 15;
const SEL = "bx-bsel";
const NAVY = "#01274B";
const GOLD = "#C9A24B";

const isBld = (f) => f && f.sourceLayer === "building" && f.geometry && (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon");
const fid = (f) => (f.id != null ? "i" + f.id : "");

// Слои: 3D-дома и подсветка выбранного дома. Пока карта без наклона, объёмные слои выключены
// (иначе высокие дома «заваливаются» от центра экрана), подсветка плоская; при наклоне включается объём. Ставим под подписи, чтобы номера домов читались.
export function addBuildingLayers(map) {
  if (!map || map.getSource(SEL)) return;
  let before;
  try { before = (map.getStyle().layers || []).find((l) => l.type === "symbol" && l.layout && l.layout["text-field"])?.id; } catch { before = undefined; }
  const h = ["coalesce", ["get", "height"], 6];
  const base = ["coalesce", ["get", "min_height"], 0];
  try {
    if (map.getSource("composite") && !map.getLayer("bx-3d")) {
      map.addLayer({
        id: "bx-3d", type: "fill-extrusion", source: "composite", "source-layer": "building", minzoom: BLD_ZOOM,
        filter: ["==", ["get", "extrude"], "true"], layout: { visibility: "none" },
        paint: { "fill-extrusion-color": "#E4DED2", "fill-extrusion-height": h, "fill-extrusion-base": base, "fill-extrusion-opacity": 0.85 },
      }, before);
    }
  } catch { /* стиль без слоя зданий: карта остаётся плоской */ }
  try {
    map.addSource(SEL, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: SEL + "-fill", type: "fill", source: SEL, paint: { "fill-color": GOLD, "fill-opacity": 0.6 } }, before);
    map.addLayer({ id: SEL + "-3d", type: "fill-extrusion", source: SEL, layout: { visibility: "none" }, paint: { "fill-extrusion-color": GOLD, "fill-extrusion-height": ["coalesce", ["get", "h"], 6], "fill-extrusion-base": ["coalesce", ["get", "b"], 0], "fill-extrusion-opacity": 0.9 } }, before);
    map.addLayer({ id: SEL + "-line", type: "line", source: SEL, paint: { "line-color": NAVY, "line-width": 3 } }, before);
  } catch { /* подсветка не критична */ }
  let tilted = false;
  const sync = () => {
    const on = map.getPitch() > 5;
    if (on === tilted) return;
    tilted = on;
    const vis = (id, v) => { try { if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v ? "visible" : "none"); } catch { /* слой снят */ } };
    vis("bx-3d", on); vis(SEL + "-3d", on); vis(SEL + "-fill", !on);
  };
  map.on("pitch", sync);
  sync();
}

// Собрать здание из кусков: один дом на стыке тайлов приходит несколькими кусками с одним id.
function assemble(map, hit) {
  let parts = [hit];
  const id = fid(hit);
  if (id) {
    try { parts = map.queryRenderedFeatures({ layers: hit.layer && hit.layer.id ? [hit.layer.id] : undefined, filter: ["==", ["id"], hit.id] }).filter((f) => isBld(f)); } catch { parts = [hit]; }
    if (!parts.length) parts = [hit];
  }
  const polys = [];
  for (const f of parts) for (const p of polysOf(f.geometry)) polys.push(p);
  const center = centerOf(polys);
  const pr = hit.properties || {};
  return {
    // "m" + id объекта тайла: тот же ключ даёт серверная привязка (lib/geo/tileBuildings.js)
    key: hit.id != null ? "m" + hit.id : (center ? "c" + center[0].toFixed(5) + "," + center[1].toFixed(5) : ""),
    polys, center, height: Number(pr.height) || 0, minHeight: Number(pr.min_height) || 0,
  };
}

// Дом под точкой экрана (клик). null, если под точкой нет здания или масштаб мелкий.
export function buildingAtPixel(map, px) {
  if (!map || map.getZoom() < BLD_ZOOM) return null;
  let feats = [];
  try { feats = map.queryRenderedFeatures(px); } catch { return null; }
  const hit = feats.find(isBld);
  return hit ? assemble(map, hit) : null;
}

// Дом для координаты: в контур которого она попала, иначе ближайший в радиусе (по умолчанию 40 м).
// Работает только для зданий, которые сейчас видны на экране.
export function buildingNear(map, lngLat, radiusM = SNAP_RADIUS_M) {
  if (!map || map.getZoom() < BLD_ZOOM) return null;
  const p = map.project(lngLat);
  const mpp = (40075016.686 * Math.cos((lngLat[1] * Math.PI) / 180)) / (512 * Math.pow(2, map.getZoom())); // метров в пикселе
  const r = Math.max(4, radiusM / mpp);
  let feats = [];
  try { feats = map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]]); } catch { return null; }
  const seen = new Set();
  let best = null, bestD = Infinity, bestA = Infinity;
  for (const f of feats) {
    if (!isBld(f)) continue;
    const k = fid(f) || JSON.stringify(f.geometry.coordinates[0] && f.geometry.coordinates[0][0]);
    if (seen.has(k)) continue;
    seen.add(k);
    const b = assemble(map, f);
    if (!b.center) continue;
    const d = distToPolysM(lngLat, b.polys);
    const a = d === 0 ? areaM2(b.polys) : Infinity;
    if (d < bestD || (d === 0 && bestD === 0 && a < bestA)) { best = b; bestD = d; bestA = a; }
  }
  if (!best || bestD > radiusM) return null;
  return { ...best, dist: Math.round(bestD), inside: bestD === 0 };
}

export function highlightBuilding(map, b) {
  const src = map && map.getSource(SEL);
  if (!src) return;
  if (!b || !b.polys || !b.polys.length) { src.setData({ type: "FeatureCollection", features: [] }); return; }
  src.setData({ type: "Feature", properties: { h: (b.height || 6) + 0.3, b: b.minHeight || 0 }, geometry: { type: "MultiPolygon", coordinates: b.polys } });
}

// Точка лежит в здании (или вплотную к нему, до pad метров)?
export function inBuilding(b, lngLat, pad = 3) {
  if (!b || !b.polys) return false;
  return pointInPolys(lngLat, b.polys) || distToPolysM(lngLat, b.polys) <= pad;
}

// Кнопка «3D» на карте: наклон 55° и обратно.
export class Tilt3D {
  constructor(label) { this.label = label || "3D"; }
  onAdd(map) {
    this.map = map;
    const box = document.createElement("div");
    box.className = "mapboxgl-ctrl mapboxgl-ctrl-group";
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "bx-3d-btn"; btn.textContent = "3D";
    btn.setAttribute("aria-label", this.label); btn.setAttribute("aria-pressed", "false"); btn.title = this.label;
    btn.addEventListener("click", () => {
      const on = map.getPitch() < 20;
      map.easeTo({ pitch: on ? 55 : 0, zoom: on ? Math.max(map.getZoom(), 16) : map.getZoom(), duration: 600 });
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.classList.toggle("on", on);
    });
    box.appendChild(btn);
    this.box = box;
    return box;
  }
  onRemove() { if (this.box && this.box.parentNode) this.box.parentNode.removeChild(this.box); this.map = undefined; }
}
