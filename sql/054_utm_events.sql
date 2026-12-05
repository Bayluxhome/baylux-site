-- 054: метки первого захода (UTM) у объявлений, подписок и диалогов Tati (T-20261205-01, Дмитрий 05.12).
-- Только НОВАЯ таблица: listings, chat_subscriptions, chat_logs не меняются, ничего не удаляется.
-- Одна строка на событие: kind = listing (объявление подано) | subscription (подписка создана) | chat (диалог Tati),
-- ref_id = id объявления / токен подписки / conversation_id. Метки берутся из своей cookie bx_utm (первый заход),
-- третьим лицам не передаются. Заявки (leads) пишут метки в свои колонки utm_* как раньше.
-- RLS включён, политик нет: читать и писать может только сервер (service_role). Выполнить в Supabase SQL Editor.
create table if not exists public.utm_events (
  id bigserial primary key,
  kind text not null,
  ref_id text not null,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  created_at timestamptz not null default now(),
  unique (kind, ref_id)
);
create index if not exists utm_events_created_idx on public.utm_events (created_at desc);
alter table public.utm_events enable row level security;
