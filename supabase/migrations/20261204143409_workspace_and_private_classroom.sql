
alter table public.student_records add column if not exists account_id uuid references public.profiles(id);
create unique index if not exists one_record_per_account
  on public.student_records (teacher_id, account_id) where account_id is not null;
alter table public.lesson_records add column if not exists duration_minutes integer check(duration_minutes > 0);
alter table public.subscription_records add column if not exists amount numeric check(amount >= 0);
alter table public.subscription_records add column if not exists currency text check(currency in ('RUB','CNY'));
alter table public.subscription_records add column if not exists source_note text;
alter table public.payment_records add column if not exists source_note text;

create policy "Student reads linked lessons" on public.lesson_records for select to authenticated
using (exists (
  select 1 from public.student_records s join public.enrollments e on e.teacher_id=s.teacher_id and e.student_id=s.account_id
  where s.id=lesson_records.student_id and s.teacher_id=lesson_records.teacher_id and s.account_id=(select auth.uid())
));
create policy "Student reads own linked record" on public.student_records for select to authenticated
using (account_id=(select auth.uid()) and exists (
  select 1 from public.enrollments e where e.teacher_id=student_records.teacher_id and e.student_id=(select auth.uid())
));
create policy "Student reads linked subscriptions" on public.subscription_records for select to authenticated
using (exists (
  select 1 from public.student_records s join public.enrollments e on e.teacher_id=s.teacher_id and e.student_id=s.account_id
  where s.id=subscription_records.student_id and s.teacher_id=subscription_records.teacher_id and s.account_id=(select auth.uid())
));

create table public.authored_lessons (
 id uuid primary key, teacher_id uuid not null references public.profiles(id),
 title text not null check (length(title) between 1 and 200), level text not null,
 blocks jsonb not null check (jsonb_typeof(blocks)='array' and jsonb_array_length(blocks)<=100 and pg_column_size(blocks)<=524288)
);
create table public.learning_materials (
 id uuid primary key default gen_random_uuid(), teacher_id uuid not null references public.profiles(id),
 title text not null check (length(title) between 1 and 255),
 kind text not null check(kind in ('presentation','homework','textbook','audio')),
 object_path text not null unique check(split_part(object_path,'/',1)=teacher_id::text),
 student_account_id uuid, created_at timestamptz not null default now(),
 foreign key(teacher_id, student_account_id) references public.enrollments(teacher_id, student_id)
);
create table public.classroom_sessions (
 id uuid primary key default gen_random_uuid(), teacher_id uuid not null references public.profiles(id),
 student_account_id uuid not null,
 lesson jsonb not null check(jsonb_typeof(lesson)='object' and pg_column_size(lesson)<=600000),
 section integer not null default 0 check(section>=0), active boolean not null default true,
 created_at timestamptz not null default now(),
 foreign key(teacher_id, student_account_id) references public.enrollments(teacher_id, student_id)
);

do $$
declare t text;
begin
 foreach t in array array['authored_lessons','learning_materials','classroom_sessions'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon, authenticated',t);
  execute format('grant select, insert, update, delete on public.%I to authenticated',t);
  execute format('create policy teacher_access on public.%I for all to authenticated using (teacher_id=(select auth.uid()) and exists (select 1 from public.profiles where id=(select auth.uid()) and role=''teacher'')) with check (teacher_id=(select auth.uid()) and exists (select 1 from public.profiles where id=(select auth.uid()) and role=''teacher''))',t);
 end loop;
end $$;

create policy student_materials on public.learning_materials for select to authenticated
using (student_account_id=(select auth.uid()) and exists (
 select 1 from public.enrollments e where e.teacher_id=learning_materials.teacher_id and e.student_id=(select auth.uid())
));
create policy student_class on public.classroom_sessions for select to authenticated
using (student_account_id=(select auth.uid()) and exists (
 select 1 from public.enrollments e where e.teacher_id=classroom_sessions.teacher_id and e.student_id=(select auth.uid())
));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('hanspace-materials','hanspace-materials',false,26214400,array[
 'application/pdf','application/vnd.openxmlformats-officedocument.presentationml.presentation',
 'audio/ogg','audio/mpeg','audio/mp4'
]) on conflict(id) do nothing;

create policy hanspace_material_owner on storage.objects for all to authenticated using (
 bucket_id='hanspace-materials' and (storage.foldername(name))[1]=(select auth.uid())::text
 and exists (select 1 from public.profiles where id=(select auth.uid()) and role='teacher')
) with check (
 bucket_id='hanspace-materials' and (storage.foldername(name))[1]=(select auth.uid())::text
 and exists (select 1 from public.profiles where id=(select auth.uid()) and role='teacher')
);
create policy hanspace_material_assignee on storage.objects for select to authenticated using (
 bucket_id='hanspace-materials' and exists (
  select 1 from public.learning_materials m where m.object_path=name and m.student_account_id=(select auth.uid())
 )
);

alter publication supabase_realtime add table public.classroom_sessions;

create schema if not exists hanspace_private;
revoke all on schema hanspace_private from public;
grant usage on schema hanspace_private to authenticated;

create table hanspace_private.student_invites (
 student_record_id uuid primary key references public.student_records(id) on delete cascade,
 code uuid unique not null, expires_at timestamptz not null
);
alter table hanspace_private.student_invites enable row level security;

create function hanspace_private.create_invite(record_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare invite_code uuid := gen_random_uuid();
begin
 if not exists (
  select 1 from public.student_records s join public.profiles p on p.id=s.teacher_id
  where s.id=record_id and s.teacher_id=auth.uid() and p.role='teacher' and s.account_id is null
 ) then raise exception 'Student record is unavailable'; end if;
 insert into hanspace_private.student_invites values (record_id,invite_code,now()+interval '7 days')
 on conflict(student_record_id) do update set code=excluded.code, expires_at=excluded.expires_at;
 return invite_code;
end $$;

create function hanspace_private.redeem_invite(invite_code uuid) returns void
language plpgsql security definer set search_path='' as $$
declare target public.student_records%rowtype;
declare account uuid := auth.uid();
begin
 if account is null or exists (select 1 from public.profiles where id=account and role<>'student') then
   raise exception 'Student account required';
 end if;
 select s.* into target from hanspace_private.student_invites i
 join public.student_records s on s.id=i.student_record_id
 where i.code=invite_code and i.expires_at>now() and s.account_id is null for update of i,s;
 if not found then raise exception 'Invite is invalid or expired'; end if;
 insert into public.profiles(id,role,display_name) values(account,'student',target.display_name) on conflict(id) do nothing;
 insert into public.enrollments(teacher_id,student_id) values(target.teacher_id,account) on conflict do nothing;
 update public.student_records set account_id=account where id=target.id;
 delete from hanspace_private.student_invites where student_record_id=target.id;
end $$;
revoke all on function hanspace_private.create_invite(uuid), hanspace_private.redeem_invite(uuid) from public;
grant execute on function hanspace_private.create_invite(uuid), hanspace_private.redeem_invite(uuid) to authenticated;
create function public.create_student_invite(record_id uuid) returns uuid language sql set search_path='' as
 'select hanspace_private.create_invite(record_id)';
create function public.redeem_student_invite(invite_code uuid) returns void language sql set search_path='' as
 'select hanspace_private.redeem_invite(invite_code)';
revoke all on function public.create_student_invite(uuid), public.redeem_student_invite(uuid) from public, anon;
grant execute on function public.create_student_invite(uuid), public.redeem_student_invite(uuid) to authenticated;
