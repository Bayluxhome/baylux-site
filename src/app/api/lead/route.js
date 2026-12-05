// Приём заявок с сайта (задача №03).
//
// Порядок: записать в БД → уведомить в Telegram → ответить клиенту.
// Клиент видит «отправлено» ТОЛЬКО если заявка записана: если БД недоступна — отвечаем
// ошибкой, и форма предлагает повторить (раньше ошибка глоталась, и заявка могла исчезнуть).
// Сбой Telegram заявку не теряет: она в базе с notify_error, крон дошлёт.
// Повторное нажатие (тот же телефон + объект за 10 минут) — дубль не создаём.
import { supa } from "@/lib/supabase";
import { utmFromReq } from "@/lib/utmEvents";
import { deliverLead, listingForLead, retryUndelivered, LEAD_TYPES } from "@/lib/leads";
import { getByToken } from "@/lib/collections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEDUP_MIN = 10;

export async function POST(req) {
  try {
    if (!/application\/json/i.test(req.headers.get("content-type") || "")) return Response.json({ ok: false, error: "bad_type" }, { status: 415 });
    const data = await req.json().catch(() => ({}));
    // Honeypot (форма «Контакты»): скрытое поле заполняют только боты — отвечаем «ок», ничего не сохраняя.
    if (data.website) return Response.json({ ok: true, id: null });
    const name = (data.name || "").toString().trim().slice(0, 200);
    // Телефон нормализуем к «+цифры»: одинаковая запись для дедупа/лимита независимо от пробелов и скобок.
    const rawPhone = (data.phone || "").toString().trim().slice(0, 100);
    const digits = rawPhone.replace(/[^\d]/g, "");
    const phone = digits.length >= 9 && digits.length <= 15 ? "+" + digits : rawPhone;
    const comment = (data.comment || "").toString().trim().slice(0, 1000);
    const type = (data.type || "").toString().slice(0, 100);          // подпись на языке посетителя (для истории)
    const typeKey = LEAD_TYPES[data.typeKey] ? String(data.typeKey) : "other"; // машинный тип
    const object = (data.object || "").toString().slice(0, 200);
    const listingId = (data.listingId || "").toString().slice(0, 100);
    const source = (data.source || "").toString().slice(0, 40);

    if (!phone) return Response.json({ ok: false, error: "empty" }, { status: 400 });
    // Форма «Контакты»: серверная проверка обязательных полей (frontend-валидацию обходят).
    if (typeKey === "contact_form" && (name.length < 2 || comment.length < 5 || !/^\+\d{9,15}$/.test(phone))) {
      return Response.json({ ok: false, error: "invalid" }, { status: 400 });
    }
    if (!supa) return Response.json({ ok: false, error: "not_configured" }, { status: 503 });

    // Лимит: не больше 5 заявок с одного телефона за 10 минут — защита от спама в чат менеджеров.
    const since = new Date(Date.now() - DEDUP_MIN * 60e3).toISOString();
    const { count: recent } = await supa.from("leads").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since);
    if ((recent || 0) >= 5) return Response.json({ ok: false, error: "rate" }, { status: 429 });

    // Дубль: тот же телефон и объект за последние минуты → возвращаем существующую.
    let dq = supa.from("leads").select("id, notified_at").eq("phone", phone).gte("created_at", since);
    dq = listingId ? dq.eq("listing_id", listingId) : dq.is("listing_id", null);
    const { data: dup } = await dq.order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (dup) return Response.json({ ok: true, id: dup.id, duplicate: true });

    const listing = await listingForLead(listingId);

    // Заявка со страницы подборки: ответственный — риелтор-владелец подборки (задача №07).
    // В публичной ссылке только токен; id клиента и его контакты наружу не уходят.
    let coll = null;
    const collToken = (data.collectionToken || "").toString().slice(0, 40);
    if (collToken) coll = await getByToken(collToken);

    // Заявка по ЖК (раздел «Новостройки»): ответственный — эксперт, назначенный на комплекс.
    // Идентификатор ЖК с клиента проверяем по базе; берём только опубликованный комплекс.
    let expert = null;
    const complexId = /^[0-9a-f-]{36}$/i.test(String(data.complexId || "")) ? String(data.complexId) : "";
    if (complexId) {
      const { data: cx } = await supa.from("complexes").select("id, name, expert_id, status").eq("id", complexId).maybeSingle();
      if (cx && cx.status === "published" && cx.expert_id) {
        const { data: r } = await supa.from("realtors").select("email, tg_user_id").eq("id", String(cx.expert_id)).eq("status", "approved").maybeSingle();
        if (r) expert = { email: r.email || null, tg: r.tg_user_id ?? null };
      }
    }

    const row = {
      name: name || null,
      phone,
      comment: comment || null,
      type: type || null,
      type_key: typeKey,
      object_title: object || null,
      listing_id: listingId || null,
      owner_email: listing?.owner_email || null,
      owner_tg: listing?.tg_user_id ?? null,
      // Ответственный: для объектов в управлении — назначенный сотрудник.
      assigned_email: coll?.owner_email || expert?.email || (listing?.managed_by_baylux ? (listing.responsible_email || null) : null),
      assigned_tg: coll?.owner_tg ?? expert?.tg ?? (listing?.managed_by_baylux ? (listing.responsible_tg ?? null) : null),
      collection_id: coll?.id || null,
      source: source || null,
      utm_source: (data.utmSource || "").toString().slice(0, 100) || utmFromReq(req)?.utm_source || null, // T-20261205-01: нет в форме — из cookie первого захода
      utm_medium: (data.utmMedium || "").toString().slice(0, 100) || utmFromReq(req)?.utm_medium || null,
      utm_campaign: (data.utmCampaign || "").toString().slice(0, 100) || utmFromReq(req)?.utm_campaign || null,
    };
    const { data: ins, error } = await supa.from("leads").insert(row).select("*").single();
    if (error || !ins) {
      console.error("lead save failed:", error?.message);
      return Response.json({ ok: false, error: "save_failed" }, { status: 500 });
    }

    // Уведомление. Его сбой не делает заявку «неотправленной» — она уже в базе.
    const res = await deliverLead(ins, listing);
    if (res.errors.length) console.error("lead notify:", res.errors.join("; "));

    // Заодно досылаем предыдущие недоставленные (кроме только что созданной — она уже обработана).
    // Ошибки здесь не должны влиять на ответ клиенту.
    try { await retryUndelivered(10); } catch (e) { console.error("lead retry:", e.message); }

    return Response.json({ ok: true, id: ins.id, notified: res.delivered > 0 });
  } catch (e) {
    console.error("lead:", e?.message);
    return Response.json({ ok: false, error: "server" }, { status: 500 });
  }
}
