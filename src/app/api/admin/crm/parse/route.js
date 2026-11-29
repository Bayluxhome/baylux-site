// Разбор объектов собственников (T-20261129-16, Дмитрий 29.11 14:12).
// GET            → объекты CRM для списка «Собственники» (право CRM): адрес, сделка, цена, статус, выкладка, подтверждение.
// POST {dry}     → только главный админ: разобрать имена собственников и заметки Штаба в поля crm_objects
//                  (адрес «улица дом», ЖК, м², этаж, комнаты, цена, сделка, ссылка myhome). Заполняются только пустые поля,
//                  ничего не удаляется и не перезаписывается; в заметки объекта первой строкой «[разбор дд.мм] заполнено: …».
// Контакты собственников в ответах не возвращаются.
import { cookies } from "next/headers";
import { supa, fetchAll } from "@/lib/supabase";
import { crmActor, rateOk } from "@/lib/crmPublish";
import { parseObject, objectGaps } from "@/lib/crmParse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NO_STORE = { "Cache-Control": "no-store" };
const deny = (status, error) => Response.json({ ok: false, error }, { status, headers: NO_STORE });
const OBJ_COLS = "id, owner_id, address, complex, city, deal, type, rooms, area, floor, price, currency, term, status, svobodna_s, vykladka, listing_id, confirmed_at, url_myhome, url_korter, notes, updated_at";

export async function GET(req) {
  const a = crmActor(req, cookies().get("bx_session")?.value);
  if (!a.level) return deny(403, "forbidden");
  if (!supa) return deny(503, "not_configured");
  if (!rateOk("crmobj:" + a.who, 30, 60e3)) return deny(429, "limit");
  try {
    const objects = await fetchAll("crm_objects", OBJ_COLS, (q) => q.order("updated_at", { ascending: false }), 10);
    return Response.json({ ok: true, objects }, { headers: NO_STORE });
  } catch (e) {
    console.error("crm parse GET:", e?.message);
    return deny(500, "db");
  }
}

export async function POST(req) {
  const a = crmActor(req, cookies().get("bx_session")?.value);
  if (a.level !== "super") return deny(403, "forbidden");
  if (!supa) return deny(503, "not_configured");
  if (!rateOk("crmparse:" + a.who, 4, 60e3)) return deny(429, "limit");
  const b = await req.json().catch(() => ({}));
  const dry = b.dry !== false;
  const owners = await fetchAll("crm_owners", "id, name", (q) => q.order("name"), 10);
  const objects = await fetchAll("crm_objects", OBJ_COLS, (q) => q.order("updated_at", { ascending: false }), 10);
  const byId = new Map(owners.map((o) => [o.id, o]));
  const now = new Date();
  const dm = `${String(now.getUTCDate()).padStart(2, "0")}.${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const fields = {};
  let changed = 0, saved = 0, failed = 0, gapsBefore = 0, gapsAfter = 0;
  const sample = [];
  for (const o of objects) {
    const { patch, filled } = parseObject(o, byId.get(o.owner_id));
    if (objectGaps(o).length) gapsBefore++;
    if (objectGaps({ ...o, ...patch }).length) gapsAfter++;
    if (!filled.length) continue;
    changed++;
    filled.forEach((k) => { fields[k] = (fields[k] || 0) + 1; });
    if (sample.length < 40) sample.push({ id: o.id, filled, address: patch.address || o.address, complex: patch.complex || o.complex || null, area: patch.area ?? o.area ?? null, floor: patch.floor || o.floor || null, rooms: patch.rooms || o.rooms || null, price: patch.price ?? o.price ?? null });
    if (dry) continue;
    const line = `[разбор ${dm}] заполнено: ${filled.join(", ")}${patch.address && o.address ? `; было в адресе: ${o.address}` : ""}`;
    const upd = { ...patch, notes: `${line}\n${o.notes || ""}`.slice(0, 4000), updated_at: now.toISOString() };
    const { error } = await supa.from("crm_objects").update(upd).eq("id", o.id);
    if (error) { failed++; console.error("crm parse update:", error.message); } else saved++;
  }
  return Response.json({ ok: true, dry, total: objects.length, owners: owners.length, changed, saved, failed, fields, gaps_before: gapsBefore, gaps_after: gapsAfter, sample }, { headers: NO_STORE });
}
