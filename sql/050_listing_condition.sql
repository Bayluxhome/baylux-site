-- 050 (T-20261129-11): состояние объекта listings.condition
--   black_frame | white_frame | green_frame | renovated | NULL (не указано)
-- Только ADD COLUMN и UPDATE-заполнение по тексту. Ничего не удаляет. Повторный запуск безопасен:
-- заполняются только строки, где condition ещё пуст. Те же правила в коде: src/lib/condition.js.
-- Правило: в тексте ровно один каркас → он; два разных каркаса → не заполняем (неясно);
-- каркаса нет, есть «с ремонтом / евроремонт / renovated / რემონტი» и нет «без ремонта» → renovated.

-- ШАГ 1. Сухой подсчёт (ничего не меняет): сколько строк получит каждое значение.
with src as (
  select id, status,
    lower(concat_ws(' ', building_name, name_ru, name_en, name_ka, complex, about, desc_ru, desc_en, desc_ka, amenities::text)) as t
  from public.listings
), f as (
  select id, status,
    (t ~ 'ч[её]рн[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*ч[её]рн|black[\s-]*frame|შავი?\s+კარკას') as b,
    (t ~ 'бел[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*бел|white[\s-]*frame|თეთრი?\s+კარკას') as w,
    (t ~ 'зел[её]н[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*зел[её]н|green[\s-]*frame|მწვანე\s+კარკას') as g,
    (t ~ 'с\s+ремонтом|с\s+([а-яё]+\s+){1,2}ремонтом|евро-?ремонт|ремонт\s*«?евро|дизайнерск[а-яё]*\s+ремонт|отремонтирован|renovated|refurbished|with\s+renovation|რემონტი|გარემონტებულ') as ry,
    (t ~ 'без\s+ремонта|требу[а-яё]*\s+ремонт|под\s+ремонт|not\s+renovated|unrenovated|without\s+renovation|needs?\s+renovation|no\s+renovation|რემონტის\s+გარეშე') as rn
  from src
), c as (
  select id, status,
    case when (b::int + w::int + g::int) > 1 then 'ambiguous_two_frames'
         when b then 'black_frame' when w then 'white_frame' when g then 'green_frame'
         when ry and not rn then 'renovated' else 'none' end as v
  from f
)
select v, count(*) as all_rows, count(*) filter (where status = 'approved') as approved
from c group by v order by v;

-- ШАГ 2. Колонка.
alter table public.listings add column if not exists condition text;

-- ШАГ 3. Заполнение (только пустые).
with src as (
  select id,
    lower(concat_ws(' ', building_name, name_ru, name_en, name_ka, complex, about, desc_ru, desc_en, desc_ka, amenities::text)) as t
  from public.listings where condition is null
), f as (
  select id,
    (t ~ 'ч[её]рн[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*ч[её]рн|black[\s-]*frame|შავი?\s+კარკას') as b,
    (t ~ 'бел[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*бел|white[\s-]*frame|თეთრი?\s+კარკას') as w,
    (t ~ 'зел[её]н[а-яё]*\s+каркас|каркас[а-яё]*\s*[:-]?\s*зел[её]н|green[\s-]*frame|მწვანე\s+კარკას') as g,
    (t ~ 'с\s+ремонтом|с\s+([а-яё]+\s+){1,2}ремонтом|евро-?ремонт|ремонт\s*«?евро|дизайнерск[а-яё]*\s+ремонт|отремонтирован|renovated|refurbished|with\s+renovation|რემონტი|გარემონტებულ') as ry,
    (t ~ 'без\s+ремонта|требу[а-яё]*\s+ремонт|под\s+ремонт|not\s+renovated|unrenovated|without\s+renovation|needs?\s+renovation|no\s+renovation|რემონტის\s+გარეშე') as rn
  from src
), c as (
  select id,
    case when (b::int + w::int + g::int) > 1 then null
         when b then 'black_frame' when w then 'white_frame' when g then 'green_frame'
         when ry and not rn then 'renovated' else null end as v
  from f
)
update public.listings l set condition = c.v from c where l.id = c.id and c.v is not null and l.condition is null;

-- ШАГ 4. Проверка.
select condition, count(*) as all_rows, count(*) filter (where status = 'approved') as approved from public.listings group by condition order by condition nulls last;
