-- Рассылка новых объявлений подписчикам Tati (T-20261128-07 п. 3).
-- Что кому уже отправлено: чтобы не слать повторно и считать лимит (не больше 3 сообщений в день на человека).
-- Только новая таблица, существующие данные не меняются. Выполнить в Supabase SQL Editor после 034.
-- Сама рассылка включается отдельно переменной SUB_NOTIFY=on в Vercel (после «да» Дмитрия).
create table if not exists chat_sub_sent (
  id bigserial primary key,
  sub_id bigint not null,            -- chat_subscriptions.id
  chat_id bigint not null,           -- Telegram chat_id подписчика
  listing_id text not null,          -- listings.id
  kind text not null default 'one',  -- one = отдельное сообщение, digest = в утренней сводке
  sent_at timestamptz not null default now()
);
create unique index if not exists chat_sub_sent_uniq on chat_sub_sent (chat_id, listing_id);
create index if not exists chat_sub_sent_chat_idx on chat_sub_sent (chat_id, sent_at);
alter table chat_sub_sent enable row level security; -- только сервер (service_role)
