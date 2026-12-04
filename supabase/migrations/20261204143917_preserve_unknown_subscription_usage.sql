alter table public.subscription_records alter column used_lessons drop not null;
create table public.pair_records (
 id uuid primary key, teacher_id uuid not null references public.profiles(id),
 source_id text not null, display_name text not null, duration_minutes integer check(duration_minutes>0),
 lesson_price numeric check(lesson_price>=0), currency text check(currency in ('RUB','CNY')),
 regular_schedule text, member_count integer not null check(member_count>=0),
 unique(teacher_id,source_id)
);
alter table public.pair_records enable row level security;
revoke all on public.pair_records from anon,authenticated;
grant select,insert,update,delete on public.pair_records to authenticated;
create policy teacher_access on public.pair_records for all to authenticated
using (teacher_id=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='teacher'))
with check (teacher_id=(select auth.uid()) and exists(select 1 from public.profiles where id=(select auth.uid()) and role='teacher'));
