// CRM Baylux (T-20261128-02, часть Б): описание сущностей — одно на сервер (проверка) и на клиент (форма).
// Таблицы создаёт sql/039_crm.sql. Подписи полей и вариантов — в словаре: crm_f_<ключ>, crm_o_<поле>_<значение>.
// Типы полей: text | long | num | bool | date | datetime | enum (opts) | ref (ссылка на другую сущность).
// Объекты: city, deal, confirmed_at, lat, lng (и служебные photos, photo_note, published_at, ext_id) создаёт sql/052_crm_publish.sql (T-20261129-16).
export const CRM = {
  owners: {
    table: "crm_owners",
    order: ["updated_at", false],
    title: "name",
    fields: [
      { key: "name", type: "text", req: true, max: 200 },
      { key: "phone", type: "text", max: 40 },
      { key: "contact", type: "text", max: 200 },
      { key: "channel", type: "enum", opts: ["whatsapp", "telegram", "phone", "myhome", "other"] },
      { key: "lang", type: "enum", opts: ["ru", "en", "ka"] },
      { key: "commission_written", type: "bool" },
      { key: "notes", type: "long", max: 4000 },
    ],
  },
  objects: {
    table: "crm_objects",
    order: ["updated_at", false],
    title: "address",
    filter: "status",
    fields: [
      { key: "address", type: "text", req: true, max: 300 },
      { key: "owner_id", type: "ref", ref: "owners" },
      { key: "complex", type: "text", max: 200 },
      { key: "city", type: "text", max: 60 },
      { key: "deal", type: "enum", opts: ["rent", "sale", "daily"] },
      { key: "type", type: "enum", opts: ["apartment", "studio", "house", "commercial", "other"] },
      { key: "rooms", type: "text", max: 40 },
      { key: "area", type: "num" },
      { key: "floor", type: "text", max: 40 },
      { key: "price", type: "num" },
      { key: "currency", type: "enum", opts: ["USD", "GEL", "EUR"], def: "USD", keep: true },
      { key: "term", type: "text", max: 100 },
      { key: "status", type: "enum", opts: ["free", "showing", "rented", "sold"], def: "free", keep: true },
      { key: "svobodna_s", type: "date" },
      { key: "vykladka", type: "enum", opts: ["ready", "published", "remove", "update", "removed", "check", "publishing"] },
      { key: "confirmed_at", type: "datetime" },
      { key: "listing_id", type: "text", max: 100 },
      { key: "url_myhome", type: "text", max: 500 },
      { key: "url_korter", type: "text", max: 500 },
      { key: "lat", type: "num" },
      { key: "lng", type: "num" },
      { key: "notes", type: "long", max: 4000 },
    ],
  },
  showings: {
    table: "crm_showings",
    order: ["show_at", false],
    title: "object_id",
    filter: "who",
    fields: [
      { key: "object_id", type: "ref", ref: "objects", req: true },
      { key: "client_id", type: "ref", ref: "clients" },
      { key: "show_at", type: "datetime" },
      { key: "who", type: "enum", opts: ["dmitry", "tatiana"] },
      { key: "result", type: "long", max: 4000 },
    ],
  },
};

export const CRM_TABS = Object.keys(CRM);

// Приводит данные формы к значениям для базы. Возвращает { patch } или { error: "<ключ поля>" }.
// Неизвестные поля отбрасываются; пустое значение = null (кроме keep-полей — им ставится значение по умолчанию).
export function crmClean(entity, data, { partial = false } = {}) {
  const def = CRM[entity];
  if (!def) return { error: "entity" };
  const patch = {};
  for (const f of def.fields) {
    if (!(f.key in (data || {}))) {
      if (!partial && f.req) return { error: f.key };
      continue;
    }
    let v = data[f.key];
    if (f.type === "bool") { patch[f.key] = v === true || v === "true" || v === "1"; continue; }
    v = v == null ? "" : String(v).trim();
    if (v === "") {
      if (f.req) return { error: f.key };
      patch[f.key] = f.keep ? f.def : null;
      continue;
    }
    if (f.type === "num") {
      const n = Number(v.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n) || n < 0) return { error: f.key };
      patch[f.key] = n;
    } else if (f.type === "enum") {
      if (!f.opts.includes(v)) return { error: f.key };
      patch[f.key] = v;
    } else if (f.type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: f.key };
      patch[f.key] = v;
    } else if (f.type === "datetime") {
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return { error: f.key };
      patch[f.key] = d.toISOString();
    } else if (f.type === "ref") {
      if (!/^[0-9a-f-]{36}$/i.test(v)) return { error: f.key };
      patch[f.key] = v;
    } else {
      patch[f.key] = v.slice(0, f.max || 500);
    }
  }
  return { patch };
}
