-- Календарь Baylux (T-20261128-05, 28.11.2026): свои события и задачи, личные iCal-ссылки, срок у заявок.
-- Выполнить один раз в Supabase SQL Editor. Существующие данные не меняет и не удаляет:
-- 2 новые таблицы + 1 новая колонка в leads. Повторный запуск безопасен (if not exists).
-- Доступ как во всём проекте (sql/037): RLS включён без политик, из браузера таблицы недоступны,
-- сайт работает с сервера (service_role) и сам проверяет, что это сотрудник админки.

-- 1) События и задачи календаря
create table if not exists calendar_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  kind text not null default 'event',        -- event (событие) / task (задача с галочкой)
  done boolean not null default false,        -- задача выполнена (для неповторяющейся)
  done_dates text[] not null default '{}',    -- выполненные повторы: локальное время Батуми, 'ГГГГ-ММ-ДДTЧЧ:ММ:СС' или 'ГГГГ-ММ-ДД'
  start_at timestamptz not null,              -- начало (у «весь день» = полночь Батуми)
  end_at timestamptz not null,                -- конец (у «весь день» = полночь следующего дня, не включая)
  all_day boolean not null default false,
  assignee text,                              -- dmitry / tatiana / agent
  color text,                                 -- '#rrggbb' или null (цвет слоя)
  location text,                              -- место / адрес
  object_id text,                             -- crm_objects.id (без жёсткой связи)
  lead_id text,                               -- leads.id
  client_id text,                             -- clients.id
  note text,
  remind_min integer,                         -- напоминание за N минут до начала (уходит в iCal как VALARM)
  rrule text,                                 -- повтор: RRULE без DTSTART, напр. FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261231T235959
  exdates text[] not null default '{}',       -- исключённые повторы (EXDATE), локальное время Батуми
  series_id uuid,                             -- из какой серии выделено («только это» / «это и следующие»)
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz                      -- «удалено» = пометка; строки физически не удаляются
);
create index if not exists calendar_events_start_idx on calendar_events (start_at);
create index if not exists calendar_events_rrule_idx on calendar_events (start_at) where rrule is not null;

-- 2) Личные ссылки подписки iCal (секретный токен на сотрудника)
create table if not exists calendar_tokens (
  token text primary key,
  user_key text not null,                     -- e-mail сотрудника или tg:<id>
  perms jsonb not null default '{}'::jsonb,   -- какие слои отдавать: {"crm":true,"leads":true}
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz                      -- отозван (при сбросе ссылки)
);
create index if not exists calendar_tokens_user_idx on calendar_tokens (user_key);

-- 3) Срок у заявки (слой «Заявки со сроком»)
alter table leads add column if not exists due_at date;

-- 4) Доступ только с сервера
alter table calendar_events enable row level security;
alter table calendar_tokens enable row level security;
