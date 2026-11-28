-- Приложение админки Baylux (T-20261129-06, 29.11.2026): подписки на уведомления (Web Push).
-- Выполнить один раз в Supabase SQL Editor. Существующие данные не меняет и не удаляет:
-- 2 новые таблицы. Повторный запуск безопасен (if not exists).
-- Доступ как во всём проекте (sql/037): RLS включён без политик, из браузера таблицы недоступны,
-- сайт работает с сервера (service_role) и сам проверяет, что это сотрудник админки.

-- 1) Устройства сотрудников (до 8 на человека). Отключённая подписка = пометка revoked_at, строки не удаляются.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_key text not null,                     -- e-mail сотрудника или tg:<id>
  endpoint text not null unique,              -- адрес подписки у службы уведомлений (Google / Apple / Mozilla / Microsoft)
  p256dh text not null,                       -- открытый ключ устройства
  auth text not null,                         -- секрет устройства
  perms jsonb not null default '{}'::jsonb,   -- права на момент подписки: {"super":true,"leads":true,"crm":true,"moderate":true}
  lang text not null default 'ru',            -- язык текста уведомлений
  ua text,                                    -- браузер и устройство (для разбора проблем)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_ok_at timestamptz,                     -- когда служба последний раз приняла сообщение
  revoked_at timestamptz                      -- отключена: сотрудником, лимитом 8 устройств или ответом службы 404/410
);
create index if not exists push_subscriptions_user_idx on push_subscriptions (user_key) where revoked_at is null;

-- 2) Что уже отправлено (чтобы напоминание календаря не пришло дважды)
create table if not exists push_sent (
  key text primary key,                       -- напр. cal:<id события>:<время начала>:<за сколько минут>
  sent_at timestamptz not null default now()
);

-- 3) Доступ только с сервера
alter table push_subscriptions enable row level security;
alter table push_sent enable row level security;
