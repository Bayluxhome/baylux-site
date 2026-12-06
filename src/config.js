// Публичные настройки сайта

// Абсолютный адрес сайта — для ссылок в сообщениях (Telegram, WhatsApp), подборок, OG.
// Одно место вместо «https://bayluxhome.com» строкой по коду: при смене домена меняется здесь.
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://bayluxhome.com").replace(/\/+$/, "");

// Аналитика. Задаются в переменных окружения хостинга; пока пусто — счётчики не грузятся.
// GA_ID — Measurement ID вида G-XXXXXXXXXX (Админ → Потоки данных → веб-поток).
// ВНИМАНИЕ: числовой Property ID (например 92593641) сюда НЕ подходит — он для API, не для тега.
export const GA_ID = process.env.NEXT_PUBLIC_GA_ID || "";
export const CLARITY_ID = process.env.NEXT_PUBLIC_CLARITY_ID || "";
// Meta (Facebook) Pixel — для рекламы в Meta (22.10.2026). ID публичный, его видно в коде любой страницы.
export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID || "1882083989620789";

// Раздел «Посуточно» (T-20261206-02, «да» Дмитрия 06.12): false — скрыт из меню, фильтров, главной, подвала,
// формы подачи и Tati; /posutochno-batumi|tbilisi и /catalog?deal=daily → 301 на долгосрочную аренду (middleware),
// из sitemap убраны; посуточные объявления в выдаче не показываются (data/source.js), из базы ничего не удаляется.
// Вернуть раздел: true в этой строке.
export const DAILY_ENABLED = false;

export const TG_BOT = "baylux_leads_bot"; // имя бота для входа через Telegram
export const TG_CONTACT = "bayluxhome"; // основной Telegram-контакт (владелец/агентство), без @ — фолбэк для объявлений без личного ника автора

// Единый номер компании: звонки (tel:), WhatsApp (wa.me), футер, «Контакты»,
// JSON-LD и контакт на объявлениях из таблицы (bulk-listing).
// До 14.09.2026 номеров было два — для звонков 706 07 03 05, для WhatsApp 599 20 07 96;
// решением руководства оставлен один — 599 20 07 96.
// Намеренно БЕЗ env: переменная NEXT_PUBLIC_PHONE больше не читается, иначе номер снова
// разъедется между кодом и хостингом. Менять номер — здесь, в одной строке.
export const PHONE = "995599200796";    // без +
export const WA_PHONE = PHONE;          // оставлен как отдельное имя: используется в коде страниц
export function fmtPhone(d) {
  const s = String(d || "").replace(/\D/g, "");
  const m = s.match(/^(995)(\d{3})(\d{2})(\d{2})(\d{2})$/); // 995 XXX XX XX XX
  return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]} ${m[5]}` : "+" + s;
}
export const PHONE_DISPLAY = fmtPhone(PHONE);   // +995 599 20 07 96
export const WA_DISPLAY = fmtPhone(WA_PHONE);   // тот же номер
export const telLink = "tel:+" + PHONE;
export function waLink(text) {
  const t = text || "Здравствуйте! Пишу с сайта Baylux по объекту.";
  return "https://wa.me/" + WA_PHONE + "?text=" + encodeURIComponent(t);
}

// Оператор персональных данных (юридическая идентификация). Пока физлицо — до регистрации ШПС.
// В публичном футере не показывается (там бренд), но остаётся в Политике конфиденциальности:
// сведения об операторе обязательны, убирать их без юридической проверки нельзя.
export const OPERATOR = {
  name: "Kologrivova Tatiana", // ФИО оператора-физлица (до регистрации ШПС)
  email: "bayluxhome@gmail.com",
  phone: PHONE_DISPLAY, // единый телефон компании
};

// Единый источник публичных контактов компании: страница «Контакты», футер, JSON-LD.
// Пустое значение = сведения не подтверждены, блок не показывается (заглушек в проде быть не должно).
// ⚠️ Подтвердить у учредителей: адрес офиса, корпоративная почта (сейчас — единственный подтверждённый gmail),
//    юридическое название после регистрации ШПС.
export const COMPANY = {
  publicName: "Baylux Home",
  legalName: "",              // после регистрации ШПС
  officeCity: "Батуми",       // ключ CITY_TR — локализуется через cityLabel
  officeAddress: "",          // точный адрес офиса — не подтверждён, не показываем
  officeMapUrl: "",           // ссылка на маршрут — только при подтверждённом адресе
  phone: PHONE,               // рабочий телефон (без +), tel: строится из него
  email: "bayluxhome@gmail.com", // корпоративная почта — подтвердить/заменить
  telegram: TG_CONTACT,       // username без @
  businessHours: "",          // не подтверждены — не показываем
};

// Версия и дата юр-документов (Privacy/Terms/Cookies/Rules)
export const DOC_VERSION = "1.1";
export const DOC_UPDATED = "18.11.2026";

// Главные администраторы сайта (по email сессии или Telegram-id).
// Имеют доступ к /admin: новости, удаление любых объявлений.
export const ADMIN_EMAILS = ["bayluxhome@gmail.com", "bayluxhome@yahoo.com"];
export const ADMIN_TG_IDS = []; // при необходимости добавить Telegram user id (число)

// Соцсети для футера. Пустую строку — иконка скрывается.
export const SOCIAL = {
  instagram: "https://www.instagram.com/baylux_home",
  facebook: "https://www.facebook.com/profile.php?id=61590347708938",
};

// Telegram-каналы недвижимости по регионам (username без @). Пустая строка — кнопка скрыта.
export const TG_CHANNELS = {
  batumi: "baylux_batumi",   // побережье/запад Грузии
  tbilisi: "baylux_tbilisi", // Тбилиси/восток
};
// Города восточной Грузии → тбилисский канал; остальные → батумский (та же логика, что у бота).
const TG_EAST = ["тбилиси", "рустави", "мцхета", "гори", "телави", "гудаури", "бакуриани", "боржоми", "сигнахи", "хашури", "марнеули", "ахалцихе"];
export function channelForCity(city) {
  const c = String(city || "").trim().toLowerCase();
  const key = TG_EAST.some((e) => c.includes(e)) ? "tbilisi" : "batumi";
  const username = TG_CHANNELS[key];
  return username ? { key, username, url: "https://t.me/" + username } : null;
}

// Mapbox public token — задаётся переменной окружения NEXT_PUBLIC_MAPBOX_TOKEN (Vercel + .env.local).
// В коде не храним: GitHub push protection блокирует токены Mapbox даже публичные.
export const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || "";

// «Объекты в управлении» и «Импорт сводки» скрыты из меню кабинета (решение Дмитрия 28.11.2026:
// управлением пока не занимаемся, до ~марта 2027). Код не удалён: разделы открываются из
// «Админка → Сервис» и по прямой ссылке /my/objects?tab=managed. Вернуть в меню — поставить true.
export const SHOW_MANAGED = false;
