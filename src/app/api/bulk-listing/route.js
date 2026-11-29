import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { verifySession, isAdmin, can } from "@/lib/session";
import { supa } from "@/lib/supabase";
import { OPERATOR } from "@/config";
import { cleanAddress, cleanDesc } from "@/data/sheet";
import { geocodeInCity } from "@/lib/geocode";
import { translitAddress } from "@/lib/dict";
import { normDeal, normType, perFor } from "@/lib/classify";
import { moderationVerdict, publishApproved, reasonsText } from "@/lib/autoModeration";
import { refineListing, aiFlagsText } from "@/lib/haikuListing";
import { tgPhotoUrl } from "@/lib/tgPhoto";
import { parserUploadsOn } from "@/lib/tier";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Запас времени: геокодинг больших пачек + автопубликация (перевод и пост в канал по каждому объекту).
export const maxDuration = 300;

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN = process.env.TELEGRAM_CHAT_ID;
const SITE = "https://bayluxhome.com";
// T-20261118-04: Haiku-доредакция строк перед вставкой. BULK_HAIKU=off|shadow|on (по умолчанию off).
// shadow — правки и флаги только в журнал Vercel и строкой в карточку модерации, данные не меняются;
// on — правки применяются, флаги ИИ отправляют объект на модерацию («спорное»).
// Только для небольших пачек (парсер шлёт по 1), чтобы не упереться в таймаут функции.
const HAIKU_MODE = ["shadow", "on"].includes(process.env.BULK_HAIKU) ? process.env.BULK_HAIKU : "off";
const HAIKU_MAX_ROWS = 20;
const DEAL_RU = { sale: "Продажа", rent: "Аренда", daily: "Посуточно" };
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");


const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
// При флуд-лимите Telegram (429) ждём retry_after и повторяем — иначе при больших пачках часть карточек теряется.
async function tg(method, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const j = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ ok: false }));
    if (j && j.ok === false && j.error_code === 429 && j.parameters?.retry_after) {
      await sleep((j.parameters.retry_after + 0.3) * 1000);
      continue;
    }
    return j;
  }
  return { ok: false };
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
// Номер агентства (один на все объявления из таблицы). Чужие телефоны не публикуем.
const AGENCY_PHONE = gePhone(OPERATOR.phone) || "+995599200796";
// Чистим описание: убираем ссылки, чужие @ник, призывы «в личку / в профиле», телефонные строки и пустые эмодзи-строки.
function cleanAbout(raw) {
  // Флаг u обязателен: без него класс [📞☎] ловит суррогатные половины других эмодзи.
  const drop = /(https?:\/\/|t\.me\/|www\.|@[a-z0-9_]{3,}|в\s*личк|в\s*описани|профил|канал|подбор|по\s*всем\s*вопрос|[📞☎])/iu;
  return String(raw || "")
    .replace(/ /g, " ")
    .split(/\r?\n/)
    .map((l) => l.replace(/#[\p{L}][^\s#]*/gu, "").trim())       // убрать буквенные хэштеги (#11 — номер дома — сохраняем)
    .filter((l) => l && /[\p{L}\p{N}]/u.test(l) && !drop.test(l)) // только строки с буквами/цифрами и без «мусора»
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function fmtPrice(num, currency) {
  if (!num) return null;
  const sym = currency === "GEL" ? "₾" : "$";
  return sym + String(num).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
function batchButtons(batchId) {
  return { inline_keyboard: [[
    { text: "✅ Одобрить пачку", callback_data: `bap:${batchId}` },
    { text: "❌ Отклонить пачку", callback_data: `brj:${batchId}` },
  ]] };
}
// Кнопки модерации одного объекта — те же, что в add-listing/route.js (callback ap/rj/eg/et обрабатывает tg/route.js).
function modButtons(id) {
  return { inline_keyboard: [
    [{ text: "✅ Опубликовать", callback_data: `ap:${id}` }, { text: "❌ Отклонить", callback_data: `rj:${id}` }],
    [{ text: "📍 Исправить гео", callback_data: `eg:${id}` }, { text: "✏️ Редактировать текст", callback_data: `et:${id}` }],
  ] };
}
// Не шлём карточки по одному, если объектов больше — только итоговую сводку пачки (защита от флуда).
const PER_OBJECT_LIMIT = 100;

export async function POST(req) {
  const session = verifySession(cookies().get("bx_session")?.value);
  if (!session) return Response.json({ ok: false, error: "auth" }, { status: 401 });
  if (!supa) return Response.json({ ok: false }, { status: 500 });
  let b;
  try { b = await req.json(); } catch { return Response.json({ ok: false }); }

  let rows = Array.isArray(b.rows) ? b.rows.slice(0, 500) : [];
  if (!rows.length) return Response.json({ ok: false, error: "empty" }, { status: 400 });
  // Отказ от парсинга (T-20261129-01, решение Дмитрия 29.11): строки загрузчика парсера (есть source_url) больше
  // не принимаем, включая партнёрские группы. Ответ 200 с ok, чтобы загрузчик на ноутбуке не падал и не повторял.
  // Вернуть приём: PARSER_UPLOADS=on в Vercel. Пачки из кабинета (Excel, без source_url) идут как раньше.
  if (!parserUploadsOn()) {
    const before = rows.length;
    rows = rows.filter((r) => !/^https?:\/\//i.test(String(r?.source_url || "").trim()));
    if (!rows.length) return Response.json({ ok: true, skipped: "parser_off", count: 0, dropped: before });
  }

  // Лимит для обычного пользователя: не больше 300 объявлений на модерацию за сутки.
  // Иначе любой залогинившийся мог одним запросом создать 500 объявлений и 100 сообщений
  // в Telegram модератору. Сотрудникам с правом модерации лимит не нужен (парсер идёт от админа).
  if (!can(session, "moderate")) {
    const dayAgo = new Date(Date.now() - 864e5).toISOString();
    let cq = supa.from("listings").select("id", { count: "exact", head: true }).gte("created_at", dayAgo);
    cq = session.id != null ? cq.eq("tg_user_id", session.id) : cq.eq("owner_email", session.email);
    const { count } = await cq;
    if ((count || 0) + rows.length > 300) return Response.json({ ok: false, error: "rate" }, { status: 429 });
  }

  // Телефон, который покажется на ВСЕХ объектах пачки — это номер ЗАГРУЖАЮЩЕГО (а не из строк таблицы).
  // Источник: профиль риелтора → users (Telegram) → для админа фолбэк на номер агентства.
  let uploaderPhone = null;
  try {
    const rq = session.id != null
      ? supa.from("realtors").select("phone").eq("tg_user_id", session.id)
      : supa.from("realtors").select("phone").eq("email", session.email);
    const { data: rp } = await rq.maybeSingle();
    uploaderPhone = gePhone(rp?.phone);
    if (!uploaderPhone && session.id != null) {
      const { data: up } = await supa.from("users").select("phone").eq("tg_user_id", session.id).maybeSingle();
      uploaderPhone = gePhone(up?.phone);
    }
  } catch (e) { console.error("uploader phone lookup:", e?.message); }
  if (!uploaderPhone && isAdmin(session)) uploaderPhone = AGENCY_PHONE;
  if (!uploaderPhone) return Response.json({ ok: false, error: "no_phone" }, { status: 400 });

  const batchId = randomUUID();
  const inserted = [];
  const errors = [];   // { id, reason }
  const geoFails = []; // локальные id с неточным гео

  // Предварительный ПАРАЛЛЕЛЬНЫЙ геокодинг (по 8 запросов за раз) — иначе 100 адресов
  // последовательно упёрлись бы в таймаут функции. Ключ = тот же запрос, что в цикле вставки.
  // Ключ = адрес + город; геокодер (lib/geocode) принимает точку только в радиусе города.
  const geoKey = (r) => {
    const a = cleanAddress(r.address);
    const c = (r.city || "Батуми").toString().trim() || "Батуми";
    return a ? `${a}|${c}` : null;
  };
  const uniqKeys = [...new Set(rows.map(geoKey).filter(Boolean))];
  const geoMap = new Map();
  const GEO_CONC = 8;
  for (let i = 0; i < uniqKeys.length; i += GEO_CONC) {
    const chunk = uniqKeys.slice(i, i + GEO_CONC);
    const res = await Promise.all(chunk.map((k) => { const [a, c] = k.split("|"); return geocodeInCity(translitAddress(a, "en"), c); }));
    chunk.forEach((k, j) => geoMap.set(k, res[j]));
  }

  for (let r of rows) {
    const refId = r.id != null ? String(r.id) : "?";
    let ai = null;
    if (HAIKU_MODE !== "off" && rows.length <= HAIKU_MAX_ROWS) {
      try {
        ai = await refineListing(r);
        console.log("bulk haiku", HAIKU_MODE, refId, JSON.stringify({ ok: ai.ok, fixes: Object.keys(ai.fixes || {}), flags: ai.flags, note: ai.note, error: ai.error }));
        if (ai.ok && HAIKU_MODE === "on") {
          const f = ai.fixes;
          r = { ...r,
            ...(f.about ? { about: f.about } : {}), ...(f.address ? { address: f.address } : {}),
            ...(f.rooms ? { rooms: f.rooms } : {}), ...(f.area ? { area: f.area } : {}), ...(f.floor ? { floor: f.floor } : {}),
            ...(f.price_num ? { price: String(f.price_num) } : {}), ...(f.currency ? { currency: f.currency } : {}) };
        }
      } catch (e) { console.error("bulk haiku:", e?.message); ai = null; }
    }
    const address = cleanAddress(r.address); // нормализуем адрес сразу при импорте
    if (!address) { errors.push({ id: refId, reason: "адрес" }); continue; }
    if (!(parseInt(String(r.price || "").replace(/[^\d]/g, ""), 10) || 0)) { errors.push({ id: refId, reason: "цена" }); continue; }

    // Сделка/тип — только канонические; неизвестное значение → в отчёт об ошибках, не «продажа»/«квартира».
    const deal = normDeal(r.deal);
    if (!deal) { errors.push({ id: refId, reason: `сделка: ${r.deal ?? "пусто"}` }); continue; }
    const typeCanon = normType(r.type);
    if (!typeCanon) { errors.push({ id: refId, reason: `тип: ${r.type ?? "пусто"}` }); continue; }
    const city = (r.city || "Батуми").toString().trim() || "Батуми";
    const currency = r.currency === "GEL" ? "GEL" : "USD";
    const priceNum = parseInt(String(r.price || "").replace(/[^\d]/g, ""), 10) || null;
    const lang = ["ru", "en", "ka"].includes(r.lang) ? r.lang : "ru";
    const amenities = Array.isArray(r.amenities) ? r.amenities.filter(Boolean).join(", ") : (r.amenities || "").toString();
    const buildingName = address || (r.type ? `${r.type}, ${city}` : "Объект");
    const about = cleanDesc(r.about); // чистим текст: ссылки, контакты, markdown [текст](url), скобки

    // Геокодинг из пред-рассчитанной карты. Не нашли в пределах города → координат нет (null, geo_ok=false):
    // объект остаётся в списке, на карту не ставится; раньше подставлялся центр города.
    const g = geoMap.get(`${address}|${city}`) || null;
    const geoOk = !!g;
    const pt = g || { lat: null, lng: null };
    if (!geoOk) geoFails.push(refId);

    const row = {
      status: "pending", batch_id: batchId, geo_ok: geoOk, // статус ниже решает автопроверка (moderationVerdict)
      lang, ["desc_" + lang]: about, ["name_" + lang]: buildingName,
      building_name: buildingName,
      kind: /новострой/i.test(r.type || "") || (r.complex || "").toString().trim() ? "complex" : "house",
      district: city, lat: pt.lat, lng: pt.lng,
      deal, type: typeCanon,
      rooms: parseInt(r.rooms, 10) || 0, area: parseInt(r.area, 10) || 0,
      bathrooms: parseInt(r.bathrooms, 10) || null,
      floor: (r.floor || "—").toString(), year: parseInt(r.year, 10) || null,
      complex: (r.complex || "").toString().trim(), amenities, no_commission: !!r.no_commission,
      price: fmtPrice(priceNum, currency), currency, price_num: priceNum,
      per: perFor(deal),
      about,
      photos: Array.isArray(r.photos) ? r.photos.filter((u) => typeof u === "string" && u.length <= 600 && /^https:\/\/[^\s"'<>]+$/.test(u)).slice(0, 10) : [],
      photo_hashes: Array.isArray(r.photo_hashes) ? r.photo_hashes.slice(0, 10) : [],
      tg_user_id: session.id ?? null, owner_email: session.email || null,
      // Публикуем номер загрузившего на всех объектах; чужой телефон/Telegram из таблицы не показываем.
      tg_username: "", contact: uploaderPhone, phone: uploaderPhone,
      // СЛУЖЕБНЫЕ поля: реальный контакт собственника/риелтора из файла парсинга.
      // На сайте не публикуются — видны только админам и ответственным в кабинете.
      // source_ref хранит ID строки файла, чтобы позже сверять выгрузку с объявлениями.
      source_ref: refId !== "?" ? refId : null,
      owner_name: (r.owner_name || "").toString().trim().slice(0, 120) || null,
      owner_phone: (r.owner_phone || "").toString().trim().slice(0, 60) || null,
      owner_tg_username: (r.owner_tg_username || "").toString().trim().replace(/^@/, "").slice(0, 60) || null,
      // Ссылка на исходный пост — только http(s), чтобы в служебный блок не попал мусор.
      source_url: /^https?:\/\//i.test(String(r.source_url || "")) ? String(r.source_url).trim().slice(0, 500) : null,
    };
    // Автопубликация (20.10.2026): строка без подозрений (дубль по фото/полям, нет фото, мусорная цена)
    // публикуется сразу; с подозрением — остаётся на модерации, как раньше было для всей пачки.
    const verdict = await moderationVerdict(row);
    if (HAIKU_MODE === "on" && ai?.ok && ai.flags.length) { verdict.reasons.push(...ai.flags.map((f) => "ИИ: " + aiFlagsText([f]))); verdict.approve = false; }
    row.status = verdict.approve ? "approved" : "pending";
    const { data: ins, error } = await supa.from("listings").insert(row).select("id").single();
    if (error) { errors.push({ id: refId, reason: "БД" }); continue; }
    // Храним весь row — он нужен для подробной карточки модерации каждого объекта.
    inserted.push({ dbId: ins.id, refId, deal, type: row.type, city, price: row.price, geoOk, row, auto: verdict.approve, reasons: verdict.reasons, ai });
  }

  // Опубликованные автоматически — перевод, пост в канал, сброс кэша (как при одобрении в боте).
  for (const x of inserted) if (x.auto) { try { await publishApproved(x.dbId); } catch (e) { console.error("auto publish:", e?.message); } }
  const autoCount = inserted.filter((x) => x.auto).length;
  const pendingList = inserted.filter((x) => !x.auto);

  // Модерация. Небольшую пачку (≤ PER_OBJECT_LIMIT) шлём по объектам — отдельной
  // карточкой с фото и кнопками ✅/❌/📍 (callback ap/rj/eg), чтобы одобрять по одному.
  // В конце — всегда итоговое сообщение пачки с кнопками «одобрить/отклонить всю пачку».
  if (ADMIN && TOKEN && inserted.length) {
    // Блок «Связаться с автором» (тот, кто загрузил пачку) — отдельно от публичного контакта на сайте.
    const authorRows = [];
    let authorLine = "";
    const auName = session.name || session.username || session.email || (session.id != null ? String(session.id) : "");
    if (session.username) {
      authorRows.push([{ text: "💬 Связаться с автором", url: `https://t.me/${session.username}` }]);
      authorLine = `\n👤 Автор: ${esc(auName)} (@${esc(session.username)})`;
    } else if (session.id != null) {
      authorLine = `\n👤 Автор: ${esc(auName)} (Telegram id ${esc(session.id)})`;
    } else if (session.email) {
      authorLine = `\n👤 Автор: ${esc(session.email)}${uploaderPhone ? ` · ${esc(uploaderPhone)}` : ""}`;
    }
    const withAuthor = (kb) => (authorRows.length ? { inline_keyboard: [...kb.inline_keyboard, ...authorRows] } : kb);

    // Сначала — итоговая сводка с кнопкой «Одобрить/Отклонить всю пачку». Приходит ПЕРВОЙ,
    // чтобы даже при большой пачке у CEO сразу была кнопка одобрения, до карточек по одному.
    // В сводке — только то, что ждёт модерации (с причиной); опубликованные автоматически — числом.
    const lines = pendingList.slice(0, 40).map((x) =>
      `${x.geoOk ? "•" : "⚠️"} #${esc(x.refId)} ${DEAL_RU[x.deal]} · ${esc(x.type)} · ${esc(x.city)} · ${esc(x.price)} — ${esc(reasonsText(x.reasons))}`).join("\n");
    const more = pendingList.length > 40 ? `\n…и ещё ${pendingList.length - 40}` : "";
    const warn = geoFails.length ? `\n⚠️ Неточное гео (центр города): ${geoFails.length} шт. — проверьте на карте в /admin.` : "";
    const skipped = errors.length ? `\n⏭ Пропущено строк: ${errors.length} (${errors.slice(0, 8).map((e) => `#${esc(e.id)}:${e.reason}`).join(", ")}).` : "";
    const note = inserted.length > PER_OBJECT_LIMIT ? `\nℹ️ Объектов больше ${PER_OBJECT_LIMIT} — карточки по одному не слались; разбирайте в админке или одобрите всю пачку.` : "";
    const summaryText =
      `📦 <b>Массовая загрузка</b>${authorLine}\n` +
      `📋 Объектов в пачке: <b>${inserted.length}</b> · ✅ опубликовано автоматически: <b>${autoCount}</b> · 🕓 на модерации: <b>${pendingList.length}</b>${warn}${skipped}${note}\n\n` +
      (pendingList.length ? `На модерации (причина):\n${lines}${more}\n\n` : "Подозрений нет — всё опубликовано.\n\n") +
      `🔗 <a href="${SITE}/admin">Разобрать в админке</a>`;
    await tg("sendMessage", { chat_id: ADMIN, text: summaryText, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: withAuthor(batchButtons(batchId)) });

    // Затем — подробные карточки по одному (если объектов ≤ PER_OBJECT_LIMIT).
    if (pendingList.length <= PER_OBJECT_LIMIT) {
      for (const x of pendingList) {
        const row = x.row;
        // У медиагруппы кнопок не бывает — фото отдельно, кнопки на тексте после неё.
        if (row.photos.length) {
          await tg("sendMediaGroup", { chat_id: ADMIN, media: row.photos.map((u) => ({ type: "photo", media: tgPhotoUrl(u) })) });
        }
        // Дубль по фото: совпадение хотя бы одного хэша с другим объектом этой пачки ИЛИ с любым в БД.
        const hashes = Array.isArray(row.photo_hashes) ? row.photo_hashes.filter(Boolean) : [];
        let dupNote = "";
        if (hashes.length) {
          const inBatch = inserted.find((y) => y !== x && Array.isArray(y.row.photo_hashes) && y.row.photo_hashes.some((h) => hashes.includes(h)));
          let inDb = null;
          // Запрос дублей в БД делаем только для небольших пачек (он медленный); в больших — лишь проверка внутри пачки.
          if (!inBatch && inserted.length <= 30) {
            try {
              const { data: dups } = await supa.from("listings").select("id").overlaps("photo_hashes", hashes).neq("id", x.dbId).limit(1);
              inDb = dups && dups[0] ? dups[0] : null;
            } catch (e) { console.error("dup check:", e?.message); }
          }
          if (inBatch || inDb) {
            const ref = inBatch ? `#${esc(inBatch.refId)}` : `#${esc(inDb.id)}`;
            dupNote = `\n⚠️ Возможный дубль — совпадают фото (объект ${ref})`;
          }
        }
        const geoLine = (x.geoOk ? "" : `\n⚠️ гео неточное (центр города)`) +
          (x.ai ? `\n🤖 Haiku${HAIKU_MODE === "shadow" ? " (тень)" : ""}: ${x.ai.ok ? `правки: ${Object.keys(x.ai.fixes).join(", ") || "нет"}; флаги: ${esc(aiFlagsText(x.ai.flags)) || "нет"}` : "ошибка"}` : "");
        const card =
          `🆕 <b>Объект Bayluxhome #${esc(x.refId)}</b>\n` +
          `${DEAL_RU[row.deal]} · ${esc(row.type)}\n` +
          `🏙 ${esc(row.district)}\n🏠 ${esc(row.building_name)}\n` +
          `💰 ${esc(row.price)}\n📐 ${row.area} м² · 🛏 ${row.rooms} комн. · 🏢 ${esc(row.floor)}\n` +
          `📷 ${row.photos.length} фото\n📞 ${esc(row.contact)}${geoLine}${dupNote}${authorLine}` +
          (row.about ? `\n\n${esc(row.about)}` : "");
        await tg("sendMessage", { chat_id: ADMIN, text: card, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: withAuthor(modButtons(x.dbId)) });
        await sleep(120); // троттлинг между объектами, чтобы не упереться во флуд-лимит Telegram
      }
    }
  }

  return Response.json({ ok: true, batchId, count: inserted.length, geoFails, errors });
}
     