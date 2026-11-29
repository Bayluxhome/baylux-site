// Автовыкладка из CRM (T-20261129-16, уточнения Дмитрия 29.11 04:55 и 04:57): каждые 15 минут, днём и ночью
// (это не сообщение людям). Агенту достаточно одной записи в CRM: vykladka = ready.
//   ready / update → publishCrmObject (lib/crmPublish.js: фото, проверка водяного знака и текста, дубли, описание RU/EN/KA)
//                    → объявление на сайте → пост в канал уходит с сайта один раз (publishApproved: только пока у объявления нет tg_post_id)
//                    → vykladka = published, ссылка первой строкой notes («[сайт] …»).
//   не прошло проверку → vykladka = check, причина первой строкой notes; на сайт и в канал ничего не уходит.
//   remove или статус «сдана / продана» у выложенного → объявление снимается (не удаляется), пост из канала удаляется.
// Отметка «готово» без даты подтверждения считается подтверждением собственника на момент отметки (updated_at);
// старше 7 дней не выкладывается (правило части 1).
// Захват: перед работой объект получает vykladka = publishing, поэтому два запуска один объект не берут и второго поста нет.
// Выключить: CRM_AUTOPUBLISH=off в Vercel. Счёт без изменений (главный админ, в браузере): /api/cron/crm-publish?dry=1
import { cookies } from "next/headers";
import { supa } from "@/lib/supabase";
import { verifySession, isSuperAdmin } from "@/lib/session";
import { publishCrmObject, unpublishCrmObject, dryReport } from "@/lib/crmPublish";
import { CHANNEL_POST_ON } from "@/lib/tgChannel";
import { contentCheckInfo } from "@/lib/contentCheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const LIMIT = 8;            // объектов за запуск
const BUDGET_MS = 200e3;    // новый объект не начинаем после этого времени
const STALE_MS = 15 * 60e3; // «в работе» дольше этого = запуск оборвался, возвращаем в очередь
const autoOn = () => String(process.env.CRM_AUTOPUBLISH || "on").toLowerCase() !== "off";

const WHY = {
  no_photos: "нет фото (нужна ссылка myhome / korter или фото в карточке)", wm: "на фото чужой водяной знак, нужны свои фото",
  bad_photos: "фото не прошли проверку содержимого", photo_check: "автопроверка фото не сработала, проверьте вручную",
  bad_text: "текст не прошёл проверку (мат, ссылки)", dup: "похоже на уже выложенное объявление (дубль)",
  not_confirmed: "нет подтверждения собственника за последние 7 дней", no_price: "нет цены", no_address: "нет адреса",
  no_deal: "не понятно, аренда или продажа", currency: "валюта не USD и не GEL", status: "объект сдан или продан",
};
const RETRY = new Set(["db", "limit", "timeout", "error", "busy"]); // временное: вернуть в очередь, не помечать «проверить»

const ddmm = () => { const d = new Date(Date.now() + 4 * 3600e3); return String(d.getUTCDate()).padStart(2, "0") + "." + String(d.getUTCMonth() + 1).padStart(2, "0"); };
// Служебная строка «[сайт] …» в notes: одна, первая, всегда последняя версия.
function withMark(notes, mark) {
  const rest = String(notes || "").split("\n").filter((l) => !/^\[сайт\]/.test(l)).join("\n").trim();
  return (`[сайт] ${mark}` + (rest ? "\n" + rest : "")).slice(0, 4000);
}
const setObj = (id, patch) => supa.from("crm_objects").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);

async function sweep() {
  const t0 = Date.now();
  const out = { published: [], check: [], retry: [], removed: [], left: 0 };
  await supa.from("crm_objects").update({ vykladka: "ready" }).eq("vykladka", "publishing").lt("updated_at", new Date(Date.now() - STALE_MS).toISOString());

  // 1) Снятие: «снять» или выложенный объект стал «сдана / продана».
  const { data: rm, error: e1 } = await supa.from("crm_objects").select("*").not("listing_id", "is", null)
    .or("vykladka.eq.remove,and(vykladka.eq.published,status.in.(rented,sold))").limit(30);
  if (e1) return { error: "db", detail: String(e1.message || "").slice(0, 120) };
  for (const o of rm || []) {
    const kind = o.status === "rented" || o.status === "sold" ? o.status : "off";
    const u = await unpublishCrmObject(o, kind);
    if (u.ok) await setObj(o.id, { vykladka: "removed", notes: withMark(o.notes, `${ddmm()} снято с сайта (${kind === "rented" ? "сдана" : kind === "sold" ? "продана" : "снять"})`) });
    out.removed.push({ id: o.id, address: o.address, ok: u.ok, unpublished: u.n || 0, posts_deleted: u.posts || 0 });
  }

  // 2) Выкладка и обновление: кто дольше ждёт, тот первый.
  const { data: todo, error: e2 } = await supa.from("crm_objects").select("*").in("vykladka", ["ready", "update"]).in("status", ["free", "showing"])
    .order("updated_at", { ascending: true }).limit(40);
  if (e2) return { ...out, error: "db", detail: String(e2.message || "").slice(0, 120) };
  let done = 0;
  for (const o of todo || []) {
    if (done >= LIMIT || Date.now() - t0 > BUDGET_MS) break;
    if (!("confirmed_at" in o)) return { ...out, error: "sql_needed", detail: "sql/052_crm_publish.sql не выполнен" };
    const claim = { vykladka: "publishing", updated_at: new Date().toISOString() };
    if (!o.confirmed_at && o.vykladka === "ready") claim.confirmed_at = o.updated_at || o.created_at; // «готово» = подтверждение на момент отметки
    const { data: got } = await supa.from("crm_objects").update(claim).eq("id", o.id).in("vykladka", ["ready", "update"]).select("id");
    if (!got || !got.length) continue; // объект уже взял другой запуск
    done++;
    let r;
    try { r = await publishCrmObject(o.id, { level: "agent", who: "cron", claimed: true }); }
    catch (e) { console.error("crm cron publish:", e?.message); r = { ok: false, reason: "error" }; }
    if (r.ok) {
      let posted = null;
      try { posted = !!(await supa.from("listings").select("tg_post_id").eq("id", r.listing_id).maybeSingle()).data?.tg_post_id; } catch { /* не критично */ }
      await setObj(o.id, { vykladka: "published", notes: withMark(o.notes, `${ddmm()} выложено: ${r.url}`) });
      out.published.push({ id: o.id, address: o.address, mode: r.mode, url: r.url, listing_id: r.listing_id, photos: r.photos, channel_post: posted });
    } else if (r.reason === "sql_needed") {
      await setObj(o.id, { vykladka: o.vykladka });
      return { ...out, error: "sql_needed", detail: "sql/052_crm_publish.sql не выполнен" };
    } else if (RETRY.has(r.reason)) {
      await setObj(o.id, { vykladka: o.vykladka });
      out.retry.push({ id: o.id, address: o.address, reason: r.reason });
      if (r.reason === "limit") break; // лимит выкладок в час: остальное в следующий запуск
    } else {
      const why = WHY[r.reason] || String(r.reason || "проверка");
      await setObj(o.id, { vykladka: "check", notes: withMark(o.notes, `${ddmm()} не выложено: ${why}`) });
      out.check.push({ id: o.id, address: o.address, reason: r.reason, why });
    }
  }
  out.left = Math.max(0, (todo || []).length - done);
  return out;
}

async function run(req) {
  if (!supa) return Response.json({ ok: false, error: "not_configured" });
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const secret = process.env.CRON_SECRET;
  const byCron = !!secret && (req.headers.get("authorization") || "") === `Bearer ${secret}`;
  if (dry) { if (!isSuperAdmin(verifySession(cookies().get("bx_session")?.value))) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 }); }
  else if (!byCron) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });

  if (dry) {
    const { items = [], ...sum } = await dryReport();
    const by = (v) => items.filter((i) => i.vykladka === v).length;
    return Response.json({
      ...sum, dry: true, on: autoOn(), channel_post_on: CHANNEL_POST_ON, content_check: contentCheckInfo(),
      queue: { ready: by("ready"), update: by("update"), remove: by("remove"), check: by("check"), publishing: by("publishing"), removed: by("removed") },
      ready_items: items.filter((i) => i.vykladka === "ready" || i.vykladka === "update").slice(0, 40).map((i) => ({ id: i.id, address: i.address, photos: i.photos, has_link: i.has_link, blockers: i.blockers })),
    }, { headers: { "Cache-Control": "no-store" } });
  }
  if (!autoOn()) return Response.json({ ok: true, skipped: "off" });
  try {
    const out = await sweep();
    if (out.error) console.error("crm-publish cron:", out.error, out.detail || "");
    return Response.json({ ok: !out.error, ...out });
  } catch (e) {
    console.error("crm-publish cron:", e?.message);
    return Response.json({ ok: false, error: String(e?.message || e).slice(0, 160) }, { status: 500 });
  }
}

export async function GET(req) { return run(req); }
export async function POST(req) { return run(req); }
