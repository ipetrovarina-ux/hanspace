create table public.class_posts (
  id uuid primary key default gen_random_uuid(),
  student_record_id uuid not null references public.student_records(id) on delete cascade,
  kind text not null check (kind in ('lesson','homework','project')),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 6000),
  created_at timestamptz not null default now()
);
create index class_posts_record_time on public.class_posts(student_record_id, created_at desc);
alter table public.class_posts enable row level security;
revoke all on public.class_posts from anon;
grant select,insert on public.class_posts to authenticated;
create policy class_posts_read on public.class_posts for select to authenticated using (
 exists (select 1 from public.student_records s where s.id=student_record_id
   and (s.teacher_id=(select auth.uid()) or (s.account_id=(select auth.uid())
     and exists(select 1 from public.enrollments e where e.teacher_id=s.teacher_id and e.student_id=s.account_id))))
);
create policy class_posts_add on public.class_posts for insert to authenticated with check (
 exists (select 1 from public.student_records s
   join public.profiles p on p.id=s.teacher_id and p.role='teacher'
   where s.id=student_record_id and s.teacher_id=(select auth.uid()))
);
