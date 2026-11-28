-- T-20261128-06 «Главная с Tati»: тестовые объявления со скрытой страницы /admin/tati-lab.
-- Только добавляет колонку и индекс, данные не меняет. Повторный запуск безвреден.
-- is_test = true: объявление не выходит на сайт, в каталог и в каналы даже со статусом approved
-- (фильтр в src/data/source.js, lib/autoModeration.js, api/cron/auto-moderation).
alter table public.listings add column if not exists is_test boolean not null default false;
create index if not exists listings_is_test_idx on public.listings (is_test) where is_test;
