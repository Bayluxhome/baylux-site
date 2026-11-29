// Справочник жилых комплексов и домов Батуми и побережья (T-20261129-04, этап 1.3): «в ЖК X», «рядом с ЖК X», «что за ЖК X».
// Источник каждой записи: OpenStreetMap через Nominatim (nominatim.openstreetmap.org), запрос 29.11.2026; в поле osm объект OSM
// (w = way, r = relation, n = node), по нему запись можно проверить: openstreetmap.org/way/<номер>. Данные © участники OpenStreetMap (ODbL).
// Из OSM взяты: точка, адрес, этажность (levels), год (year), застройщик или оператор (dev). Чего в OSM нет, здесь нет:
// бассейн, паркинг, охрана не заполнены (нет источника). Названия в запрос брались из наших объявлений (поле complex)
// и раздела «Новостройки»; ЖК, которых в OSM не нашлось (Domus, Axis, Blue Sky Tower, Intourist Residence, Your Space,
// Komuna Tower, Ande Tower, Next, Blox, Orexus, Bat Towers, Mega City, White Square и др.), в справочнике пока нет.
// note: что именно стоит в OSM, если это не жилой дом (гостиница, офис, стройка).
// Модуль без импортов: подключается чистым поиском (lib/chat/search.js) и тестом.

export const COMPLEXES = [
  { key: "orbi_beach_tower", name: "Orbi Beach Tower", ru: "Орби Бич Тауэр", lat: 41.63009, lng: 41.60220, osm: "w542589743", addr: "ул. Шерифа Химшиашвили, 57", levels: "42", syn: ["orbi beach", "орби бич", "ორბი ბიჩ"] },
  { key: "orbi_residence", name: "Orbi Residence", ru: "Орби Резиденс", lat: 41.63479, lng: 41.60728, osm: "w407550248", addr: "ул. Шерифа Химшиашвили, 2", levels: "27", year: 2013, syn: ["orbi residence", "орби резиденс", "ორბი რეზიდენს"] },
  { key: "orbi_sea_towers", name: "Orbi Sea Towers", ru: "Орби Си Тауэрс", lat: 41.63732, lng: 41.61028, osm: "w409871237", addr: "ул. Шерифа Химшиашвили, 15 (блоки A, B, G)", levels: "26-33", syn: ["orbi sea", "орби си тауэр", "орби си"] },
  { key: "black_sea_towers", name: "Black Sea Towers", ru: "Блэк Си Тауэрс", lat: 41.63691, lng: 41.62032, osm: "r14526593", addr: "пр. Жиули Шартава, 16", syn: ["black sea towers", "black sea tower", "блэк си тауэр", "блек си тауэр", "bst"] },
  { key: "calligraphy_towers", name: "Calligraphy Towers", ru: "Каллиграфи Тауэрс", lat: 41.63653, lng: 41.62128, osm: "w1090870479", addr: "пр. Жиули Шартава, 18", levels: "35", note: "в OSM отмечен как стройка", syn: ["calligraphy", "каллиграфи"] },
  { key: "dar_tower", name: "Dar Tower", ru: "Дар Тауэр", lat: 41.63927, lng: 41.61705, osm: "r20593311", addr: "пр. Жиули Шартава, 8", levels: "30", syn: ["dar tower", "дар тауэр"] },
  { key: "new_wave", name: "New Wave", ru: "Нью Вейв", lat: 41.63889, lng: 41.61769, osm: "n10159460515", addr: "пр. Жиули Шартава", levels: "4-18", note: "в OSM отмечен как гостиница", syn: ["new wave", "нью вейв", "нью вэйв", "новая волна"] },
  { key: "bagrationi_residence", name: "Bagrationi Residence", ru: "Багратиони Резиденс", lat: 41.63335, lng: 41.62239, osm: "w1117819420", addr: "ул. Петре Багратиони, 131а", levels: "32", year: 2021, syn: ["bagrationi residence", "багратиони резиденс"] },
  { key: "yalcin_star", name: "Yalcin Star Residence", ru: "Ялчин Стар Резиденс", lat: 41.63626, lng: 41.61325, osm: "w423943891", addr: "ул. Нико Пиросмани, 16а", levels: "36", syn: ["yalcin", "yalçin", "yalçın", "ялчин", "ялчын", "იალჩინ"] },
  { key: "real_palace", name: "Real Palace", ru: "Реал Палас", lat: 41.63484, lng: 41.61167, osm: "n4984276423", addr: "ул. Нико Пиросмани, 18", note: "в OSM отмечен как гостиница", syn: ["real palace", "реал палас"] },
  { key: "alliance_palace", name: "Alliance Palace", ru: "Альянс Палас", lat: 41.64177, lng: 41.61608, osm: "w531115626", addr: "ул. Шерифа Химшиашвили, 5", levels: "42", syn: ["alliance palace", "альянс палас", "алянс палас"] },
  { key: "alliance_privilege", name: "Alliance Privilege", ru: "Альянс Привилегия", lat: 41.64867, lng: 41.62372, osm: "w824796280", addr: "ул. Шота Руставели, 42", year: 2019, dev: "Alliance Group", syn: ["alliance privilege", "альянс привил", "алянс привил"] },
  { key: "alliance_centropolis", name: "Alliance Centropolis", ru: "Альянс Центрополис", lat: 41.64485, lng: 41.61829, osm: "w1300474351", addr: "ул. Шота Руставели, 52", note: "в OSM отмечен как стройка", syn: ["centropolis", "центрополис"] },
  { key: "magnolia", name: "Magnolia", ru: "Магнолия", lat: 41.64373, lng: 41.61608, osm: "r1385519", addr: "ул. Шерифа Химшиашвили, 4", levels: "13", year: 2011, syn: ["magnolia", "магнолия", "магнолии"] },
  { key: "subtropic_city", name: "Subtropic City", ru: "Сабтропик Сити", lat: 41.64414, lng: 41.61880, osm: "w296910237", addr: "ул. Шерифа Химшиашвили, 1", levels: "21", year: 2016, dev: "Gumbati Group", syn: ["subtropic", "сабтропик", "субтропик"] },
  { key: "porta_tower", name: "Porta Batumi Tower", ru: "Порта Батуми Тауэр", lat: 41.65439, lng: 41.63884, osm: "w429438140", addr: "ул. Эгнате Ниношвили, 2", syn: ["porta batumi", "porta tower", "порта батуми", "порта тауэр"] },
  { key: "nev_tower", name: "Nev Tower", ru: "Нев Тауэр", lat: 41.63141, lng: 41.60888, osm: "w839943101", addr: "ул. Ангиса, 20-22", levels: "17", year: 2021, syn: ["nev tower", "нев тауэр"] },
  { key: "white_sails", name: "White Sails", ru: "Уайт Сейлс (Белые паруса)", lat: 41.62366, lng: 41.59751, osm: "n13529039435", addr: "ул. Леха и Марии Качиньских, 5", note: "в OSM отмечен офис компании", syn: ["white sails", "уайт сейлс", "белые паруса", "белых парусах", "белых парусов"] },
  { key: "batumi_view", name: "Batumi View", ru: "Батуми Вью", lat: 41.62348, lng: 41.59354, osm: "w942543832", addr: "район Аэропорт", syn: ["batumi view", "батуми вью"] },
  // квартал ELT (область в data/districts.js, w1471779126): дома на ул. Реджеба Нижарадзе и ул. Адлиа
  { key: "sunrise", name: "Sunrise", ru: "Санрайз", lat: 41.62107, lng: 41.59165, osm: "w1097415314", addr: "ул. Реджеба Нижарадзе, 18 (квартал ELT)", levels: "16", syn: ["sunrise", "санрайз"] },
  { key: "sunset", name: "Sunset", ru: "Сансет", lat: 41.62064, lng: 41.59144, osm: "w1159297895", addr: "ул. Реджеба Нижарадзе, 20 (квартал ELT)", levels: "12", syn: ["sunset", "сансет"] },
  { key: "rainbow", name: "Rainbow", ru: "Рейнбоу", lat: 41.62046, lng: 41.59208, osm: "w1148678824", addr: "ул. Реджеба Нижарадзе, 6 (квартал ELT)", levels: "15", syn: ["rainbow", "рейнбоу", "рэйнбоу"] },
  { key: "marina_club", name: "Marina Club", ru: "Марина Клаб", lat: 41.62129, lng: 41.59118, osm: "w1193320053", addr: "ул. Адлиа (квартал ELT)", levels: "16", note: "в OSM отмечен как стройка", syn: ["marina club", "марина клаб"] },
  { key: "optima", name: "Optima Residence", ru: "Оптима Резиденс", lat: 41.61981, lng: 41.59319, osm: "w1471779127", addr: "ул. Адлиа", levels: "18", syn: ["optima", "оптима"] },
  // вне центра Батуми
  { key: "ambassadori_island", name: "Ambassadori Batumi Island", ru: "Амбассадори Батуми Айленд", lat: 41.65339, lng: 41.66737, osm: "w1249637902", addr: "посёлок Тамар", note: "в OSM отмечен как стройка", syn: ["ambassadori", "амбассадори"] },
  { key: "tropical_garden", name: "Tropical Garden", ru: "Тропикал Гарден", lat: 41.71487, lng: 41.72420, osm: "w1271441529", addr: "ул. Мезгваурта, Зелёный мыс (блоки A и B)", levels: "14 и 23", dev: "Miracle LTD", syn: ["tropical garden", "тропикал гарден"] },
  { key: "dreamland_oasis", name: "Dreamland Oasis", ru: "Дримленд Оазис", lat: 41.72035, lng: 41.72842, osm: "n7425129185", addr: "Чакви, ул. Тбилиси, 16", city: "Чакви", syn: ["dreamland", "дримленд", "дримлэнд"] },
  { key: "mgzavrebi_gonio", name: "Mgzavrebi Gonio", ru: "Мгзавреби Гонио", lat: 41.56415, lng: 41.56675, osm: "n5016187008", addr: "Гонио", city: "Гонио", levels: "7", note: "в OSM отмечен как гостиница", syn: ["mgzavrebi gonio", "gonio mgzavrebi", "мгзавреби гонио", "гонио мгзавреби"] },
  // Добавлен по прогону full1129b (№2073): Nominatim 29.11.2026. Ялчин уже был (yalcin_star), ему добавлены написания.
  { key: "gumbati_on_alley", name: "Gumbati on Alley", ru: "Гумбати он Элли", lat: 41.63265, lng: 41.62365, osm: "w1311875598", addr: "ул. Петра Багратиони, 128 (блоки A, B, C)", levels: "23", dev: "Gumbati Group", note: "Gumbati Group строит и другие дома; «Гумбати» без уточнения = этот ЖК, точное здание уточнить", syn: ["gumbati on alley", "gumbati", "гумбати", "გუმბათ"] },
];

const fold = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[’`ʼ]/g, "'").replace(/[«»"„“”]/g, " ").replace(/\s+/g, " ").trim();
const isLetter = (ch) => !!ch && /[a-zа-яა-ჿ0-9]/i.test(ch);

// ЖК в тексте: самое длинное совпадение; название должно начинаться с начала слова, короткое (до 7 знаков: bst, sunset,
// optima) ещё и кончаться на границе слова. Возвращает запись в виде ориентира (как в data/landmarks.js): точка, радиус,
// подписи «до ЖК …» на трёх языках и признак cx: true.
export function findComplex(text) {
  const s = fold(text);
  if (!s) return null;
  let best = null, bestLen = 0;
  for (const c of COMPLEXES) {
    for (const n of [fold(c.name), ...c.syn]) {
      if (n.length <= bestLen) continue;
      let i = s.indexOf(n);
      while (i >= 0) {
        if (!isLetter(s[i - 1]) && (n.length > 7 || !isLetter(s[i + n.length]))) { best = c; bestLen = n.length; break; }
        i = s.indexOf(n, i + 1);
      }
    }
  }
  if (!best) return null;
  return { ...best, cx: true, r: 300, en: best.name, ka: best.name, ru: "ЖК " + best.name, ru_to: "до ЖК " + best.name, en_to: "to " + best.name, ka_to: best.name + "-მდე" };
}
export const complexByKey = (key) => COMPLEXES.find((c) => c.key === key) || null;
