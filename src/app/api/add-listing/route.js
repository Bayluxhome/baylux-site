import { cookies } from "next/headers";
import { verifySession, can, isAdmin } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { normDeal, normType, perFor } from "@/lib/classify";
import { assessCoords } from "@/lib/geo";
import { normCondition, detectCondition } from "@/lib/condition";
import { moderationVerdict, publishApproved, reasonsText } from "@/lib/autoModeration";
import { tgPhotoUrl } from "@/lib/tgPhoto";
import { pushStaff, pushMsg } from "@/lib/push";
import { utmFromReq, recordUtm } from "@/lib/utmEvents";
import { cleanPhotoList, isOurPhotoUrl } from "@/lib/photoStore";
import { textVerdict } from "@/lib/contentCheck";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // 06.11 автопроверка фото; 24.11: LaoZhang до ~22 с

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN = process.env.TELEGRAM_CHAT_ID;
const DEAL_RU = { sale: "Продажа", rent: "Аренда", daily: "Посуточно" };
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mapsLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

function tg(method, body) {
  return fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
}
function normPrice(raw) {
  let s = (raw || "").trim();
  if (!s) return "—";
  s = s.replace(/\d{4,}/, (m) => m.replace(/\B(?=(\d{3})+(?!\d))/g, " "));
  if (!/[$₾€]|usd|gel|lari|лар|eur|евро/i.test(s)) s = "$" + s;
  return s.replace(/\$\s*\$+/g, "$");
}
// Цена числом + символ валюты → «$85 000» / «₾85 000»
function fmtPrice(num, currency) {
  if (!num) return null;
  const sym = currency === "GEL" ? "₾" : "$";
  return sym + String(num).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
// Грузинский номер: +995XXXXXXXXX, 995XXXXXXXXX или локальные 9 цифр. Иначе null.
function gePhone(raw) {
  const s = String(raw || "").replace(/[^\d]/g, "");
  if (s.startsWith("995") && s.length === 12) return "+" + s;
  if (s.length === 9) return "+995" + s;
  return null;
}
// Telegram-ник из «@username» или ссылки t.me/username
function cleanTg(raw) {
  const m = String(raw || "").trim().match(/(?:t\.me\/|@)?([A-Za-z0-9_]{3,})/);
  return m ? m[1].replace(/[^A-Za-z0-9_]/g, "") : "";
}
// Кнопки модерации — те же, что в боте (включая исправление гео и редактирование текста)
function modButtons(id) {
  return { inline_keyboard: [
    [{ text: "✅ Опубликовать", callback_data: `ap:${id}` }, { text: "❌ Отклонить", callback_data: `rj:${id}` }],
    [{ text: "📍 Исправить гео", callback_data: `eg:${id}` }, { text: "✏️ Редактировать текст", callback_data: `et:${id}` }],
  ] };
}

// T-20261201-01 п.9 (Дмитрий 01.12): защита от двойной подачи. Тот же владелец + тот же адрес + та же сделка
// за последние 24 ч (или updateId из чата Tati при той же сделке) = правка существующего объявления, а не новое.
const normAddr = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/\[тест\]/g, "").replace(/[^a-zа-я0-9ა-ჰ]+/g, "");
async function findRecentSame(session, row, updateId) {
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    let q = supa.from("listings").select("*").gte("created_at", since).in("status", ["approved", "pending"]).eq("deal", row.deal)
      .order("created_at", { ascending: false }).limit(20);
    q = session.id != null ? q.eq("tg_user_id", session.id) : q.eq("owner_email", session.email);
    const { data, error } = await q;
    if (error || !data) return null;
    const list = data.filter((r) => r.is_test !== true && !r.batch_id && !r.source_url);
    if (updateId) { const hit = list.find((r) => String(r.id) === String(updateId)); if (hit) return hit; }
    const key = normAddr(row.building_name);
    return key ? list.find((r) => normAddr(r.building_name) === key) || null : null;
  } catch (e) { console.error("same listing check:", e?.message); return null; }
}
async function mergeInto(prev, row, { canMod, lang }) {
  const photos = [...(Array.isArray(prev.photos) ? prev.photos : [])];
  for (const u of row.photos) if (!photos.includes(u) && photos.length < 15) photos.push(u);
  const hashes = [...new Set([...(Array.isArray(prev.photo_hashes) ? prev.photo_hashes : []), ...row.photo_hashes])].slice(0, 20);
  const amenities = [...new Set([prev.amenities, row.amenities].flatMap((s) => String(s || "").split(",")).map((s) => s.trim()).filter(Boolean))].join(", ");
  const about = String(row.about || "").trim() ? row.about : (prev.about || "");
  const upd = {
    building_name: row.building_name, district: row.district, type: row.type,
    kind: row.complex || prev.complex ? "complex" : row.kind,
    lat: row.lat ?? prev.lat ?? null, lng: row.lng ?? prev.lng ?? null,
    rooms: row.type === "Студия" ? 0 : (row.rooms || prev.rooms || 0), area: row.area || prev.area || 0,
    floor: row.floor && row.floor !== "—" ? row.floor : (prev.floor || "—"),
    complex: row.complex || prev.complex || "", condition: row.condition || prev.condition || null,
    seller_type: row.seller_type || prev.seller_type || null, no_commission: !!(row.no_commission || prev.no_commission),
    price: row.price || prev.price, price_num: row.price_num ?? prev.price_num, currency: row.currency, per: row.per,
    amenities, about, photos, photo_hashes: hashes, contact: row.contact, phone: row.phone,
  };
  if (about !== (prev.about || "")) { upd["desc_" + lang] = about; for (const l of ["ru", "en", "ka"]) if (l !== lang) upd["desc_" + l] = null; }
  if (upd.building_name !== prev.building_name) { upd["name_" + lang] = upd.building_name; for (const l of ["ru", "en", "ka"]) if (l !== lang) upd["name_" + l] = null; }
  if (row.phone_verified !== undefined) upd.phone_verified = row.phone_verified;
  let reasons = [], status = "approved";
  if (!canMod) {
    if (prev.status === "approved" && !row.photos.length) reasons = textVerdict(about, upd.building_name, upd.complex); // без новых фото: только текст
    else reasons = (await moderationVerdict({ ...prev, ...upd }, prev.id)).reasons;
    if (!(await moderationOk(reasons))) status = "pending";
  }
  const { error } = await supa.from("listings").update({ ...upd, status }).eq("id", prev.id);
  if (error) { console.error("merge listing:", error.message); return Response.json({ ok: false }); }
  if (status === "approved") { try { await publishApproved(prev.id); } catch (e) { console.error("merge publish:", e?.message); } }
  if (ADMIN && TOKEN) {
    const st = status === "approved" ? "✅ на сайте" : `⏳ на модерации${reasons.length ? " · " + esc(reasonsText(reasons)) : ""}`;
    const text = `✏️ <b>Объявление дополнено автором</b> (повторная подача той же квартиры за 24 ч, новое не создано)\n${DEAL_RU[prev.deal] || ""} · ${esc(upd.type)}\n🏠 ${esc(upd.building_name)}\n💰 ${esc(upd.price)}\n📷 ${photos.length} фото\nСтатус: ${st}\n🆔 ${prev.id}`;
    await tg("sendMessage", { chat_id: ADMIN, text, parse_mode: "HTML", disable_web_page_preview: true, ...(status === "pending" ? { reply_markup: modButtons(prev.id) } : {}) }).catch(() => {});
  }
  if (!canMod && status === "pending" && prev.status !== "pending") await pushStaff("moderate", pushMsg.moderation({ id: prev.id, building_name: upd.building_name, price: upd.price }));
  return Response.json({ ok: true, status, id: prev.id, updated: true, photos: photos.length });
}
const BLOCK_MERGE = new Set(["nsfw", "bad_text", "repeat", "foreign_wm", "dup_photo", "dup_fields", "ai_error"]);
async function moderationOk(reasons) { return !reasons.some((r) => BLOCK_MERGE.has(r)); }

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) return Response.json({ ok: false, error: "auth" }, { status: 401 });
  if (!supa) return Response.json({ ok: false }, { status: 500 });
  const canMod = can(session, "moderate"); // право модерации: публикуем сразу, без бота
  const canMng = can(session, "managed");  // право управления: можно ставить флаг managed
  let b;
  try { b = await req.json(); } catch { return Response.json({ ok: false }); }
  // Тестовое объявление со скрытой страницы /admin/tati-lab (T-20261128-06): только сотрудник.
  // Пишется с is_test=true и статусом pending, на сайт, в каталог и в каналы не попадает,
  // в Telegram-модерацию не уходит (там его мог бы опубликовать агент-модератор).
  const isTest = b.isTest === true && isAdmin(session);

  // 06.11: лимит объявлений в сутки (защита от спама). Новичок (<3 одобренных) — 5/сутки, остальные — 30/сутки.
  if (!canMod && !isTest && (session.id != null || session.email)) {
    try {
      const by = (q) => (session.id != null ? q.eq("tg_user_id", session.id) : q.eq("owner_email", session.email));
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const [{ count: today }, { count: approved }] = await Promise.all([
        by(supa.from("listings").select("id", { count: "exact", head: true }).gte("created_at", since)),
        by(supa.from("listings").select("id", { count: "exact", head: true }).eq("status", "approved")),
      ]);
      const limit = (approved || 0) >= 3 ? 30 : 5;
      if ((today || 0) >= limit) return Response.json({ ok: false, error: "limit" }, { status: 429 });
    } catch (e) { console.error("daily limit:", e?.message); }
  }

  // Только грузинские номера (+995) — синхронно с ботом
  const phone = gePhone(b.contact);
  if (!phone) return Response.json({ ok: false, error: "phone" }, { status: 400 });

  // Сделка и тип — только из канонического справочника; неизвестное значение = ошибка, а не «продажа»/«квартира».
  const deal = normDeal(b.deal);
  if (!deal) return Response.json({ ok: false, error: "deal" }, { status: 400 });
  const typeCanon = String(b.rooms).trim() === "0" ? "Студия" : normType(b.type);
  if (!typeCanon) return Response.json({ ok: false, error: "type" }, { status: 400 });
  const city = (b.city || "Батуми").toString().trim() || "Батуми";
  // Координаты: только валидные и в пределах города; иначе null (модератор поставит точку). Заглушек нет.
  const geo = assessCoords({ lat: b.lat, lng: b.lng, district: city });
  const hasGeo = geo.ok;
  const currency = b.currency === "GEL" ? "GEL" : "USD";
  const priceNum = parseInt(String(b.price || "").replace(/[^\d]/g, ""), 10) || null;
  const priceStr = fmtPrice(priceNum, currency) || normPrice(b.price);
  const amenities = Array.isArray(b.amenities) ? b.amenities.filter(Boolean).join(", ") : (b.amenities || "");
  const lang = ["ru", "en", "ka"].includes(b.lang) ? b.lang : "ru";
  const aboutText = (b.about || "").toString();
  const buildingName = (b.address || "").trim() || (b.type ? `${b.type}, ${city}` : "Объект");
  const row = {
    status: canMod ? "approved" : "pending", lang, ["desc_" + lang]: aboutText, ["name_" + lang]: buildingName,
    building_name: buildingName,
    kind: /новострой/i.test(b.type || "") || (b.complex || "").trim() ? "complex" : "house",
    district: city,
    lat: hasGeo ? geo.lat : null, lng: hasGeo ? geo.lng : null,
    deal, type: typeCanon,
    rooms: parseInt(b.rooms, 10) || 0, area: parseInt(b.area, 10) || 0,
    bathrooms: parseInt(b.bathrooms, 10) || null,
    floor: (b.floor || "—").toString(), year: parseInt(b.year, 10) || null,
    complex: (b.complex || "").toString().trim(), amenities, no_commission: !!b.noCommission,
    // Состояние (sql/050): выбор автора, иначе по тексту объявления (чёрный/белый/зелёный каркас, с ремонтом).
    condition: normCondition(b.condition) || detectCondition([b.address, b.complex, b.about, amenities].filter(Boolean).join(" ")),
    seller_type: b.sellerType === "owner" || b.sellerType === "agent" ? b.sellerType : null, // 06.11: собственник / агент
    // ВАЖНО: «под управлением Baylux» может выставить только админ. Заявка владельца (b.managed)
    // не доверяется напрямую — она показывается модератору в боте, флаг ставит админ при одобрении.
    managed_by_baylux: canMng && deal !== "sale" ? !!b.managed : false, // 06.11: управление — только аренда/посуточно
    price: priceStr, currency, price_num: priceNum, per: perFor(deal),
    about: (b.about || "").toString(), photos: cleanPhotoList(b.photos), photo_hashes: Array.isArray(b.photo_hashes) ? b.photo_hashes.filter((h) => typeof h === "string" && /^[A-Za-z0-9+/=_-]{8,128}$/.test(h)).slice(0, 10) : [], facade_photo: isOurPhotoUrl(b.facade) ? b.facade : null,
    tg_user_id: session.id ?? null, owner_email: session.email || null, tg_username: cleanTg(b.tg) || session.username || "", contact: phone, phone,
  };
  // Номер подтверждён в боте кнопкой «Поделиться номером» (sql/043): контакт совпал с site_users.phone_verified автора.
  // Колонку listings.phone_verified пишем, только если sql/043 выполнен (иначе вставка упала бы).
  let phoneVerified = false;
  if (session.id != null) {
    try {
      const { data: pv, error: pvErr } = await supa.from("site_users").select("phone_verified").eq("tg_user_id", Number(session.id)).maybeSingle();
      if (!pvErr) { phoneVerified = !!pv?.phone_verified && pv.phone_verified === phone; row.phone_verified = phoneVerified; }
    } catch (e) { console.error("phone_verified:", e?.message); }
  }
  // T-20261201-01 п.9: повторная подача той же квартиры за 24 ч = правка существующего объявления.
  if (!isTest && !b.managed && (session.id != null || session.email)) {
    const prev = await findRecentSame(session, row, b.updateId);
    if (prev) return mergeInto(prev, row, { canMod, lang });
  }
  // Автопубликация (20.10.2026): без подозрений на дубль/мусор — сразу на сайт; иначе — модератору.
  // Заявка «взять в управление Baylux» всегда идёт через модератора (флаг ставит админ).
  let verdict = { approve: false, reasons: [] };
  if (isTest) {
    row.status = "pending";
    row.is_test = true;
    row.building_name = "[ТЕСТ] " + row.building_name;
    row["name_" + lang] = row.building_name;
  } else if (!canMod) {
    verdict = await moderationVerdict(row);
    if (b.managed) verdict = { approve: false, reasons: [...verdict.reasons, "managed_request"] };
    row.status = verdict.approve ? "approved" : "pending";
  }
  const { data: ins, error } = await supa.from("listings").insert(row).select("id").single();
  if (error) {
    // Нет колонки is_test (sql/042 не выполнен): тест не создаём вовсе, чтобы он не оказался обычным объявлением.
    if (isTest && /is_test/i.test(error.message || "")) return Response.json({ ok: false, error: "need_sql" }, { status: 409 });
    return Response.json({ ok: false });
  }
  if (isTest) return Response.json({ ok: true, status: "pending", test: true, id: ins.id });
  // T-20261205-01: «объявление подано» в своей аналитике с метками первого захода (сотрудники не в счёте)
  if (!canMod) await recordUtm([{ kind: "listing", ref: ins.id, utm: utmFromReq(req) }]);
  if (session.id != null) await supa.from("users").upsert({ tg_user_id: session.id, phone, username: session.username || "" }, { onConflict: "tg_user_id" });
  // Одобренное (авто или сразу админом) — перевод + пост в канал. Раньше админские объявления в канал не уходили.
  if (row.status === "approved") await publishApproved(ins.id);

  if (!canMod && ADMIN && TOKEN) {
    if (row.photos.length) await tg("sendMediaGroup", { chat_id: ADMIN, media: row.photos.map((u) => ({ type: "photo", media: tgPhotoUrl(u) })) });
    if (hasGeo) await tg("sendLocation", { chat_id: ADMIN, latitude: row.lat, longitude: row.lng });
    const geoLine = hasGeo
      ? `\n📍 <a href="${mapsLink(row.lat, row.lng)}">проверить точку на карте</a> (откройте спутник)`
      : `\n⚠️ точка на карте НЕ указана`;
    // Блок «Связаться с автором» (создатель объявления) — отдельно от публичного контакта на сайте.
    const authorRows = [];
    let authorLine = "";
    const auName = session.name || session.username || session.email || (session.id != null ? String(session.id) : "");
    if (session.username) {
      authorRows.push([{ text: "💬 Связаться с автором", url: `https://t.me/${session.username}` }]);
      authorLine = `\n👤 Автор: ${esc(auName)} (@${esc(session.username)})`;
    } else if (session.id != null) {
      authorLine = `\n👤 Автор: ${esc(auName)} (Telegram id ${esc(session.id)})`;
    } else if (session.email) {
      // вход по email — телефон автора берём из профиля риелтора (как в bulk-listing)
      let authorPhone = null;
      try {
        const { data: rp } = await supa.from("realtors").select("phone").eq("email", session.email).maybeSingle();
        authorPhone = gePhone(rp?.phone);
      } catch (e) { console.error("author phone:", e?.message); }
      authorLine = `\n👤 Автор: ${esc(session.email)}${authorPhone ? ` · ${esc(authorPhone)}` : ""}`;
    }
    const mgmtReq = b.managed ? `\n🏠 <b>ЗАЯВКА: взять в управление Baylux</b> (при одобрении выставьте managed)` : "";
    const head = verdict.approve
      ? `🆕 <b>Новое объявление (с сайта) — ✅ опубликовано автоматически</b>\nПодозрений нет. Если что-то не так — «Отклонить».`
      : `🆕 <b>Новое объявление (с сайта) — на модерацию</b>${verdict.reasons.length ? `\n⚠️ Причина: ${esc(reasonsText(verdict.reasons.filter((r) => r !== "managed_request")) || "заявка на управление")}` : ""}`;
    const sellerLine = row.seller_type === "owner" ? "\n🟢 <b>СОБСТВЕННИК</b>" : row.seller_type === "agent" ? "\n🔵 Агент / риелтор" : "";
    const summary = `${head}${mgmtReq}${sellerLine}\n${DEAL_RU[deal]} · ${row.type}\n🏙 ${esc(city)}\n🏠 ${esc(row.building_name)}\n💰 ${esc(row.price)}\n📐 ${row.area} м² · 🛏 ${row.rooms} комн. · 🏢 ${esc(row.floor)}\n📷 ${row.photos.length} фото${geoLine}${authorLine}\n📞 ${phone}${phoneVerified ? " ✅ подтверждён" : ""}\n\n${esc(row.about)}`;
    const kb = verdict.approve
      ? { inline_keyboard: [[{ text: "❌ Снять с публикации", callback_data: `rj:${ins.id}` }], [{ text: "📍 Исправить гео", callback_data: `eg:${ins.id}` }, { text: "✏️ Редактировать текст", callback_data: `et:${ins.id}` }]] }
      : modButtons(ins.id);
    if (authorRows.length) kb.inline_keyboard = [...kb.inline_keyboard, ...authorRows];
    await tg("sendMessage", { chat_id: ADMIN, text: summary, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: kb });
  }
  // Приложение админки (T-20261129-06): новое объявление ждёт модерации → уведомление сотрудникам с правом «Модерация».
  if (!canMod && row.status === "pending") await pushStaff("moderate", pushMsg.moderation({ id: ins.id, building_name: row.building_name, price: row.price }));
  return Response.json({ ok: true, status: row.status, id: ins.id, photos: row.photos.length });
}
