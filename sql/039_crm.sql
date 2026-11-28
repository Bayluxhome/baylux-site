-- CRM Baylux (T-20261128-02, часть Б, 28.11.2026): собственники, объекты собственников, показы.
-- ЧЕРНОВИК СХЕМЫ: сначала смотрит Дмитрий, потом выполнить один раз в Supabase SQL Editor.
-- Существующие данные не меняет и не удаляет: 3 новые таблицы + 3 новые колонки в clients.
--
-- Клиенты: таблица clients уже есть (sql/022, раздел «Клиенты» /my/clients) — вторую не создаём,
-- добавляем недостающее из задачи (район/ориентир, срок, дата заезда).
-- Имена таблиц с префиксом crm_, чтобы не пересечься с существующими (listings, owner_messages и др.).
-- Доступ: как во всём проекте (sql/037) — RLS включён без политик: из браузера таблицы недоступны,
-- сайт работает с сервера (service_role) и сам проверяет право сотрудника «CRM».

-- 1) Собственники
create table if not exists crm_owners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,                          -- цифры с кодом страны
  contact text,                        -- ник / ссылка / второй номер
  channel text,                        -- whatsapp / telegram / phone / myhome / other
  lang text,                           -- ru / en / ka
  commission_written boolean not null default false,  -- комиссия подтверждена письменно
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_owners_phone_idx on crm_owners (phone);

-- 2) Объекты собственников
create table if not exists crm_objects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references crm_owners(id) on delete set null,
  listing_id text,                     -- id объявления на сайте (listings.id), если выложено; без жёсткой связи
  address text not null,
  complex text,                        -- ЖК
  type text,                           -- apartment / studio / house / commercial / other
  rooms text,                          -- «1+1», «2+1», «студия»
  area numeric,                        -- м²
  floor text,
  price numeric,
  currency text not null default 'USD',
  term text,                           -- срок: «год», «6 мес», «до августа»
  status text not null default 'free', -- free (свободна) / showing (показ) / rented (сдана) / sold (продана)
  svobodna_s date,                     -- свободна с
  vykladka text,                       -- ready (готово) / published (выложено) / remove (снять) / update (обновить)
  url_myhome text,
  url_korter text,
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_objects_owner_idx on crm_objects (owner_id);
create index if not exists crm_objects_status_idx on crm_objects (status, updated_at desc);

-- 3) Показы
create table if not exists crm_showings (
  id uuid primary key default gen_random_uuid(),
  object_id uuid references crm_objects(id) on delete set null,
  client_id uuid references clients(id) on delete set null,
  show_at timestamptz,                 -- дата и время показа
  who text,                            -- dmitry / tatiana
  result text,                         -- итог
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_showings_object_idx on crm_showings (object_id);
create index if not exists crm_showings_at_idx on crm_showings (show_at desc);

-- 4) Клиенты: недостающие поля «что ищут»
alter table clients add column if not exists req_district text;   -- район / ориентир
alter table clients add column if not exists req_term text;       -- срок аренды
alter table clients add column if not exists movein_at date;      -- дата заезда

-- 5) Доступ только с сервера (сотрудники)
alter table crm_owners enable row level security;
alter table crm_objects enable row level security;
alter table crm_showings enable row level security;
