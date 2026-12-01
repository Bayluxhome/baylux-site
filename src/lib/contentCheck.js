import { isFetchablePhotoUrl } from "@/lib/photoStore";
// 06.11.2026: автопроверка содержимого объявления перед мгновенной публикацией.
// Фото — Google Cloud Vision (SafeSearch: обнажёнка/насилие + метки: «это недвижимость?»).
// Текст — простые стоп-слова и ссылки. Любое подозрение → объявление уходит модератору (не публикуется).
// Провайдер (06.11): если задан LAOZHANG_API_KEY — Gemini через LaoZhang (предоплата, ключ с лимитом),
// иначе Google Vision (GOOGLE_VISION_API_KEY / GOOGLE_TRANSLATE_API_KEY).
const KEY = process.env.GOOGLE_VISION_API_KEY || process.env.GOOGLE_TRANSLATE_API_KEY;
const LZ_KEY = process.env.LAOZHANG_API_KEY;
const LZ_MODEL = (process.env.LAOZHANG_MODERATION_MODEL && process.env.LAOZHANG_MODERATION_MODEL !== "gemini-2.5-flash-lite") ? process.env.LAOZHANG_MODERATION_MODEL : "gemini-3.1-flash-lite"; // 24.11: 2.5-flash-lite снята в LaoZhang (404)
let lastError = "";
export const contentCheckInfo = () => ({ provider: LZ_KEY ? "laozhang:" + LZ_MODEL : KEY ? "google-vision" : "none", lastError });
const BAD = ["LIKELY", "VERY_LIKELY"];

// Метки Vision, по которым фото считаем «про недвижимость» (подстрока, нижний регистр).
const PROPERTY_WORDS = ["room", "interior", "building", "apartment", "floor", "property", "real estate", "estate", "house", "home",
  "furniture", "kitchen", "bed", "bath", "window", "wall", "ceiling", "condominium", "tower", "facade", "façade", "architecture",
  "sea", "beach", "balcony", "plumbing", "tile", "couch", "sofa", "table", "countertop", "cabinet", "residential", "city", "urban",
  "sky", "land", "commercial", "door", "wood", "lighting", "hall", "stair", "roof", "yard", "garden", "pool", "skyscraper", "hotel",
  "studio", "closet", "wardrobe", "sink", "toilet", "shower", "mirror", "curtain", "fixture", "appliance", "living", "office",
  "construction", "concrete", "mountain", "tree", "street", "neighbourhood", "neighborhood", "plan", "map"];

const BAD_TEXT = /(https?:\/\/|www\.|t\.me\/|хуй|хуе|пизд|ебат|ебал|ёбан|ебан|бляд|сука|мудак|гандон|шлюх|проститут|порн|интим|эскорт|\bfuck|\bporn|escort|nude|\bsex\b|სექს)/i;

export function textVerdict(...texts) {
  const s = texts.filter(Boolean).join("\n");
  return BAD_TEXT.test(s) ? ["bad_text"] : [];
}

const MAX_IMG_BYTES = 12 * 1024 * 1024;
async function toB64(url) {
  // T-20261129-15: сервер скачивает фото только из хранилищ (свои, Supabase, R2), без переходов по редиректам
  // и не больше 12 МБ. Раньше открывался любой адрес из объявления (SSRF, обход проверки фото).
  if (!isFetchablePhotoUrl(url)) return null;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: "error", headers: { "User-Agent": "BayluxModeration/1.0 (+https://bayluxhome.com)" } });
    if (!r.ok) return null;
    if (Number(r.headers.get("content-length") || 0) > MAX_IMG_BYTES) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_IMG_BYTES) return null;
    return buf.toString("base64");
  } finally { clearTimeout(tm); }
}

const LZ_PROMPT = `You moderate photos for a real estate listings website. For EACH image (in order, numbered from 1) decide:
- "nsfw": true if it shows nudity, sexual content, violence, gore, weapons aimed at people, drugs or hate symbols;
- "property": true if it is a photo/render/floor plan of real estate (apartment or house interior, building, facade, yard, view from a window, construction site, plot of land);
- "wm": true if the image has a visible watermark, logo or overlaid text of ANOTHER real estate agency, developer or listings site (e.g. "Batumi Realty", "myhome.ge", "ss.ge", "korter", "zemo.ge" / "ZEMO", "Kaufman estate" / "KAUFMAN", agency names, phone numbers or URLs printed over the photo), even semi-transparent, small, or in a corner (CHECK ALL FOUR CORNERS, EDGES AND THE CENTER CAREFULLY: agency logos like "zemo.ge", "Kaufman estate", "TONIRENT" are often small in a corner or a faint semi-transparent mark across the middle; any of them means wm=true). The "Baylux"/"Bayluxhome" logo is OUR OWN watermark: it does NOT count (wm=false). Text that is physically part of the scene (street signs, building names on facades, TV screens) does not count.
Answer ONLY with JSON: {"images":[{"i":1,"nsfw":false,"property":true,"wm":false}]}`;

async function laozhangVerdict(list, model = LZ_MODEL) {
  const imgs = (await Promise.all(list.map((u) => toB64(u).catch(() => null)))).filter(Boolean);
  if (!imgs.length) { lastError = "photos not downloaded"; return ["ai_error"]; }
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 22000); // 24.11: LaoZhang отвечает ~9–12 с, 8 с обрывало каждый запрос
  try {
    const r = await fetch("https://api.laozhang.ai/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${LZ_KEY}` },
      body: JSON.stringify({ model, temperature: 0, messages: [{ role: "user", content: [
        { type: "text", text: LZ_PROMPT },
        ...imgs.map((b) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${b}` } })),
      ] }] }),
    });
    const j = await r.json().catch(() => null);
    const text = j?.choices?.[0]?.message?.content;
    if (!r.ok || typeof text !== "string") { lastError = `laozhang ${r.status}: ${j?.error?.message || "no content"}`; console.error("moderation:", lastError); return ["ai_error"]; }
    const m = text.match(/\{[\s\S]*\}/);
    const arr = m ? JSON.parse(m[0]).images : null;
    if (!Array.isArray(arr) || !arr.length) { lastError = "bad answer: " + text.slice(0, 200); console.error("moderation:", lastError); return ["ai_error"]; }
    lastError = "";
    const reasons = new Set();
    if (arr.some((x) => x && x.nsfw === true)) reasons.add("nsfw");
    if (arr.some((x) => x && x.wm === true)) reasons.add("foreign_wm"); // 24.11: чужой водяной знак/логотип (решение Дмитрия: на сайте быть не должно)
    const prop = arr.filter((x) => x && x.property === true).length;
    if (prop < Math.ceil(arr.length / 2)) reasons.add("not_property");
    return [...reasons];
  } catch (e) {
    lastError = "laozhang: " + (e?.message || e); console.error("moderation:", lastError);
    return ["ai_error"];
  } finally { clearTimeout(tm); }
}

// Возвращает массив причин: [] — всё чисто; "nsfw" | "not_property" | "foreign_wm" | "ai_error".
export async function photoVerdict(photos, opts = {}) {
  const list = (Array.isArray(photos) ? photos : []).filter(Boolean).slice(0, 10);
  if (!list.length) return [];
  if (LZ_KEY) {
    // LaoZhang иногда отвечает 500 «upstream error» — один повтор, затем резервная модель.
    // 24.11: одна попытка (~10 с). Повторы и gpt-4o-mini убраны: каждая ~25 с и в 10 раз дороже,
    // а вызовы из add-listing/bulk-listing выходили за лимит времени функции. Сбой → ai_error → объявление ждёт.
    // 26.11: 10 фото одним запросом не укладывались в 22 с → ai_error → объявление висело в pending.
    // Проверяем до 5 фото; при сбое — повтор на первых 2 (быстро).
    const first = list.slice(0, 5);
    let res = await laozhangVerdict(first, opts.model || LZ_MODEL);
    if (res.includes("ai_error") && !opts.model) res = await laozhangVerdict(list.slice(0, 2), LZ_MODEL);
    return res;
  }
  if (!KEY) { lastError = "no key"; return ["ai_error"]; }
  try {
    const imgs = await Promise.all(list.map((u) => toB64(u).catch(() => null)));
    const requests = imgs.filter(Boolean).map((content) => ({
      image: { content },
      features: [{ type: "SAFE_SEARCH_DETECTION" }, { type: "LABEL_DETECTION", maxResults: 15 }],
    }));
    if (!requests.length) return ["ai_error"];
    const r = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${KEY}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requests }),
    });
    const j = await r.json();
    if (!r.ok || !Array.isArray(j.responses)) { lastError = "vision: " + (j?.error?.message || r.status); console.error(lastError); return ["ai_error"]; }
    const reasons = new Set();
    let propertyCount = 0, checked = 0;
    for (const resp of j.responses) {
      if (resp.error) { reasons.add("ai_error"); continue; }
      checked++;
      const ss = resp.safeSearchAnnotation || {};
      if (BAD.includes(ss.adult) || BAD.includes(ss.violence) || ss.racy === "VERY_LIKELY") reasons.add("nsfw");
      const labels = (resp.labelAnnotations || []).map((l) => String(l.description || "").toLowerCase());
      if (labels.some((l) => PROPERTY_WORDS.some((w) => l.includes(w)))) propertyCount++;
    }
    if (checked && propertyCount < Math.ceil(checked / 2)) reasons.add("not_property");
    return [...reasons];
  } catch (e) {
    console.error("vision check:", e?.message);
    return ["ai_error"];
  }
}

// T-20261201-01: обложка объявления от Tati. Одна проверка всех фото (до 8) при отправке:
// модель называет, что на каждом фото, и выбирает лучшее для обложки. Санузел, коридор, подъезд никогда не обложка.
// Возвращает индекс в исходном списке или null (нет ключа, сбой, нет подходящего фото): тогда порядок не меняем.
const COVER_PROMPT = `You see photos of one property listing, numbered from 0 in the order given. For each photo name what it shows: living (living room, bedroom, studio room), kitchen, view (view from window or balcony, sea, city), bathroom (bathroom, toilet, shower), corridor (hallway, entrance area inside), entrance (building entrance, stairs, lift, facade, yard), other. Then choose the best cover photo for the listing: a bright, tidy living room or room first, then kitchen, then view. Never choose bathroom, corridor or entrance. Answer strictly JSON: {"kinds":["living",...],"best":0}`;
const COVER_RANK = { living: 0, kitchen: 1, view: 2, other: 3 };
export async function pickCover(photos) {
  const list = (Array.isArray(photos) ? photos : []).filter(Boolean).slice(0, 8);
  if (!LZ_KEY || list.length < 2) return null;
  const got = await Promise.all(list.map((u) => toB64(u).catch(() => null)));
  const idx = got.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 2) return null;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch("https://api.laozhang.ai/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${LZ_KEY}` },
      body: JSON.stringify({ model: LZ_MODEL, temperature: 0, messages: [{ role: "user", content: [
        { type: "text", text: COVER_PROMPT },
        ...idx.map((i) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${got[i]}` } })),
      ] }] }),
    });
    const j = await r.json().catch(() => null);
    const text = j?.choices?.[0]?.message?.content;
    if (!r.ok || typeof text !== "string") { console.error("cover:", r.status, j?.error?.message || "no content"); return null; }
    const m = text.match(/\{[\s\S]*\}/);
    const a = m ? JSON.parse(m[0]) : null;
    const kinds = Array.isArray(a?.kinds) ? a.kinds.map((k) => String(k || "").toLowerCase()) : [];
    let best = Number.isInteger(a?.best) && a.best >= 0 && a.best < idx.length ? a.best : -1;
    // Страховка: если модель выбрала санузел/коридор/подъезд — берём лучшее по типу (гостиная → кухня → вид → прочее).
    if (best < 0 || !(kinds[best] in COVER_RANK)) {
      best = -1;
      let rank = 99;
      kinds.forEach((k, i) => { if (k in COVER_RANK && COVER_RANK[k] < rank) { rank = COVER_RANK[k]; best = i; } });
    }
    return best >= 0 ? idx[best] : null;
  } catch (e) {
    console.error("cover:", e?.message || e);
    return null;
  } finally { clearTimeout(tm); }
}
