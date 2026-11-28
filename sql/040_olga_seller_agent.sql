-- T-20261128-03 п.3 («да» Дмитрия 28.11 17:05): объявления olga.soa.000@gmail.com — это риелтор,
-- seller_type = 'agent' (в выдаче ниже собственников). Саму её не блокируем, объявления не снимаем.
-- 1) Проверка: сколько строк затронет
select id, status, seller_type, created_at from listings where lower(owner_email) = 'olga.soa.000@gmail.com' order by created_at desc;
-- 2) Правка
update listings set seller_type = 'agent' where lower(owner_email) = 'olga.soa.000@gmail.com' and seller_type is distinct from 'agent';
-- Откат: update listings set seller_type = 'owner' where lower(owner_email) = 'olga.soa.000@gmail.com';
