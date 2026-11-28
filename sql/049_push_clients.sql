-- Приложение Baylux для всех, этап 2 (T-20261129-06, 29.11.2026): уведомления клиентам по подпискам Tati.
-- Выполнить один раз в Supabase SQL Editor после 034, 045 и 048. Существующие данные не меняет и не удаляет:
-- одна новая колонка и одна новая таблица. Повторный запуск безопасен (if not exists).
-- До выполнения: приложение, установка, вход и уведомления сотрудникам работают; кнопка «Получать уведомления
-- в приложении» у подписки отвечает «скоро заработает», рассылка клиентам в приложение не идёт.

-- 1) Кому слать подписку уведомлением в приложение: ключ владельца устройств из push_subscriptions.user_key
--    (e-mail, tg:<id> или anon:<код устройства> для человека без входа). Пусто = только Telegram, как раньше.
alter table chat_subscriptions add column if not exists push_user text;
create index if not exists chat_subscriptions_push_idx on chat_subscriptions (push_user) where push_user is not null;

-- 2) Что уже отправлено уведомлением (чтобы не слать повторно и считать лимит 3 в день на человека).
--    Отдельно от chat_sub_sent (там Telegram, ключ chat_id): у каждого канала свой счёт.
create table if not exists push_sub_sent (
  id bigserial primary key,
  sub_id bigint not null,            -- chat_subscriptions.id
  user_key text not null,            -- push_subscriptions.user_key
  listing_id text not null,          -- listings.id
  kind text not null default 'one',  -- one = отдельное уведомление, digest = утренняя сводка
  sent_at timestamptz not null default now()
);
create unique index if not exists push_sub_sent_uniq on push_sub_sent (user_key, listing_id);
create index if not exists push_sub_sent_user_idx on push_sub_sent (user_key, sent_at);
alter table push_sub_sent enable row level security; -- только сервер (service_role)
