-- Откат sql/037_rls_all_public.sql (T-20261128-03). Выполнять ТОЛЬКО если после 037 сломался сайт.
-- Откат одной таблицы (подставить имя):
--   alter table public.<таблица> disable row level security;
-- Откат прав на счётчик просмотров:
--   grant execute on function public.bump_listing_view(text) to anon, authenticated;
-- Перед 037 сохраните список таблиц без RLS (результат этого запроса), чтобы знать, что откатывать:
select tablename from pg_tables where schemaname = 'public' and rowsecurity = false order by 1;
