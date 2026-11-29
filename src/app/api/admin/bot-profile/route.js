import { cookies } from "next/headers";
import { verifySession, isSuperAdmin } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Профиль бота @baylux_leads_bot в Telegram (T-20261129-13 п. 4): имя «Baylux · Tati», короткое и полное описание
// на RU / EN / KA и по умолчанию. Username бота не меняется. Только главный админ.
// GET  = что стоит сейчас (ничего не меняет). POST {apply:true} = выставить; значения, которые уже совпадают,
// повторно не отправляются (у Telegram жёсткий лимит на смену имени). Токен наружу не отдаётся ни в каком виде.
const BOT_USERNAME = "baylux_leads_bot";
const NAME = "Baylux · Tati";
const TEXTS = {
  ru: {
    short: "Tati, ваш риелтор в Батуми 24/7: подбор квартир, подписка на новые объявления, подача объявления собственником",
    full: "Tati, ваш персональный риелтор в Батуми 24/7: подбор квартир, подписка на новые объявления, подача объявления собственником",
  },
  en: {
    short: "Tati, your personal realtor in Batumi 24/7: apartment search, alerts on new listings, owner listing submission",
    full: "Tati, your personal realtor in Batumi 24/7: apartment search, alerts on new listings, listing submission for owners",
  },
  ka: {
    short: "Tati, თქვენი რიელტორი ბათუმში 24/7: ბინების შერჩევა, ახალი განცხადებების გამოწერა, მესაკუთრის განცხადება",
    full: "Tati, თქვენი პირადი რიელტორი ბათუმში 24/7: ბინების შერჩევა, ახალი განცხადებების გამოწერა, მესაკუთრის მიერ განცხადების განთავსება",
  },
};
// По умолчанию (язык Telegram не ru и не ka) = английский, как x-default сайта.
const LANGS = [["", "en"], ["ru", "ru"], ["en", "en"], ["ka", "ka"]];
const LIMITS = { name: 64, short: 120, full: 512 };

async function tg(method, body) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, description: "no_token" };
  try {
    const r = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(8000),
    });
    const j = await r.json().catch(() => null);
    if (!j) return { ok: false, description: "bad_response_" + r.status };
    return { ok: !!j.ok, result: j.result, description: j.ok ? undefined : String(j.description || "").slice(0, 200), retry_after: j.parameters?.retry_after };
  } catch (e) {
    return { ok: false, description: e?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

async function current() {
  const out = {};
  for (const [code] of LANGS) {
    const q = code ? { language_code: code } : {};
    const [n, s, d] = await Promise.all([tg("getMyName", q), tg("getMyShortDescription", q), tg("getMyDescription", q)]);
    out[code || "default"] = {
      name: n.ok ? n.result?.name ?? "" : null,
      short: s.ok ? s.result?.short_description ?? "" : null,
      full: d.ok ? d.result?.description ?? "" : null,
    };
  }
  return out;
}
const wanted = () => Object.fromEntries(LANGS.map(([code, key]) => [code || "default", { name: NAME, short: TEXTS[key].short, full: TEXTS[key].full }]));

async function guard() {
  const s = verifySession(cookies().get("bx_session")?.value);
  if (!isSuperAdmin(s)) return { err: Response.json({ ok: false, error: "forbidden" }, { status: 403 }) };
  const me = await tg("getMe");
  if (!me.ok) return { err: Response.json({ ok: false, error: "bot_unavailable", detail: me.description }, { status: 502 }) };
  const username = String(me.result?.username || "");
  // Страховка: меняем профиль только того бота, о котором задача.
  if (username.toLowerCase() !== BOT_USERNAME) return { err: Response.json({ ok: false, error: "other_bot", username }, { status: 409 }) };
  return { username };
}

export async function GET() {
  const g = await guard();
  if (g.err) return g.err;
  return Response.json({ ok: true, username: g.username, current: await current(), wanted: wanted() });
}

export async function POST(req) {
  const g = await guard();
  if (g.err) return g.err;
  let b = {};
  try { b = await req.json(); } catch { /* пустое тело */ }
  if (b.apply !== true) return Response.json({ ok: false, error: "apply_required" }, { status: 400 });
  const want = wanted();
  for (const k of Object.keys(want)) {
    const w = want[k];
    if ([...w.name].length > LIMITS.name || [...w.short].length > LIMITS.short || [...w.full].length > LIMITS.full) return Response.json({ ok: false, error: "too_long", lang: k }, { status: 500 });
  }
  const before = await current();
  const steps = [];
  const SET = { name: ["setMyName", "name"], short: ["setMyShortDescription", "short_description"], full: ["setMyDescription", "description"] };
  for (const [code] of LANGS) {
    const k = code || "default";
    for (const field of ["name", "short", "full"]) {
      if (before[k][field] === want[k][field]) { steps.push({ lang: k, field, status: "same" }); continue; }
      const [method, param] = SET[field];
      const r = await tg(method, { [param]: want[k][field], ...(code ? { language_code: code } : {}) });
      steps.push({ lang: k, field, status: r.ok ? "set" : "error", ...(r.ok ? {} : { detail: r.description, retry_after: r.retry_after }) });
    }
  }
  const after = await current();
  const done = Object.keys(want).every((k) => ["name", "short", "full"].every((f) => after[k][f] === want[k][f]));
  return Response.json({ ok: done, username: g.username, steps, before, after });
}
