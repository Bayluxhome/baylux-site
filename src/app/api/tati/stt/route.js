// Голос для Tati (T-20261128-06): запись из браузера → распознавание на сервере → текст в поле чата.
//
// GET  → { on: true|false } — подключён ли сервис (страница решает, показывать ли запись).
// POST multipart: audio (файл, до 4 МБ ≈ 1–2 минуты opus), lang (ru|en|ka) → { ok, text }.
//
// Сервис выбирается переменными окружения (ключи только в Vercel, в код не вставляются):
//   STT_PROVIDER=elevenlabs + ELEVENLABS_API_KEY            (модель STT_MODEL, по умолчанию scribe_v1)
//   STT_PROVIDER=openai     + STT_API_KEY (+ STT_BASE_URL)  (модель STT_MODEL, по умолчанию gpt-4o-mini-transcribe;
//                                                            STT_BASE_URL — для совместимых шлюзов)
// Пока STT_PROVIDER пуст, сервис выключен: POST отвечает { ok:false, error:"off" }.
// Аудио нигде не сохраняется и в журнал не пишется.
import { ipOf } from "@/lib/chat/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 4 * 1024 * 1024;
const PER_10MIN = 20; // записей с одного IP за 10 минут (память инстанса, первый рубеж)
const hits = new Map();
const ISO3 = { ru: "rus", en: "eng", ka: "kat" };

function provider() {
  const p = String(process.env.STT_PROVIDER || "").toLowerCase();
  if (p === "elevenlabs" && process.env.ELEVENLABS_API_KEY) return "elevenlabs";
  if (p === "openai" && process.env.STT_API_KEY) return "openai";
  return "";
}

function rateOk(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60e3);
  if (arr.length >= PER_10MIN) return false;
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return true;
}

export async function GET() {
  return Response.json({ on: !!provider() });
}

export async function POST(req) {
  const prov = provider();
  if (!prov) return Response.json({ ok: false, error: "off" }, { status: 503 });
  if (!rateOk(ipOf(req))) return Response.json({ ok: false, error: "rate" }, { status: 429 });
  let form;
  try { form = await req.formData(); } catch { return Response.json({ ok: false, error: "bad_form" }, { status: 400 }); }
  const f = form.get("audio");
  if (!f || typeof f.arrayBuffer !== "function") return Response.json({ ok: false, error: "no_audio" }, { status: 400 });
  if (typeof f.size === "number" && (f.size > MAX_BYTES || f.size < 800)) return Response.json({ ok: false, error: f.size < 800 ? "empty" : "size" }, { status: 413 });
  const lang = ["ru", "en", "ka"].includes(String(form.get("lang"))) ? String(form.get("lang")) : "";
  const mime = /^audio\/(webm|mp4|ogg|mpeg|wav|x-m4a|aac)/i.test(f.type || "") ? f.type.split(";")[0] : "audio/webm";
  const ext = mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("mpeg") ? "mp3" : mime.includes("wav") ? "wav" : "webm";
  const blob = new Blob([Buffer.from(await f.arrayBuffer())], { type: mime });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const fd = new FormData();
    let url, headers;
    if (prov === "elevenlabs") {
      url = "https://api.elevenlabs.io/v1/speech-to-text";
      headers = { "xi-api-key": process.env.ELEVENLABS_API_KEY };
      fd.append("model_id", process.env.STT_MODEL || "scribe_v1");
      fd.append("file", blob, "voice." + ext);
      fd.append("tag_audio_events", "false"); // без пометок звуков вида (laughter), [dial tone]
      // Язык не навязываем жёстко: посетитель может говорить не на языке интерфейса. Подсказка только если задана STT_FORCE_LANG=1.
      if (lang && process.env.STT_FORCE_LANG === "1") fd.append("language_code", ISO3[lang]);
    } else {
      url = String(process.env.STT_BASE_URL || "https://api.openai.com").replace(/\/+$/, "") + "/v1/audio/transcriptions";
      headers = { authorization: "Bearer " + process.env.STT_API_KEY };
      fd.append("model", process.env.STT_MODEL || "gpt-4o-mini-transcribe");
      fd.append("file", blob, "voice." + ext);
      if (lang && process.env.STT_FORCE_LANG === "1") fd.append("language", lang);
    }
    const r = await fetch(url, { method: "POST", headers, body: fd, signal: ctrl.signal });
    if (!r.ok) {
      console.error("stt:", prov, r.status, (await r.text().catch(() => "")).slice(0, 200));
      return Response.json({ ok: false, error: "provider" }, { status: 502 });
    }
    const j = await r.json().catch(() => ({}));
    // Страховка: звуковые пометки в скобках ([dial tone], (music), *laughs*) вырезаем; осталась пустота → «не расслышала».
    const text = String(j.text || "").replace(/\[[^\]\n]{0,40}\]|\((?:[a-zа-яё ]{2,30})\)|\*[^*\n]{1,30}\*/gi, " ").replace(/\s+/g, " ").replace(/^[\s.,!?…-]+$/, "").trim().slice(0, 1000);
    if (!text) return Response.json({ ok: false, error: "empty" });
    return Response.json({ ok: true, text });
  } catch (e) {
    console.error("stt:", prov, e?.name === "AbortError" ? "timeout" : e?.message);
    return Response.json({ ok: false, error: "provider" }, { status: 502 });
  } finally { clearTimeout(timer); }
}
