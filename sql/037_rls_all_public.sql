-- T-20261118-07: Supabase Security Advisor «RLS Disabled in Public» (owner_messages, news, realtors,
-- photo_reports, management_reports и др.). Выполнить в Supabase SQL Editor (Мозг).
--
-- Почему безопасно для сайта: весь доступ к базе идёт с сервера через service_role (src/lib/supabase.js),
-- а service_role RLS обходит. В браузере Supabase-клиента нет (anon-ключ в коде сайта не используется:
-- поиск createClient/NEXT_PUBLIC_SUPABASE по src — только lib/supabase.js с service_role).
-- Скрипты Baylux (upload_to_site.py и др.) с Supabase напрямую не работают — через API сайта.
-- Политик НЕ создаём: RLS без политик = anon/authenticated не читают и не пишут ничего, сервер — всё.
-- Storage (схема storage, публичный bucket listing-photos) этим не затрагивается.

-- 1) Включить RLS на ВСЕХ таблицах public, где он выключен (5 из отчёта + остальные такие же).
do $$
declare t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname = 'public' and rowsecurity = false loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
    raise notice 'RLS enabled: %', t.tablename;
  end loop;
end $$;

-- 2) Функция счётчика просмотров: фиксированный search_path (Advisor «Function Search Path Mutable»)
--    и вызывать её может только сервер (иначе anon накручивал бы просмотры через /rest/v1/rpc).
alter function public.bump_listing_view(text) set search_path = public;
revoke execute on function public.bump_listing_view(text) from public, anon, authenticated;
grant execute on function public.bump_listing_view(text) to service_role;

-- 3) Проверка: должно вернуть 0 строк (таблицы public без RLS).
select tablename from pg_tables where schemaname = 'public' and rowsecurity = false;
