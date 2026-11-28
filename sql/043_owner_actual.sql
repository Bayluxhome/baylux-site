-- T-20261128-06, этап 2: подтверждение номера через бота и актуальность объявлений собственников.
-- Только добавляет колонки и индексы, данные не меняет. Повторный запуск безвреден.

-- 1. Номер, подтверждённый кнопкой «Поделиться номером» в боте Telegram (lib/ownerBot.js).
alter table public.site_users add column if not exists phone_verified text;
alter table public.site_users add column if not exists phone_verified_at timestamptz;
-- Объявление подано с подтверждённого номера (контакт = site_users.phone_verified автора).
alter table public.listings add column if not exists phone_verified boolean not null default false;

-- 2. Актуальность: вопрос раз в неделю, ответ, «свободна с», напоминание за 7 дней.
alter table public.listings add column if not exists actual_asked_at timestamptz;     -- когда бот спросил «актуально?»
alter table public.listings add column if not exists actual_answered_at timestamptz;  -- когда собственник ответил
alter table public.listings add column if not exists actual_answer text;              -- yes | rented | sold | off | auto_off
alter table public.listings add column if not exists available_from date;             -- «свободна с» (ответ «Сдана до …»)
alter table public.listings add column if not exists avail_reminded_at timestamptz;   -- напоминание за 7 дней отправлено
create index if not exists listings_actual_rented_idx on public.listings (available_from) where actual_answer = 'rented';
