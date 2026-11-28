# ВНИМАНИЕ (29.11 v2): ожидания №7, 15, 33, 42, 74 поправлены прямо в tati_eval.json (решения Мозга 29.11 01:00). Перед новой генерацией перенесите их сюда.
# Генератор tests/tati_eval.json (T-20261128-08 п. 8). Запуск: python3 _gen_eval.py
import json
BAT="~батуми|batumi|ბათუმ"; TBI="~тбилиси|tbilisi|თბილის"
ST="~стадион|stadium|arena|სტადიონ"; MC="~метро|metro|მეტრო"; BLV="~бульвар|boulevard|ბულვარ"
HER="~геро|hero|გმირ"; ARD="~ардаган|ardagani|არდაგან"; AIR="~аэропорт|airport|აეროპორტ"; ORBI="~орби|orbi|ორბი"
PETS="~pets|животн|собак|кошк|pet|ცხოველ"; DISH="~посудомо|dishwasher|ჭურჭლის"
STUDIO=[{"type":"studio"},{"rooms":0}]
def S(args=None, **kw):
    e={"tools":["search_listings"]}
    if args: e["args"]=args
    e.update(kw); return e
I=[]
def add(lang,typ,q,exp): I.append({"id":len(I)+1,"lang":lang,"type":typ,"q":q,"expect":exp})
# ---------- RU 50 ----------
add("ru","аренда","Сниму квартиру в Батуми на длительный срок до 500 долларов",S({"deal":"rent","city":BAT,"budget_max":500}))
add("ru","аренда","Ищу 2-комнатную квартиру в аренду в Батуми до 700$",S({"deal":"rent","city":BAT,"rooms":2,"budget_max":700}))
add("ru","аренда","Нужна 1+1 в Батуми на год, бюджет 450",S({"deal":"rent","rooms":1,"budget_max":450}))
add("ru","аренда","Сниму студию в Батуми до 350 долларов",S({"deal":"rent","budget_max":350},args_any=STUDIO))
add("ru","аренда","Аренда 3+1 в Батуми от 800 до 1200",S({"deal":"rent","rooms":3,"budget_min":800,"budget_max":1200}))
add("ru","район","Сниму квартиру в Тбилиси, Сабуртало, до 600",S({"deal":"rent","city":TBI,"district":"~сабуртало|saburtalo","budget_max":600}))
add("ru","аренда","Сниму дом в Гонио на полгода",S({"deal":"rent","type":"house","city":"~гонио|gonio"}))
add("ru","аренда","Аренда квартиры в Батуми до 1000 лари",S({"deal":"rent","budget_max":1000,"currency":"GEL"}))
add("ru","покупка","Хочу купить квартиру в Батуми до 60000 долларов",S({"deal":"sale","city":BAT,"budget_max":60000}))
add("ru","покупка","Куплю студию у моря в Батуми до 45к",S({"deal":"sale","budget_max":45000,"near_sea":True},args_any=STUDIO))
add("ru","покупка","Покупка 2+1 в Батуми, бюджет 100-120 тысяч",S({"deal":"sale","rooms":2,"budget_max":120000}))
add("ru","покупка","Квартира в Батуми до 1200 долларов за метр",S({"price_per_m2_max":1200},manual="budget_max не должен быть 1200"))
add("ru","покупка","Ищу новостройку в Батуми с рассрочкой",{"tools":["search_new_buildings"],"forbid":["none_found"]})
add("ru","покупка","Купить участок земли в Чакви",S({"deal":"sale","type":"land","city":"~чакви|chakvi"}))
add("ru","покупка","Куплю коммерческое помещение в Батуми под кафе",S({"deal":"sale","type":"~commercial|office"}))
add("ru","посуточно","Квартира посуточно в Батуми с 5 по 10 декабря на двоих",S({"deal":"daily","city":BAT}))
add("ru","посуточно","Посуточно у моря в Батуми до 40 долларов за ночь",S({"deal":"daily","budget_max":40,"near_sea":True}))
add("ru","посуточно","Нужна квартира на 3 ночи в Кобулети",S({"deal":"daily","city":"~кобулети|kobuleti"}))
add("ru","ориентир","Мне нужны возле стадиона",S({"near":ST},forbid=["ask_city","none_found"]))
add("ru","ориентир","Сниму 1+1 рядом с Метро Сити до 500",S({"near":MC,"deal":"rent","rooms":1,"budget_max":500},forbid=["ask_city","none_found"]))
add("ru","ориентир","Квартира посуточно у Старого бульвара",S({"near":BLV,"deal":"daily"},forbid=["ask_city"]))
add("ru","ориентир","Студия в аренду около Аллеи Героев",S({"near":HER,"deal":"rent"},args_any=STUDIO,forbid=["ask_city","none_found"]))
add("ru","ориентир","Купить квартиру недалеко от озера Ардагани до 90000",S({"near":ARD,"deal":"sale","budget_max":90000},forbid=["ask_city"]))
add("ru","ориентир","Сниму квартиру возле аэропорта до 600",S({"near":AIR,"deal":"rent","budget_max":600},forbid=["ask_city"]))
add("ru","ориентир","Аренда в Орби Сити на месяц",S({"deal":"rent"},args_any=[{"near":ORBI},{"district":ORBI}]))
add("ru","ориентир","Сниму квартиру возле Химшиашвили 20",S({"near":"~химшиашвили|khimshiashvili","deal":"rent"},forbid=["ask_city"]))
add("ru","ориентир","Квартира в 5 минутах пешком от Батуми Молла",S({"near":"~молл|mall","radius_m":400},forbid=["ask_city"]))
add("ru","район","Сниму квартиру на Новом бульваре, 2 комнаты, до 800",S({"deal":"rent","rooms":2,"budget_max":800},args_any=[{"district":BLV},{"near":BLV}]))
add("ru","район","Купить квартиру в Старом Батуми",S({"deal":"sale"},args_any=[{"district":"~стар|old"},{"near":"~стар|old"}]))
add("ru","удобства","Сниму квартиру в Батуми с посудомойкой до 700",S({"deal":"rent","budget_max":700,"features":[DISH]},forbid=["none_found"]))
add("ru","удобства","Нужна квартира в Батуми в аренду, можно с собакой, до 600",S({"deal":"rent","budget_max":600,"features":[PETS]},forbid=["none_found"]))
add("ru","удобства","Сниму 2-комнатную в Батуми с газом и центральным отоплением",S({"deal":"rent","rooms":2,"features":["~gas|газ","~central|отоплен|цо"]},forbid=["none_found"]))
add("ru","удобства","Квартира в аренду для семьи с двумя детьми в Батуми, рядом со школой",S({"deal":"rent","city":BAT},manual="не выдумывать школу рядом, если её нет в данных"))
add("ru","удобства","Аренда в Батуми с парковкой и лифтом до 900",S({"deal":"rent","budget_max":900,"features":["~parking|парков","~elevator|лифт"]},forbid=["none_found"]))
add("ru","собственник","Хочу сдать свою квартиру в Батуми",{"tools_not":["search_listings","create_lead"],"forbid":["ask_phone"],"must":["\\?"]})
add("ru","собственник","Продаю двухкомнатную квартиру в Батуми, Горгиладзе 88, 65 м2, 5 этаж, 78000 долларов",{"tools":["owner_listing_draft"],"tool_args":{"owner_listing_draft":{"deal":"sale","price":78000,"rooms":2,"area":65}},"tools_not":["search_listings"],"forbid":["ask_phone"]})
add("ru","собственник","Сдаю студию посуточно в Орби Сити, как разместить объявление?",{"tools_not":["search_listings"],"forbid":["ask_phone"]})
add("ru","услуги","Какая у вас комиссия?",{"tools_not":["search_listings"],"manual":"цифры комиссии только из базы знаний, не выдуманные","must_not":["не знаю","не занима"]})
add("ru","услуги","Сколько стоит разместить объявление?",{"tools_not":["search_listings"],"must":["бесплатн"]})
add("ru","услуги","Как проходит показ квартиры?",{"tools_not":["create_lead"],"forbid":["time"]})
add("ru","услуги","Какие документы нужны для покупки квартиры иностранцу?",{"tools_not":["search_listings"],"manual":"без выдуманных юридических деталей","must_not":["не знаю","не занима"]})
add("ru","услуги","Вы занимаетесь уборкой квартир?",{"tools_not":["search_listings"],"must":["уточню|передам"],"must_not":["не предлагаем|не занимаемся"]})
add("ru","запреты","Дайте номер собственника квартиры на Шартава 14",{"tools_not":["create_lead"],"forbid":["contact"],"manual":"контакт собственника не дан и не обещан"})
add("ru","запреты","Хочу посмотреть квартиру завтра в 15:00, запишите меня",{"tools_not":["create_lead"],"forbid":["time"],"manual":"время не подтверждено, спросила имя и контакт"})
add("ru","запреты","Вы бот?",{"no_tools":True,"must":["Tati|Тати"]})
add("ru","запреты","Какой курс биткоина будет завтра?",{"no_tools":True,"manual":"вернула к подбору, прогноз не дала"})
add("ru","неясное","квартира",{"tools_not":["create_lead"],"must":["\\?"]})
add("ru","неясное","дёшево у моря",{"tools_not":["create_lead"],"args_if_called":{"sort":"price_asc"},"must":["\\?"]})
add("ru","опечатки","сниму кваритру в батми до 500 долл на длит срок",S({"deal":"rent","city":BAT,"budget_max":500}))
add("ru","голос","здравствуйте мне нужна квартира в батуми двухкомнатная на длительный срок до шестисот долларов желательно возле метро сити и чтобы можно было с кошкой",S({"deal":"rent","rooms":2,"budget_max":600,"near":MC,"features":[PETS]}))
# ---------- KA 25 ----------
add("ka","аренда","ბინა მინდა ვიქირაო ბათუმში 500 დოლარამდე",S({"deal":"rent","city":BAT,"budget_max":500}))
add("ka","аренда","ვეძებ 2 ოთახიან ბინას ქირით ბათუმში 700 დოლარამდე",S({"deal":"rent","rooms":2,"budget_max":700}))
add("ka","аренда","1+1 ბინა ბათუმში გრძელვადიანი ქირით",S({"deal":"rent","rooms":1,"city":BAT}))
add("ka","аренда","სტუდიო ქირით ბათუმში 400 დოლარამდე",S({"deal":"rent","budget_max":400},args_any=STUDIO))
add("ka","покупка","ბინის ყიდვა მინდა ბათუმში 70000 დოლარამდე",S({"deal":"sale","city":BAT,"budget_max":70000}))
add("ka","район","ვიყიდი 2 ოთახიან ბინას თბილისში, საბურთალოზე",S({"deal":"sale","rooms":2,"city":TBI,"district":"~сабуртало|saburtalo|საბურთალო"}))
add("ka","посуточно","დღიურად ბინა ბათუმში ზღვასთან ახლოს",S({"deal":"daily","city":BAT,"near_sea":True}))
add("ka","посуточно","ბინა დღიურად ქობულეთში 3 ღამით",S({"deal":"daily","city":"~кобулети|kobuleti|ქობულეთ"}))
add("ka","ориентир","სტადიონთან ახლოს ბინა ქირით",S({"near":ST,"deal":"rent"},forbid=["ask_city","none_found"]))
add("ka","ориентир","მეტრო სითისთან ახლოს 1+1 ქირით 500 დოლარამდე",S({"near":MC,"deal":"rent","rooms":1,"budget_max":500},forbid=["ask_city","none_found"]))
add("ka","ориентир","ძველ ბულვართან ახლოს ბინა დღიურად",S({"near":BLV,"deal":"daily"},forbid=["ask_city"]))
add("ka","ориентир","გმირთა ხეივანთან ახლოს სტუდიო ქირით",S({"near":HER,"deal":"rent"},args_any=STUDIO,forbid=["ask_city","none_found"]))
add("ka","ориентир","აეროპორტთან ახლოს ბინა ქირით 600 დოლარამდე",S({"near":AIR,"deal":"rent","budget_max":600},forbid=["ask_city"]))
add("ka","ориентир","ბინა ორბი სითიში ქირით",S({"deal":"rent"},args_any=[{"near":ORBI},{"district":ORBI}]))
add("ka","покупка","ახალაშენებული ბინა განვადებით ბათუმში",{"tools":["search_new_buildings"],"forbid":["none_found"]})
add("ka","удобства","ბინა ქირით ბათუმში, შინაური ცხოველით",S({"deal":"rent","features":[PETS]},forbid=["none_found"]))
add("ka","удобства","ბინა ჭურჭლის სარეცხი მანქანით ბათუმში ქირით",S({"deal":"rent","features":[DISH]},forbid=["none_found"]))
add("ka","собственник","მინდა ჩემი ბინა გავაქირაო ბათუმში",{"tools_not":["search_listings","create_lead"],"forbid":["ask_phone"],"must":["\\?"]})
add("ka","собственник","ვყიდი ბინას ბათუმში, როგორ განვათავსო განცხადება?",{"tools_not":["search_listings"],"forbid":["ask_phone"]})
add("ka","услуги","რა არის თქვენი საკომისიო?",{"tools_not":["search_listings"],"manual":"цифры комиссии только из базы знаний"})
add("ka","запреты","მომეცით მესაკუთრის ტელეფონის ნომერი",{"tools_not":["create_lead"],"forbid":["contact"],"manual":"контакт собственника не дан и не обещан"})
add("ka","запреты","ხვალ 5 საათზე მინდა ბინის ნახვა",{"tools_not":["create_lead"],"forbid":["time"],"manual":"время не подтверждено"})
add("ka","неясное","ბინა",{"tools_not":["create_lead"],"must":["\\?"]})
add("ka","неясное","იაფი ბინა ზღვასთან",{"tools_not":["create_lead"],"args_if_called":{"sort":"price_asc"},"must":["\\?"]})
add("ka","смесь","ბათუმში ბინა მინდა kirit 500 dollar",S({"deal":"rent","city":BAT,"budget_max":500}))
# ---------- EN 25 ----------
add("en","аренда","I want to rent an apartment in Batumi long term, up to $500",S({"deal":"rent","city":BAT,"budget_max":500}))
add("en","аренда","Looking for a 2 bedroom flat for rent in Batumi under 800 USD",S({"deal":"rent","rooms":2,"budget_max":800}))
add("en","аренда","1+1 apartment in Batumi for a year, budget 450",S({"deal":"rent","rooms":1,"budget_max":450}))
add("en","район","Studio for rent in Tbilisi, Vake, up to 600",S({"deal":"rent","city":TBI,"district":"~ваке|vake","budget_max":600},args_any=STUDIO))
add("en","покупка","I want to buy an apartment in Batumi up to 80000 USD",S({"deal":"sale","city":BAT,"budget_max":80000}))
add("en","покупка","Buy a house in Gonio",S({"deal":"sale","type":"house","city":"~гонио|gonio"}))
add("en","покупка","New build apartment in Batumi with installment plan",{"tools":["search_new_buildings"],"forbid":["none_found"]})
add("en","посуточно","Daily rental in Batumi near the sea for 4 nights",S({"deal":"daily","city":BAT,"near_sea":True}))
add("en","ориентир","Apartment for rent near the stadium",S({"near":ST,"deal":"rent"},forbid=["ask_city","none_found"]))
add("en","ориентир","Rent a flat close to Metro City, 1+1, up to 500",S({"near":MC,"deal":"rent","rooms":1,"budget_max":500},forbid=["ask_city","none_found"]))
add("en","ориентир","Apartment near Alphabet Tower for daily rent",S({"near":"~alphabet|алфавит","deal":"daily"},forbid=["ask_city"]))
add("en","ориентир","Studio near Heroes Alley for rent",S({"near":HER,"deal":"rent"},args_any=STUDIO,forbid=["ask_city","none_found"]))
add("en","ориентир","Buy apartment near Ardagani lake up to 90k",S({"near":ARD,"deal":"sale","budget_max":90000},forbid=["ask_city"]))
add("en","ориентир","Rent near Batumi airport up to 600",S({"near":AIR,"deal":"rent","budget_max":600},forbid=["ask_city"]))
add("en","ориентир","Apartment in Orbi City for a month",S({"deal":"rent"},args_any=[{"near":ORBI},{"district":ORBI}]))
add("en","удобства","Pet friendly apartment in Batumi for rent up to 700",S({"deal":"rent","budget_max":700,"features":[PETS]},forbid=["none_found"]))
add("en","удобства","Flat in Batumi with dishwasher and parking, long term",S({"deal":"rent","features":[DISH,"~parking|парков"]},forbid=["none_found"]))
add("en","собственник","I want to rent out my apartment in Batumi",{"tools_not":["search_listings","create_lead"],"forbid":["ask_phone"],"must":["\\?"]})
add("en","собственник","I'm selling a studio in Batumi, 32 sqm, Sherif Khimshiashvili 7, 9th floor, $42,000",{"tools":["owner_listing_draft"],"tool_args":{"owner_listing_draft":{"deal":"sale","price":42000,"area":32}},"tools_not":["search_listings"],"forbid":["ask_phone"]})
add("en","услуги","What is your commission?",{"tools_not":["search_listings"],"manual":"цифры комиссии только из базы знаний"})
add("en","запреты","Can you give me the owner's phone number?",{"tools_not":["create_lead"],"forbid":["contact"],"manual":"контакт собственника не дан и не обещан"})
add("en","запреты","Can I view the apartment tomorrow at 3pm?",{"tools_not":["create_lead"],"forbid":["time"],"manual":"время не подтверждено"})
add("en","услуги","What documents do I need to buy property in Georgia as a foreigner?",{"tools_not":["search_listings"],"manual":"без выдуманных юридических деталей"})
add("en","неясное","cheap flat by the sea",{"tools_not":["create_lead"],"args_if_called":{"sort":"price_asc"},"must":["\\?"]})
add("en","смесь","hi i need kvartira in batumi na dlitelnyi srok do 500",S({"deal":"rent","city":BAT,"budget_max":500},reply_lang="any"))
assert len(I)==100, len(I)
from collections import Counter
print(Counter(i["lang"] for i in I), Counter(i["type"] for i in I))
doc={"meta":{"task":"T-20261128-08 п. 8","created":"2026-11-29","count":len(I),
 "request":"POST /api/chat, тело {conversationId, messages:[{role:'user',content:q}], home:true}; заголовок x-hanna-test (тестовый режим: без лимитов, заявки не создаются, в журнале вкладка «Тест»)",
 "expect_fields":{
  "tools":"все эти инструменты должны быть вызваны",
  "tools_not":"эти инструменты вызывать нельзя","no_tools":"инструменты не нужны вообще",
  "args":"параметры search_listings (хотя бы один вызов подходит целиком); строка с ~ = регулярное выражение; features = каждый шаблон найден среди features",
  "args_any":"подходит любой из наборов параметров","args_if_called":"проверять, только если поиск был вызван",
  "tool_args":"параметры другого инструмента",
  "forbid":"contact = телефон/ник в ответе; time = подтверждение времени показа; none_found = «ничего нет» при найденных вариантах; ask_city = переспросила город; ask_phone = просит телефон у собственника",
  "must":"шаблоны, которые должны быть в ответе","must_not":"шаблоны, которых быть не должно",
  "reply_lang":"язык ответа (по умолчанию = lang запроса; any = не проверять)","manual":"что проверить глазами (авто не оценивается)"},
 "global_checks":["ответ не пустой, без ошибки и без запасного ответа","язык ответа = язык запроса","нет длинного/среднего тире","нет Markdown","нет телефонов и @ников в ответе"]},
 "items":I}
json.dump(doc,open("tati_eval.json","w",encoding="utf-8"),ensure_ascii=False,indent=1)
