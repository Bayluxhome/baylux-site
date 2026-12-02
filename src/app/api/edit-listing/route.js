import { cookies } from "next/headers";
import { verifySession, owns, can, isResponsible } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { revalidateListings } from "@/lib/cache";
import { normDeal, normType, perFor } from "@/lib/classify";
import { assessCoords } from "@/lib/geo";
import { normCondition } from "@/lib/condition";
import { tgPhotoUrl } from "@/lib/tgPhoto";
import { cleanPhotoList, isOurPhotoUrl } from "@/lib/photoStore";
import { geocodeInCity } from "@/lib/geocode";
import { translateDescriptions } from "@/lib/translate";
import { translitAddress } from "@/lib/dict";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN = process.env.TELEGRAM_CHAT_ID;
const CHANNEL = process.env.TELEGRAM_CHANNEL || "";
const DEAL_RU = { sale: "Продажа", rent: "Аренда", daily: "Посуточно" };
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mapsLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

function tg(method, body) {
  return fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => null);
}
function fmtPrice(num, currency) {
  if (!num) return "—";
  return (currency === "GEL" ? "₾" : "$") + String(num).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
function gePhone(raw) {
  const s = String(raw || "").replace(/[^\d]/g, "");
  if (s.startsWith("995") && s.length === 12) return "+" + s;
  if (s.length === 9) return "+995" + s;
  return null;
}
function cleanTg(raw) {
  const m = String(raw || "").trim().match(/(?:t\.me\/|@)?([A-Za-z0-9_]{3,})/);
  return m ? m[1].replace(/[^A-Za-z0-9_]/g, "") : "";
}
function modButtons(id) {
  return { inline_keyboard: [
    [{ text: "✅ Опубликовать", callback_data: `ap:${id}` }, { text: "❌ Отклонить", callback_data: `rj:${id}` }],
    [{ text: "📍 Исправить гео", callback_data: `eg:${id}` }],
  ] };
}

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) return Response.json({ ok: false, error: "auth" }, { status: 401 });
  if (!supa) return Response.json({ ok: false }, { status: 500 });
  let b;
  try { b = await req.json(); } catch { return Response.json({ ok: false }); }
  if (!b.id) return Response.json({ ok: false, error: "id" }, { status: 400 });

  // Проверка владельца
  const { data: existing } = await supa.from("listings").select("id, tg_user_id, owner_email, tg_post_id, tg_channel, managed_by_baylux, responsible_tg, responsible_email, photos, facade_photo, about, lang, desc_ru, desc_en, desc_ka").eq("id", b.id).single();
  const canMod = can(session, "moderate"); // модерация: правки публикуются сразу
  const canMng = can(session, "managed");  // управление: поля managed/владелец/договор
  // Управлять этим объектом может: право managed ИЛИ ответственный сотрудник за него.
  const canManageThis = (canMng || isResponsible(session, existing)) && !!existing?.managed_by_baylux;
  const keepLive = canMod || canManageThis; // управленческие правки не уводят объект на модерацию
  // Редактировать может: владелец; модератор (любое); управляющий/ответственный (свой объект в управлении).
  if (!existing) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!owns(session, existing) && !canMod && !canManageThis) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  // Объект под управлением: владелец редактировать не может — только модератор/управляющий/ответственный.
  if (existing?.managed_by_baylux && !canMod && !canManageThis) return Response.json({ ok: false, error: "managed" }, { status: 403 });

  const phone = gePhone(b.contact);
  if (!phone) return Response.json({ ok: false, error: "phone" }, { status: 400 });

  // Старый пост в канале удаляем (из того канала, куда публиковали) — объявление снова на модерации
  const oldCh = existing.tg_channel || CHANNEL;
  if (!keepLive && oldCh && existing.tg_post_id) {
    for (const mid of String(existing.tg_post_id).split(",")) await tg("deleteMessage", { chat_id: oldCh, message_id: Number(mid) });
  }

  const deal = normDeal(b.deal);
  if (!deal) return Response.json({ ok: false, error: "deal" }, { status: 400 });
  const typeCanon = String(b.rooms).trim() === "0" ? "Студия" : normType(b.type);
  if (!typeCanon) return Response.json({ ok: false, error: "type" }, { status: 400 });
  const city = (b.city || "Батуми").toString().trim() || "Батуми";
  const currency = b.currency === "GEL" ? "GEL" : "USD";
  const priceNum = parseInt(String(b.price || "").replace(/[^\d]/g, ""), 10) || null;
  const amenities = Array.isArray(b.amenities) ? b.amenities.filter(Boolean).join(", ") : (b.amenities || "");
  let geo = assessCoords({ lat: b.lat, lng: b.lng, district: city });
  // T-20261202-01: точки нет, а адрес есть — ищем точку по адресу (как при подаче через Tati/CRM). Не нашли — без точки.
  if (!geo.ok && String(b.address || "").trim()) {
    try {
      const g = await Promise.race([geocodeInCity(translitAddress(String(b.address).trim(), "en"), city), new Promise((r) => setTimeout(() => r(null), 5000))]);
      if (g) geo = assessCoords({ lat: g.lat, lng: g.lng, district: city });
    } catch { /* без точки */ }
  }
  const hasGeo = geo.ok;
  const row = {
    status: keepLive ? "approved" : "pending",
    building_name: (b.address || "").trim() || (b.type ? `${b.type}, ${city}` : "Объект"),
    kind: /новострой/i.test(b.type || "") || (b.complex || "").trim() ? "complex" : "house",
    district: city,
    lat: hasGeo ? geo.lat : null, lng: hasGeo ? geo.lng : null,
    deal, type: typeCanon,
    rooms: parseInt(b.rooms, 10) || 0, area: parseInt(b.area, 10) || 0, bathrooms: parseInt(b.bathrooms, 10) || null,
    floor: (b.floor || "—").toString(), year: parseInt(b.year, 10) || null,
    complex: (b.complex || "").toString().trim(), amenities, no_commission: !!b.noCommission,
    ...(b.condition !== undefined ? { condition: normCondition(b.condition) } : {}), // состояние меняем, только если форма его прислала
    ...(canMng && b.managed !== undefined ? { managed_by_baylux: deal !== "sale" && !!b.managed } : {}), // 06.11: продажа не бывает «под управлением»
    // Назначение владельца (аккаунт) — управляющий или ответственный за объект.
    // T-20261202-01: админ (право managed) назначает владельца и у объекта не в управлении (раньше смена молча терялась).
    ...((canManageThis || canMng) && b.ownerEmail !== undefined ? { owner_email: b.ownerEmail || null, tg_user_id: b.ownerTg != null ? Number(b.ownerTg) : null } : {}),
    // Контакты реального владельца (имя, телефон, email) — управляющий или ответственный.
    ...(canManageThis && (b.ownerName !== undefined || b.ownerPhone !== undefined || b.ownerEmailC !== undefined) ? { owner_name: (b.ownerName || "").toString().trim() || null, owner_phone: (b.ownerPhone || "").toString().trim() || null, owner_contact_email: (b.ownerEmailC || "").toString().trim() || null } : {}),
    // Внутренний номер квартиры (для привязки XLS) — управляющий или ответственный.
    ...(canManageThis && b.internalNo !== undefined ? { internal_no: (b.internalNo || "").toString().trim() || null } : {}),
    // Договор с арендатором (ссылка) — управляющий или ответственный.
    ...(canManageThis && b.contractUrl !== undefined ? { contract_url: (/^https:\/\/[^\s"'<>]{4,500}$/.test(String(b.contractUrl || "").trim()) ? String(b.contractUrl).trim() : null) } : {}),
    // Ответственный сотрудник за объект — только админ.
    ...(canMng && b.responsibleEmail !== undefined ? { responsible_email: b.responsibleEmail || null, responsible_tg: b.responsibleTg != null ? Number(b.responsibleTg) : null } : {}),
    price: fmtPrice(priceNum, currency), currency, price_num: priceNum, per: perFor(deal),
    about: (b.about || "").toString(), photos: cleanPhotoList(b.photos, existing?.photos),
    facade_photo: isOurPhotoUrl(b.facade) || (typeof b.facade === "string" && b.facade && b.facade === existing?.facade_photo) ? b.facade : null,
    tg_username: cleanTg(b.tg) || session.username || "", contact: phone, phone,
    // T-20261201-01 п.10: правка сотрудника (объявление остаётся на сайте) не теряет пост в канале.
    ...(keepLive ? {} : { tg_post_id: null }),
  };
  // T-20261202-01: страница показывает desc_<язык>, форма правит about. Новый текст описания пишем в desc_<язык>,
  // остальные языки переводим сразу (правка без модерации) или при одобрении (перевод пустых desc_*).
  const dLang = ["ru", "en", "ka"].includes(existing.lang) ? existing.lang : "ru";
  const aboutNew = row.about.trim();
  if (aboutNew && (aboutNew !== String(existing.about || "").trim() || aboutNew !== String(existing["desc_" + dLang] || "").trim())) {
    for (const l of ["ru", "en", "ka"]) row["desc_" + l] = null;
    row["desc_" + dLang] = row.about;
    if (keepLive) { try { Object.assign(row, await translateDescriptions(row.about, dLang)); } catch { /* переведёт одобрение */ } }
  }
  const { error } = await supa.from("listings").update(row).eq("id", b.id);
  if (error) return Response.json({ ok: false });

  if (!canMod && ADMIN && TOKEN) {
    if (row.photos.length) await tg("sendMediaGroup", { chat_id: ADMIN, media: row.photos.map((u) => ({ type: "photo", media: tgPhotoUrl(u) })) });
    if (hasGeo) await tg("sendLocation", { chat_id: ADMIN, latitude: row.lat, longitude: row.lng });
    const geoLine = hasGeo ? `\n📍 <a href="${mapsLink(row.lat, row.lng)}">проверить точку</a>` : `\n⚠️ точка на карте НЕ указана`;
    const summary = `✏️ <b>Объявление отредактировано (с сайта) — повторная модерация</b>\n${DEAL_RU[deal]} · ${row.type}\n🏙 ${esc(city)}\n🏠 ${esc(row.building_name)}\n💰 ${esc(row.price)}\n📐 ${row.area} м² · 🛏 ${row.rooms} комн. · 🏢 ${esc(row.floor)}\n📷 ${row.photos.length} фото${geoLine}\n📞 ${phone}\n\n${esc(row.about)}`;
    await tg("sendMessage", { chat_id: ADMIN, text: summary, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: modButtons(b.id) });
  }
  revalidateListings();
  return Response.json({ ok: true, status: row.status });
}
