// Метки первого захода на сервере (T-20261205-01). Читает свою cookie bx_utm (lib/utm.js) из запроса
// и пишет событие в utm_events (sql/054). Нет таблицы или сбой → тихо пропускаем, основное действие не ломаем.
import { supa } from "@/lib/supabase";

const cut = (v) => { const s = String(v || "").trim().slice(0, 100); return s || null; };

export function utmFromReq(req) {
  try {
    let raw = req?.cookies?.get?.("bx_utm")?.value;
    if (!raw) raw = (String(req?.headers?.get?.("cookie") || "").match(/(?:^|;\s*)bx_utm=([^;]*)/) || [])[1];
    if (!raw) return null;
    const j = JSON.parse(decodeURIComponent(raw));
    const u = { utm_source: cut(j.s), utm_medium: cut(j.m), utm_campaign: cut(j.c) };
    return u.utm_source || u.utm_medium || u.utm_campaign ? u : null;
  } catch { return null; }
}

// items: [{ kind: "listing"|"subscription"|"chat", ref, utm }]. Повтор того же kind+ref игнорируется.
export async function recordUtm(items) {
  try {
    if (!supa) return;
    const rows = (items || []).filter((x) => x && x.kind && x.ref).map((x) => ({ kind: x.kind, ref_id: String(x.ref).slice(0, 80), ...(x.utm || {}) }));
    if (!rows.length) return;
    const { error } = await supa.from("utm_events").upsert(rows, { onConflict: "kind,ref_id", ignoreDuplicates: true });
    if (error && !/utm_events/i.test(error.message || "")) console.error("utm:", error.message);
  } catch (e) { console.error("utm:", e?.message); }
}
