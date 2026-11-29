-- T-20261129-01 (решение Дмитрия 29.11 01:27, правило r65): очередь «Парсинг: проверка актуальности».
-- Только ДОБАВЛЯЕТ одну таблицу, одну колонку и индексы. Данные не меняет и не удаляет. Повторный запуск безвреден.
-- Откат (если понадобится, отдельным «да»): таблица и колонка просто перестают использоваться, сайт без них работает.

-- 1) Журнал проверок: одна строка = один контакт автора (номер или ник), а не объявление.
create table if not exists public.parser_checks (
  contact_key text primary key,              -- "p:<цифры номера>" или "t:<ник>"
  contact_ids jsonb not null default '[]',   -- все ключи контакта (номера и ники одной группы)
  phone text,
  tg text,
  name text,
  lang text,                                 -- язык объявлений автора: ru / en / ka
  status text not null default 'asked',      -- asked (спросили) | actual_owner | actual_agent | partial (часть снята) | gone (сдана/продана) | silent (7 дней тишины)
  channel text,                              -- куда написали: whatsapp / telegram / other
  asked_at timestamptz,
  asked_by text,
  answered_at timestamptz,
  answered_by text,
  rented_until date,                         -- «сдана до» (срок со слов автора)
  note text,
  listing_ids jsonb not null default '[]',   -- объявления контакта на момент вопроса
  removed_ids jsonb not null default '[]',   -- какие объявления сняты с публикации (для возврата)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists parser_checks_status_idx on public.parser_checks (status, asked_at);
create index if not exists parser_checks_asked_idx on public.parser_checks (asked_at desc);
-- Доступ как во всём проекте (sql/037): RLS включён без политик, из браузера таблица недоступна, сайт ходит с сервера.
alter table public.parser_checks enable row level security;

-- 2) Отметка на объявлении: автор подтвердил актуальность. 'owner' = собственник (объявление считается «от собственника», tier 3), 'agent' = риелтор.
alter table public.listings add column if not exists parser_check text;
create index if not exists listings_parser_check_idx on public.listings (parser_check) where parser_check is not null;

-- Вернуть снятые очередью объявления (пример, выполнять только по решению Дмитрия):
-- update listings set status = 'approved' where id in (select jsonb_array_elements_text(removed_ids) from parser_checks where contact_key = '<ключ>');
