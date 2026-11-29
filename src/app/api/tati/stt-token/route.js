// Живая расшифровка голоса для Tati (T-20261129-10): одноразовый токен ElevenLabs Scribe Realtime.
//
// POST → { ok:true, token, model, lang } | { ok:false, error:"off"|"rate"|"provider" }.
// Браузер открывает WebSocket к ElevenLabs с этим токеном; ключ ELEVENLABS_API_KEY остаётся на сервере.
// Токен одноразовый, живёт 15 минут, сессия по нему не дольше MAX_SESSION_S секунд
// (документация: POST /v1/single-use-token/realtime_scribe, сверено 29.11.2026).
// Выключатель: STT_LIVE=off в Vercel (тогда страница работает по-старому: запись → /api/tati/stt).
// Модель: STT_LIVE_MODEL (по умолчанию scribe_v2_realtime). Язык не навязываем, кроме STT_FORCE_LANG=1.
import { ipOf } from "@/lib/chat/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const MAX_SESSION_S = 200; // запись в браузере не дольше 3 минут (TatiHome MAX_REC_MS) + запас
const PER_10MIN = 20; // токенов с одного IP за 10 минут (память инстанса, первый рубеж)
const hits = new Map();
const MODELS = ["scribe_v2_realtime", "scribe_v3_live"];

function enabled() {
  return String(process.env.STT_PROVIDER || "").toLowerCase() === "elevenlabs"
    && !!process.env.ELEVENLABS_API_KEY
    && String(process.env.STT_LIVE || "").toLowerCase() !== "off";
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
  return Response.json({ on: enabled() });
}

export async function POST(req) {
  if (!enabled()) return Response.json({ ok: false, error: "off" });
  if (!rateOk(ipOf(req))) return Response.json({ ok: false, error: "rate" }, { status: 429 });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/single-use-token/realtime_scribe?max_session_duration_seconds=" + MAX_SESSION_S, {
      method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY }, signal: ctrl.signal, cache: "no-store",
    });
    if (!r.ok) {
      console.error("stt-token:", r.status, (await r.text().catch(() => "")).slice(0, 200));
      return Response.json({ ok: false, error: "provider" }, { status: 502 });
    }
    const j = await r.json().catch(() => ({}));
    if (!j.token) return Response.json({ ok: false, error: "provider" }, { status: 502 });
    const m = String(process.env.STT_LIVE_MODEL || "");
    return Response.json(
      { ok: true, token: String(j.token), model: MODELS.includes(m) ? m : MODELS[0], lang: process.env.STT_FORCE_LANG === "1" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    console.error("stt-token:", e?.name === "AbortError" ? "timeout" : e?.message);
    return Response.json({ ok: false, error: "provider" }, { status: 502 });
  } finally { clearTimeout(timer); }
}
