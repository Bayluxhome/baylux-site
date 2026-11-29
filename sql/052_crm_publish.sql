-- T-20261129-16 (29.11.2026): CRM -> сайт в один клик. ТОЛЬКО добавление колонок, данные не меняются и не удаляются.
-- Повторный запуск безвреден. Выполнить один раз в Supabase SQL Editor.
alter table public.crm_objects add column if not exists deal text;                     -- rent / sale / daily
alter table public.crm_objects add column if not exists city text;                     -- город (пусто = Батуми)
alter table public.crm_objects add column if not exists lat double precision;          -- точка дома (если известна)
alter table public.crm_objects add column if not exists lng double precision;
alter table public.crm_objects add column if not exists confirmed_at timestamptz;      -- когда собственник подтвердил актуальность
alter table public.crm_objects add column if not exists photos jsonb not null default '[]'::jsonb; -- [{url, thumb, hash, src}]
alter table public.crm_objects add column if not exists photo_note text;               -- ok / wm (нужны свои фото) / check_failed
alter table public.crm_objects add column if not exists published_at timestamptz;      -- когда выложено на сайт
alter table public.crm_objects add column if not exists ext_id text;                   -- id записи в Штабе (для повторного импорта без дублей)
alter table public.crm_owners  add column if not exists ext_id text;
