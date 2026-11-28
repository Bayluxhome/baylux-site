-- Привязка объявлений к зданию на карте (T-20261129-02).
-- Только НОВАЯ таблица: таблица listings и её координаты lat/lng не меняются, ничего не удаляется.
-- Одна строка на объявление: в какое здание попала точка и где центр этого здания (туда ставится метка).
-- Здания берутся из OpenStreetMap (бесплатно). Выполнить в Supabase SQL Editor.
create table if not exists listing_geo (
  listing_id text primary key,          -- listings.id
  building_key text,                    -- здание в OpenStreetMap: w<номер> (контур) или r<номер> (составной контур); null = не найдено
  lat double precision,                 -- центр здания (точка метки)
  lng double precision,
  src_lat double precision not null,    -- точка объявления, по которой искали здание;
  src_lng double precision not null,    --   если координаты объявления потом изменили, привязка считается устаревшей и на карте не используется
  dist_m integer,                       -- расстояние от точки объявления до контура (0 = точка внутри дома)
  method text not null default '',      -- house = совпал номер дома, inside = точка внутри контура, near = ближайший дом до 40 м, complex = точка ЖК, manual = выбрано кликом; для rough причина: none / shared / mismatch
  rough boolean not null default false, -- true = здание не найдено, адрес проверить вручную
  osm_street text,
  osm_house text,
  osm_name text,
  updated_at timestamptz not null default now()
);
create index if not exists listing_geo_bkey_idx on listing_geo (building_key);
create index if not exists listing_geo_rough_idx on listing_geo (rough) where rough;
alter table listing_geo enable row level security; -- только сервер (service_role)
