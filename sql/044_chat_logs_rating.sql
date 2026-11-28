-- Журнал Tati: оценка ответов сотрудником (T-20261128-08).
-- rating: 1 = хороший ответ, -1 = плохой, null = без оценки; staff_note = «как надо было ответить».
-- Только новые колонки и индекс, данные не меняются. Выполнить в Supabase SQL Editor после 035.
-- До выполнения журнал работает как раньше, кнопки оценки показывают подсказку про этот файл.
alter table chat_logs add column if not exists rating smallint;
alter table chat_logs add column if not exists staff_note text;
alter table chat_logs add column if not exists rated_by text;
alter table chat_logs add column if not exists rated_at timestamptz;
create index if not exists chat_logs_rating_idx on chat_logs (rating, created_at) where rating is not null;
