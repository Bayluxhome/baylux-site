// Здания из векторных тайлов Mapbox на сервере (T-20261129-02): те же контуры, что видит посетитель на карте.
// Нужны для пакетной привязки объявлений к домам (/api/admin/geo-snap). Тайлы запрашиваются с публичным ключом карты
// (тот же, что в браузере), отдельного платного сервиса нет. Номера домов: слой housenum_label того же тайла.
// Ключ здания = "m" + id объекта в тайле: совпадает с ключом, который карта в браузере даёт дому при клике.
import { decodeTile } from "@/lib/geo/mvt";
import { centerOf, pointInPolys, distToPolysM, areaM2 } from "@/lib/geo/buildings";

const Z = 16; // самый подробный уровень набора mapbox-streets-v8
const TILESET = "mapbox.mapbox-streets-v8";

const lng2x = (lng) => ((lng + 180) / 360) * Math.pow(2, Z);
const lat2y = (lat) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, Z); };

// Тайлы, которые задевает круг radiusM вокруг точки (обычно 1, у края тайла 2–4).
export function tilesFor(lng, lat, radiusM = 70) {
  const tileM = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, Z);
  const d = radiusM / tileM, fx = lng2x(lng), fy = lat2y(lat);
  const out = [];
  for (let x = Math.floor(fx - d); x <= Math.floor(fx + d); x++) for (let y = Math.floor(fy - d); y <= Math.floor(fy + d); y++) out.push(x + "/" + y);
  return out;
}

async function loadTile(key, token, fetchImpl) {
  const [x, y] = key.split("/").map(Number);
  const url = `https://api.mapbox.com/v4/${TILESET}/${Z}/${x}/${y}.vector.pbf?access_token=${token}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetchImpl(url, { headers: { Referer: "https://bayluxhome.com/", Origin: "https://bayluxhome.com" }, signal: ctl.signal });
    if (r.status === 404) return { ok: true, buildings: [], nums: [] }; // пустой тайл (море)
    if (!r.ok) return { ok: false, error: "http_" + r.status };
    const tile = decodeTile(new Uint8Array(await r.arrayBuffer()), x, y, Z, ["building", "housenum_label"]);
    const buildings = [], nums = [];
    for (const f of tile.building || []) {
      if (f.type !== 3 || !f.geometry || !f.geometry.length) continue;
      const p = f.props || {};
      if (p.underground === "true") continue;
      buildings.push({ id: f.id != null ? String(f.id) : "", polys: f.geometry, height: Number(p.height) || 0, kind: p.type || "" });
    }
    for (const f of tile.housenum_label || []) {
      if (f.type === 1 && f.geometry && f.props && f.props.house_num != null) nums.push({ pt: f.geometry, num: String(f.props.house_num) });
    }
    return { ok: true, buildings, nums };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 80) }; }
  finally { clearTimeout(timer); }
}

// points: [[lng, lat], …] → { ok, buildings: [{ key, polys, center, housenumber, height, area, street: "", name: "" }], tiles, error? }
export async function buildingsForPoints(points, { token, fetchImpl, radiusM = 70 } = {}) {
  const f = fetchImpl || fetch;
  if (!token) return { ok: false, buildings: [], tiles: 0, error: "no_token" };
  const keys = new Set();
  for (const [lng, lat] of points) for (const k of tilesFor(lng, lat, radiusM)) keys.add(k);
  const list = Array.from(keys);
  const loaded = [];
  for (let i = 0; i < list.length; i += 8) loaded.push(...await Promise.all(list.slice(i, i + 8).map((k) => loadTile(k, token, f))));
  const bad = loaded.find((t) => !t.ok);
  if (bad) return { ok: false, buildings: [], tiles: list.length, error: bad.error };
  // дом на стыке тайлов приходит кусками с одним id: собираем
  const by = new Map();
  let anon = 0;
  const nums = [];
  for (const t of loaded) {
    nums.push(...t.nums);
    for (const b of t.buildings) {
      const k = b.id || "a" + anon++;
      if (!by.has(k)) by.set(k, { key: "m" + k, polys: [], height: b.height, kind: b.kind, housenumber: "", street: "", name: "" });
      by.get(k).polys.push(...b.polys);
    }
  }
  const buildings = Array.from(by.values());
  for (const b of buildings) { b.center = centerOf(b.polys); b.area = Math.round(areaM2(b.polys)); }
  // номер дома: подпись номера стоит внутри контура (или вплотную, до 4 м)
  for (const n of nums) {
    let hit = buildings.find((b) => !b.housenumber && pointInPolys(n.pt, b.polys));
    if (!hit) hit = buildings.find((b) => !b.housenumber && distToPolysM(n.pt, b.polys) <= 4);
    if (hit) hit.housenumber = n.num;
  }
  return { ok: true, buildings: buildings.filter((b) => b.center), tiles: list.length };
}
