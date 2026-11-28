// Мини-разборщик векторного тайла (Mapbox Vector Tile, protobuf) без сторонних библиотек (T-20261129-02).
// Нужен серверу только для двух слоёв: building (контуры домов) и housenum_label (номера домов).
// Спецификация: https://github.com/mapbox/vector-tile-spec (версия 2.1).

function reader(buf) {
  let pos = 0;
  const varint = () => {
    let res = 0, shift = 0, b;
    do {
      b = buf[pos++];
      if (shift < 28) res |= (b & 0x7f) << shift; else res += (b & 0x7f) * Math.pow(2, shift);
      shift += 7;
    } while (b >= 0x80 && pos <= buf.length);
    return shift <= 28 ? res >>> 0 : res;
  };
  return {
    more: () => pos < buf.length,
    varint,
    bytes: () => { const n = varint(); const out = buf.subarray(pos, pos + n); pos += n; return out; },
    skip: (wire) => {
      if (wire === 0) varint();
      else if (wire === 1) pos += 8;
      else if (wire === 2) { const n = varint(); pos += n; }
      else if (wire === 5) pos += 4;
      else throw new Error("mvt: wire " + wire);
    },
    f32: () => { const v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getFloat32(0, true); pos += 4; return v; },
    f64: () => { const v = new DataView(buf.buffer, buf.byteOffset + pos, 8).getFloat64(0, true); pos += 8; return v; },
  };
}

const zz = (n) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2); // zigzag → число со знаком
const utf8 = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
const str = (b) => (utf8 ? utf8.decode(b) : String.fromCharCode.apply(null, b));

function readValue(buf) {
  const r = reader(buf);
  let v = null;
  while (r.more()) {
    const tag = r.varint(), field = tag >> 3, wire = tag & 7;
    if (field === 1) v = str(r.bytes());
    else if (field === 2) v = r.f32();
    else if (field === 3) v = r.f64();
    else if (field === 4 || field === 5) v = r.varint();
    else if (field === 6) v = zz(r.varint());
    else if (field === 7) v = r.varint() !== 0;
    else r.skip(wire);
  }
  return v;
}

function packed(buf) { const r = reader(buf); const out = []; while (r.more()) out.push(r.varint()); return out; }

function readFeature(buf) {
  const r = reader(buf);
  const f = { id: null, tags: [], type: 0, geom: [] };
  while (r.more()) {
    const tag = r.varint(), field = tag >> 3, wire = tag & 7;
    if (field === 1) f.id = r.varint();
    else if (field === 2) f.tags = packed(r.bytes());
    else if (field === 3) f.type = r.varint();
    else if (field === 4) f.geom = packed(r.bytes());
    else r.skip(wire);
  }
  return f;
}

// Команды геометрии → списки точек в координатах тайла.
function rings(geom) {
  const out = [];
  let cur = null, x = 0, y = 0, i = 0;
  while (i < geom.length) {
    const cmd = geom[i] & 7, n = geom[i] >> 3; i++;
    if (cmd === 1 || cmd === 2) {
      for (let k = 0; k < n && i + 1 < geom.length; k++) {
        x += zz(geom[i]); y += zz(geom[i + 1]); i += 2;
        if (cmd === 1) { if (cur) out.push(cur); cur = []; }
        if (cur) cur.push([x, y]);
      }
    } else if (cmd === 7) { if (cur && cur.length) cur.push([cur[0][0], cur[0][1]]); }
    else break;
  }
  if (cur) out.push(cur);
  return out;
}

const signedArea = (ring) => { let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[i][1] + ring[j][1]); return s; };

// Разбор тайла. want — имена нужных слоёв. Возвращает { [слой]: [{ id, type, props, geometry }] },
// geometry в градусах: Point → [lng, lat]; Polygon → список полигонов [[внешнее кольцо, ...дыры], …].
export function decodeTile(bytes, x, y, z, want) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const r = reader(buf);
  const out = {};
  while (r.more()) {
    const tag = r.varint(), field = tag >> 3, wire = tag & 7;
    if (field !== 3 || wire !== 2) { r.skip(wire); continue; }
    const lr = reader(r.bytes());
    let name = "", extent = 4096;
    const keys = [], vals = [], feats = [];
    while (lr.more()) {
      const t2 = lr.varint(), f2 = t2 >> 3, w2 = t2 & 7;
      if (f2 === 1) name = str(lr.bytes());
      else if (f2 === 2) feats.push(lr.bytes());
      else if (f2 === 3) keys.push(str(lr.bytes()));
      else if (f2 === 4) vals.push(lr.bytes());
      else if (f2 === 5) extent = lr.varint();
      else lr.skip(w2);
    }
    if (want && !want.includes(name)) continue;
    const size = extent * Math.pow(2, z), x0 = extent * x, y0 = extent * y;
    const ll = (p) => [((p[0] + x0) * 360) / size - 180, (360 / Math.PI) * Math.atan(Math.exp(((180 - ((p[1] + y0) * 360) / size) * Math.PI) / 180)) - 90];
    const valCache = new Map();
    const val = (i) => { if (!valCache.has(i)) valCache.set(i, vals[i] ? readValue(vals[i]) : null); return valCache.get(i); };
    out[name] = feats.map((fb) => {
      const f = readFeature(fb);
      const props = {};
      for (let i = 0; i + 1 < f.tags.length; i += 2) props[keys[f.tags[i]]] = val(f.tags[i + 1]);
      const rs = rings(f.geom);
      let geometry = null;
      if (f.type === 1) geometry = rs[0] && rs[0][0] ? ll(rs[0][0]) : null;
      else if (f.type === 3) {
        // внешнее кольцо и его дыры различаются знаком площади; новое кольцо того же знака, что первое, начинает новый полигон
        const polys = [];
        let sign = 0;
        for (const ring of rs) {
          if (ring.length < 4) continue;
          const a = signedArea(ring);
          if (a === 0) continue;
          if (!sign) sign = a > 0 ? 1 : -1;
          const geo = ring.map(ll);
          if ((a > 0 ? 1 : -1) === sign || !polys.length) polys.push([geo]); else polys[polys.length - 1].push(geo);
        }
        geometry = polys;
      }
      return { id: f.id, type: f.type, props, geometry };
    });
  }
  return out;
}
