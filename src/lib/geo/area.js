// Область, нарисованная на карте (T-20261129-08 п. 4). Модуль без импортов: карта в браузере, поиск и подписка на сервере.
// В ссылке и в подписке область хранится строкой «широта,долгота;широта,долгота;…» (5 знаков после запятой, от 3 до 80 точек).
export const AREA_MAX_POINTS = 60;
export const AREA_RE = /^-?\d{1,2}\.\d{1,6},-?\d{1,3}\.\d{1,6}(;-?\d{1,2}\.\d{1,6},-?\d{1,3}\.\d{1,6}){2,79}$/;

/** Строка области → контур [[lng, lat], …] (как у районов в data/districts.js) или null. */
export function parseArea(s) {
  const str = String(s || "").trim();
  if (str.length > 2000 || !AREA_RE.test(str)) return null;
  const p = str.split(";").map((x) => { const [la, ln] = x.split(",").map(Number); return [ln, la]; });
  return p.every(([ln, la]) => Math.abs(la) <= 90 && Math.abs(ln) <= 180) ? p : null;
}
export const areaToString = (poly) => poly.map(([ln, la]) => `${la.toFixed(5)},${ln.toFixed(5)}`).join(";");

// Точка внутри контура (луч вправо). p: [[lng, lat], …].
export function inArea(lat, lng, p) {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Упрощение нарисованной линии (Дуглас-Пекер, точки на экране [x, y], допуск в пикселях).
function dp(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1], dx = pts[b][0] - ax, dy = pts[b][1] - ay, len2 = dx * dx + dy * dy;
    let best = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > best) { best = d; at = i; }
    }
    if (at > 0 && best > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Линия, нарисованная пальцем или мышью → не больше AREA_MAX_POINTS точек. Меньше 3 точек → []. */
export function simplifyLine(pts, tol = 3) {
  let out = dp(pts, tol);
  for (let k = 0; out.length > AREA_MAX_POINTS && k < 12; k++) { tol *= 1.5; out = dp(pts, tol); }
  return out.length >= 3 ? out : [];
}
/** Площадь контура на экране (px²): защита от случайного тычка вместо области. */
export function ringArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return Math.abs(s) / 2;
}
