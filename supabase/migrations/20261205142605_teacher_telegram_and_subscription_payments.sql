alter table public.subscription_records add constraint subscription_payment_owner_key unique (teacher_id,student_id,id);
alter table public.payment_records add column subscription_id uuid,
  add constraint payment_subscription_owner_fk
    foreign key (teacher_id,student_id,subscription_id)
    references public.subscription_records(teacher_id,student_id,id);
create index payment_subscription_lookup on public.payment_records(subscription_id) where subscription_id is not null;

create table public.teacher_contacts (
 teacher_id uuid primary key references public.profiles(id) on delete cascade,
 telegram_username text check (telegram_username ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$')
);
alter table public.teacher_contacts enable row level security;
revoke all on public.teacher_contacts from anon,authenticated;
grant select,insert,update on public.teacher_contacts to authenticated;
create policy teacher_manages_contact on public.teacher_contacts for all to authenticated
using (teacher_id=(select auth.uid()) and exists (select 1 from public.profiles where id=(select auth.uid()) and role='teacher'))
with check (teacher_id=(select auth.uid()) and exists (select 1 from public.profiles where id=(select auth.uid()) and role='teacher'));
create policy student_reads_teacher_contact on public.teacher_contacts for select to authenticated
using (exists(select 1 from public.enrollments e where e.teacher_id=teacher_contacts.teacher_id and e.student_id=(select auth.uid())));
