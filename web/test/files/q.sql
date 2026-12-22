create table if not exists "my tbl" (a int);
create index concurrently by_a on t (a);
create index on t (b);
create materialized view s.v as select 1;
