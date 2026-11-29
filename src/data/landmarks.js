// Справочник ориентиров Батуми и побережья (T-20261128-08): поиск «возле стадиона / Метро Сити» по расстоянию.
// Координаты: OpenStreetMap через Nominatim (nominatim.openstreetmap.org), запрос 29.11.2026; в поле osm —
// объект OSM (n = node, w = way, r = relation), по нему точку можно проверить: openstreetmap.org/way/<номер>.
// Данные © участники OpenStreetMap (ODbL). Ничего не придумано: чего в OSM не нашлось, в списке нет
// (квартал ELT: объекта в OSM нет; ищется как свободный адрес через геокодер).
// r — радиус по умолчанию в метрах (для протяжённых мест больше). town: это отдельный населённый пункт
// (в базе у объявлений свой город); area: протяжённое место, точка условная (середина).
// ru_to / en_to / ka_to — подпись «≈700 м до …» на языке клиента. syn — как место называют (нижний регистр).
// Модуль без импортов: подключается и чистым поиском (lib/chat/search.js), и тестом.

export const LANDMARKS = [
  { key: "stadium", lat: 41.63522, lng: 41.61917, r: 800, osm: "w738452361 Adjarabet Arena (leisure=stadium)",
    ru: "стадион Аджарабет Арена", en: "Adjarabet Arena stadium", ka: "აჭარაბეთ არენა",
    ru_to: "до стадиона", en_to: "to the stadium", ka_to: "სტადიონამდე",
    syn: ["аджарабет арен", "adjarabet arena", "batumi arena", "батуми арен", "стадион", "stadium", "stadyum", "სტადიონ", "აჭარაბეთ არენ"] },
  { key: "metro_city", lat: 41.62802, lng: 41.60241, r: 800, osm: "w1090820272 Metro City Forum (shop=mall), Lech and Maria Kaczynski St 1",
    ru: "Метро Сити", en: "Metro City", ka: "მეტრო სითი",
    ru_to: "до Метро Сити", en_to: "to Metro City", ka_to: "მეტრო სითიმდე",
    syn: ["метро сити", "метросити", "метро-сити", "metro city", "metrocity", "მეტრო სითი", "მეტროსითი", "მეტრო სიტი"] },
  { key: "batumi_mall", lat: 41.64359, lng: 41.61954, r: 800, osm: "n4398175400 Batumi Mall (shop=mall), Zurab Gorgiladze St 90",
    ru: "Батуми Молл", en: "Batumi Mall", ka: "ბათუმი მოლი",
    ru_to: "до Батуми Молла", en_to: "to Batumi Mall", ka_to: "ბათუმი მოლამდე",
    syn: ["батуми молл", "батуми мол", "batumi mall", "ბათუმი მოლ", "ბათუმ მოლ"] },
  { key: "grand_mall", lat: 41.63549, lng: 41.60802, r: 800, osm: "w1011060311 Grand Mall (shop=mall), Sherif Khimshiashvili St 29",
    ru: "Гранд Молл", en: "Grand Mall", ka: "გრანდ მოლი",
    ru_to: "до Гранд Молла", en_to: "to Grand Mall", ka_to: "გრანდ მოლამდე",
    syn: ["гранд молл", "гранд мол", "grand mall", "გრანდ მოლ"] },
  { key: "black_sea_mall", lat: 41.63741, lng: 41.61998, r: 800, osm: "w1292369015 Black Sea Mall (shop=mall)",
    ru: "Блэк Си Молл", en: "Black Sea Mall", ka: "ბლექ სი მოლი",
    ru_to: "до Блэк Си Молла", en_to: "to Black Sea Mall", ka_to: "ბლექ სი მოლამდე",
    syn: ["блэк си молл", "блек си молл", "блэк си мол", "black sea mall", "ბლექ სი მოლ"] },
  { key: "old_boulevard", lat: 41.65361, lng: 41.63454, r: 1000, area: true, osm: "n11034197892 Batumi Boulevard (information=board), Ninoshvili St",
    ru: "Старый бульвар", en: "Old Boulevard", ka: "ძველი ბულვარი",
    ru_to: "до Старого бульвара", en_to: "to the Old Boulevard", ka_to: "ძველ ბულვარამდე",
    syn: ["старый бульвар", "старого бульвара", "старом бульваре", "старому бульвару", "старым бульваром", "old boulevard", "old bulvar", "ძველი ბულვარ", "ძველ ბულვარ"] },
  { key: "new_boulevard", lat: 41.63361, lng: 41.60485, r: 1500, area: true, osm: "w93573233 Sherif Khimshiashvili Street (улица вдоль Нового бульвара, середина)",
    ru: "Новый бульвар", en: "New Boulevard", ka: "ახალი ბულვარი",
    ru_to: "до Нового бульвара", en_to: "to the New Boulevard", ka_to: "ახალ ბულვარამდე",
    syn: ["новый бульвар", "нового бульвара", "новом бульваре", "новому бульвару", "новым бульваром", "new boulevard", "ახალი ბულვარ", "ახალ ბულვარ"] },
  { key: "europe_square", lat: 41.65099, lng: 41.63607, r: 800, osm: "w96052551 Europe Square (highway=pedestrian)",
    ru: "площадь Европы", en: "Europe Square", ka: "ევროპის მოედანი",
    ru_to: "до площади Европы", en_to: "to Europe Square", ka_to: "ევროპის მოედნამდე",
    syn: ["площадь европы", "площади европы", "площадью европы", "europe square", "european square", "ევროპის მოედ"] },
  { key: "piazza", lat: 41.64959, lng: 41.64112, r: 800, osm: "w294880812 Batumi Piazza (highway=pedestrian)",
    ru: "Пьяцца", en: "Piazza", ka: "პიაცა",
    ru_to: "до Пьяццы", en_to: "to the Piazza", ka_to: "პიაცამდე",
    syn: ["пьяцц", "пьяца", "пиацц", "пиаца", "piazza", "პიაცა"] },
  { key: "alphabet_tower", lat: 41.65596, lng: 41.63935, r: 800, osm: "w405852444 Alphabetic Tower (man_made=tower)",
    ru: "Алфавитная башня", en: "Alphabet Tower", ka: "ანბანის კოშკი",
    ru_to: "до Алфавитной башни", en_to: "to the Alphabet Tower", ka_to: "ანბანის კოშკამდე",
    syn: ["алфавитн", "башня алфавит", "башни алфавит", "alphabet tower", "alphabetic tower", "ანბანის კოშკ"] },
  { key: "ali_nino", lat: 41.65558, lng: 41.64307, r: 800, osm: "n3583075496 Nino & Ali Statue (tourism=artwork)",
    ru: "скульптура Али и Нино", en: "Ali and Nino statue", ka: "ალი და ნინო",
    ru_to: "до скульптуры Али и Нино", en_to: "to the Ali and Nino statue", ka_to: "ალი და ნინოს ქანდაკებამდე",
    syn: ["али и нино", "ali and nino", "ali & nino", "ali nino", "ალი და ნინო"] },
  { key: "heroes_alley", lat: 41.63990, lng: 41.61540, r: 800, osm: "r17637123 Heroes' Alley (highway=pedestrian)",
    ru: "Аллея Героев", en: "Heroes' Alley", ka: "გმირთა ხეივანი",
    ru_to: "до Аллеи Героев", en_to: "to Heroes' Alley", ka_to: "გმირთა ხეივნამდე",
    syn: ["аллея героев", "аллеи героев", "аллее героев", "аллею героев", "аллеей героев", "heroes alley", "heroes' alley", "alley of heroes", "გმირთა ხეივ"] },
  { key: "ardagani", lat: 41.64144, lng: 41.61380, r: 800, osm: "r2337359 Ardagani Lake (natural=water)",
    ru: "озеро Ардагани", en: "Ardagani Lake", ka: "არდაგანის ტბა",
    ru_to: "до озера Ардагани", en_to: "to Ardagani Lake", ka_to: "არდაგანის ტბამდე",
    syn: ["ардаган", "ardagani", "танцующи", "поющи", "dancing fountain", "არდაგან"] },
  { key: "may6_park", lat: 41.64774, lng: 41.62919, r: 800, osm: "r3164797 6 May Park (leisure=park)",
    ru: "парк 6 Мая", en: "6 May Park", ka: "6 მაისის პარკი",
    ru_to: "до парка 6 Мая", en_to: "to 6 May Park", ka_to: "6 მაისის პარკამდე",
    syn: ["6 мая", "шестого мая", "6 may park", "6th of may", "may 6 park", "6 მაისის"] },
  { key: "dolphinarium", lat: 41.64772, lng: 41.62353, r: 800, osm: "w96046853 Batumi Dolphinarium (tourism=aquarium)",
    ru: "Дельфинарий", en: "Dolphinarium", ka: "დელფინარიუმი",
    ru_to: "до Дельфинария", en_to: "to the Dolphinarium", ka_to: "დელფინარიუმამდე",
    syn: ["дельфинари", "dolphinarium", "დელფინარიუმ"] },
  { key: "aquapark", lat: 41.63500, lng: 41.60579, r: 800, osm: "w130731065 Aquapark Batumi (leisure=water_park), Sherif Khimshiashvili St 24",
    ru: "Аквапарк", en: "Aquapark", ka: "აკვაპარკი",
    ru_to: "до Аквапарка", en_to: "to the Aquapark", ka_to: "აკვაპარკამდე",
    syn: ["аквапарк", "aquapark", "aqua park", "water park", "waterpark", "აკვაპარკ"] },
  { key: "university", lat: 41.64990, lng: 41.62749, r: 800, osm: "r17664149 Shota Rustaveli State University (amenity=university)",
    ru: "университет имени Шота Руставели", en: "Shota Rustaveli State University", ka: "შოთა რუსთაველის უნივერსიტეტი",
    ru_to: "до университета", en_to: "to the university", ka_to: "უნივერსიტეტამდე",
    syn: ["университет", "university", "უნივერსიტეტ", "бгу"] },
  { key: "sea_port", lat: 41.64941, lng: 41.65941, r: 1000, osm: "w96035137 Batumi Sea Port (landuse=industrial)",
    ru: "Морской порт", en: "Sea Port", ka: "საზღვაო პორტი",
    ru_to: "до Морского порта", en_to: "to the Sea Port", ka_to: "პორტამდე",
    syn: ["морской порт", "морского порта", "морским портом", "морвокзал", "порта", "порту", "портом", "sea port", "seaport", "batumi port", "პორტ", "ნავსადგურ"] },
  { key: "central_market", lat: 41.64379, lng: 41.65540, r: 800, osm: "w410953436 Central Market (amenity=marketplace)",
    ru: "Центральный рынок", en: "Central Market", ka: "ცენტრალური ბაზარი",
    ru_to: "до Центрального рынка", en_to: "to the Central Market", ka_to: "ცენტრალურ ბაზრამდე",
    syn: ["центральный рынок", "центрального рынка", "центральным рынком", "central market", "ცენტრალური ბაზ", "ცენტრალურ ბაზ"] },
  { key: "bus_station", lat: 41.64359, lng: 41.65050, r: 800, osm: "w87018794 Batumi Bus Terminal (amenity=bus_station)",
    ru: "автовокзал", en: "bus terminal", ka: "ავტოსადგური",
    ru_to: "до автовокзала", en_to: "to the bus terminal", ka_to: "ავტოსადგურამდე",
    syn: ["автовокзал", "автостанци", "bus terminal", "bus station", "ავტოსადგურ"] },
  { key: "railway", lat: 41.65841, lng: 41.67781, r: 1500, osm: "n6199471015 Batumi-Central (railway=station), новый ж/д вокзал",
    ru: "железнодорожный вокзал", en: "railway station", ka: "რკინიგზის სადგური",
    ru_to: "до ж/д вокзала", en_to: "to the railway station", ka_to: "რკინიგზის სადგურამდე",
    syn: ["ж/д вокзал", "жд вокзал", "железнодорожн", "вокзал", "railway station", "train station", "რკინიგზ"] },
  { key: "cable_car", lat: 41.63662, lng: 41.65088, r: 800, osm: "w247589783 Argo Cable Car (aerialway=gondola)",
    ru: "канатная дорога «Арго»", en: "Argo cable car", ka: "საბაგირო „არგო“",
    ru_to: "до канатной дороги «Арго»", en_to: "to the Argo cable car", ka_to: "საბაგირო „არგომდე“",
    syn: ["канатн", "канатка", "cable car", "საბაგირო"] },
  { key: "airport", lat: 41.60932, lng: 41.60119, r: 2000, osm: "w79600085 Batumi International Airport (aeroway=aerodrome)",
    ru: "аэропорт", en: "airport", ka: "აეროპორტი",
    ru_to: "до аэропорта", en_to: "to the airport", ka_to: "აეროპორტამდე",
    syn: ["аэропорт", "airport", "havaalan", "აეროპორტ"] },
  { key: "orbi_city", lat: 41.63890, lng: 41.61420, r: 800, osm: "w530879658 Orbi City, Khimshiashvili St",
    ru: "Орби Сити", en: "Orbi City", ka: "ორბი სითი",
    ru_to: "до Орби Сити", en_to: "to Orbi City", ka_to: "ორბი სითიმდე",
    syn: ["орби сити", "орбисити", "orbi city", "orbicity", "ორბი სითი", "ორბი სიტი"] },
  { key: "botanical", lat: 41.70139, lng: 41.71988, r: 2000, osm: "r3338326 Batumi Botanical Garden (leisure=garden)",
    ru: "Ботанический сад", en: "Botanical Garden", ka: "ბოტანიკური ბაღი",
    ru_to: "до Ботанического сада", en_to: "to the Botanical Garden", ka_to: "ბოტანიკურ ბაღამდე",
    syn: ["ботаническ", "ботсад", "botanical", "ბოტანიკურ"] },
  { key: "gonio_fortress", lat: 41.57326, lng: 41.57382, r: 1500, osm: "w89927781 Gonio Fortress (historic=castle)",
    ru: "Гонийская крепость", en: "Gonio Fortress", ka: "გონიოს ციხე",
    ru_to: "до Гонийской крепости", en_to: "to Gonio Fortress", ka_to: "გონიოს ციხემდე",
    syn: ["гонийск", "крепость гонио", "крепости гонио", "gonio fortress", "gonio castle", "გონიოს ციხ"] },
  // Населённые пункты: в базе у объявлений там свой город, поэтому «район Гонио» ищется по городу,
  // а «возле/рядом с Гонио» — по расстоянию от этой точки.
  // T-20261129-04: БНЗ (посёлок у нефтезавода). В OSM это квартал «Benze» точкой, без границ, внутри единицы «Тамар».
  { key: "benze", area: true, lat: 41.65824, lng: 41.68831, r: 1200, osm: "n12441390566 Benze (place=quarter), Tamari",
    ru: "БНЗ (Бензе)", en: "Benze (BNZ)", ka: "ბენზე",
    ru_to: "до БНЗ", en_to: "to Benze", ka_to: "ბენზემდე",
    syn: ["бнз", "бензе", "benze", "bnz", "ბენზე"] },
  { key: "makhinjauri", town: true, lat: 41.67736, lng: 41.69642, r: 2000, osm: "n900946776 Makhinjauri (railway=station), центр посёлка",
    ru: "Махинджаури", en: "Makhinjauri", ka: "მახინჯაური",
    ru_to: "до Махинджаури", en_to: "to Makhinjauri", ka_to: "მახინჯაურამდე",
    syn: ["махинджаури", "makhinjauri", "მახინჯაურ"] },
  { key: "gonio", town: true, lat: 41.56743, lng: 41.57068, r: 2000, osm: "w79594309 Gonio (place=quarter)",
    ru: "Гонио", en: "Gonio", ka: "გონიო",
    ru_to: "до Гонио", en_to: "to Gonio", ka_to: "გონიომდე",
    syn: ["гонио", "gonio", "გონიო"] },
  { key: "kvariati", town: true, lat: 41.54761, lng: 41.56376, r: 2000, osm: "r13527623 Kvariati (place=quarter)",
    ru: "Квариати", en: "Kvariati", ka: "კვარიათი",
    ru_to: "до Квариати", en_to: "to Kvariati", ka_to: "კვარიათამდე",
    syn: ["квариати", "kvariati", "კვარიათ"] },
  { key: "sarpi", town: true, lat: 41.52190, lng: 41.54892, r: 2000, osm: "r15615287 Sarpi (place=village)",
    ru: "Сарпи", en: "Sarpi", ka: "სარფი",
    ru_to: "до Сарпи", en_to: "to Sarpi", ka_to: "სარფამდე",
    syn: ["сарпи", "sarpi", "სარფ"] },
  { key: "chakvi", town: true, lat: 41.71870, lng: 41.73346, r: 2500, osm: "r15061261 Chakvi (boundary=administrative)",
    ru: "Чакви", en: "Chakvi", ka: "ჩაქვი",
    ru_to: "до Чакви", en_to: "to Chakvi", ka_to: "ჩაქვამდე",
    syn: ["чакви", "chakvi", "ჩაქვ"] },
  { key: "kobuleti", town: true, lat: 41.81136, lng: 41.77932, r: 2500, osm: "r13593738 Kobuleti (boundary=administrative), центр",
    ru: "центр Кобулети", en: "Kobuleti centre", ka: "ქობულეთის ცენტრი",
    ru_to: "до центра Кобулети", en_to: "to Kobuleti centre", ka_to: "ქობულეთის ცენტრამდე",
    syn: ["кобулети", "kobuleti", "ქობულეთ"] },
  // Мечеть (T-20261129-04, прогон full1129b №3044): Nominatim 29.11.2026. Главная мечеть города Орта Джаме; «возле мечети» без названия = она.
  { key: "orta_jame", lat: 41.64869, lng: 41.64377, r: 800, osm: "w322848695 Батумская центральная мечеть Орта Джаме (amenity=place_of_worship), ул. Чабуа Амиреджиби, 6",
    ru: "мечеть Орта Джаме", en: "Orta Jame Mosque", ka: "ორთა ჯამე",
    ru_to: "до мечети", en_to: "to the mosque", ka_to: "მეჩეთამდე",
    syn: ["мечет", "орта джаме", "ортаджаме", "джаме", "mosque", "orta jame", "ortajame", "camii", "მეჩეთ", "ორთა ჯამე"] },
];

const fold = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[’`ʼ]/g, "'").replace(/[«»"„“”]/g, " ").replace(/\s+/g, " ").trim();
const isLetter = (ch) => !!ch && /[a-zа-яა-ჿ0-9]/i.test(ch);

// Ориентир в тексте («возле стадиона», «near Metro City», «სტადიონთან ახლოს»): самое длинное совпадение,
// совпадение должно начинаться с начала слова («стадион», но не «мини-порта» внутри другого слова).
export function findLandmark(text) {
  const s = fold(text);
  if (!s) return null;
  let best = null, bestLen = 0;
  for (const lm of LANDMARKS) {
    for (const n of lm.syn) {
      if (n.length <= bestLen) continue;
      let i = s.indexOf(n);
      while (i >= 0) {
        if (!isLetter(s[i - 1])) { best = lm; bestLen = n.length; break; }
        i = s.indexOf(n, i + 1);
      }
    }
  }
  return best;
}

// Расстояние по прямой, метры.
export function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
