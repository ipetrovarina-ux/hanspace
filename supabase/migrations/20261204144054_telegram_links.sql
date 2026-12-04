create table hanspace_private.telegram_links (
 account_id uuid primary key references public.profiles(id) on delete cascade,
 code uuid unique, expires_at timestamptz, chat_id text unique
);
alter table hanspace_private.telegram_links enable row level security;
create table hanspace_private.telegram_reminders (
 lesson_id uuid primary key references public.lesson_records(id) on delete cascade,
 claimed_at timestamptz not null default now(), sent_at timestamptz
);
alter table hanspace_private.telegram_reminders enable row level security;

create function hanspace_private.telegram_code() returns uuid
language plpgsql security definer set search_path='' as $$
declare new_code uuid := gen_random_uuid();
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and role='student') then
  raise exception 'Student account required';
 end if;
 insert into hanspace_private.telegram_links(account_id,code,expires_at)
 values(auth.uid(),new_code,now()+interval '20 minutes')
 on conflict(account_id) do update set code=new_code,expires_at=now()+interval '20 minutes';
 return new_code;
end $$;
revoke all on function hanspace_private.telegram_code() from public;
grant execute on function hanspace_private.telegram_code() to authenticated;
create function public.get_telegram_code() returns uuid language sql set search_path='' as 'select hanspace_private.telegram_code()';
revoke all on function public.get_telegram_code() from public,anon;
grant execute on function public.get_telegram_code() to authenticated;

create function public.telegram_claim(code_value uuid, chat_value text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update hanspace_private.telegram_links set chat_id=chat_value,code=null,expires_at=null
 where code=code_value and expires_at>now();
 return found;
exception when unique_violation then return false;
end $$;
create function public.telegram_stop(chat_value text) returns void
language sql security definer set search_path='' as $$
 update hanspace_private.telegram_links set chat_id=null where chat_id=chat_value;
$$;
create function public.telegram_next(chat_value text) returns timestamptz
language sql security definer set search_path='' as $$
 select min(l.starts_at) from public.lesson_records l
 join public.student_records s on s.id=l.student_id and s.teacher_id=l.teacher_id
 join public.enrollments e on e.student_id=s.account_id and e.teacher_id=s.teacher_id
 join hanspace_private.telegram_links t on t.account_id=e.student_id
 where t.chat_id=chat_value and l.status='planned' and l.starts_at>now();
$$;
create function public.telegram_due() returns table(lesson_id uuid, starts_at timestamptz, chat_id text)
language sql security definer set search_path='' as $$
 with due as (
  select l.id,l.starts_at,t.chat_id from public.lesson_records l
  join public.student_records s on s.id=l.student_id and s.teacher_id=l.teacher_id
  join public.enrollments e on e.student_id=s.account_id and e.teacher_id=s.teacher_id
  join hanspace_private.telegram_links t on t.account_id=e.student_id
  where t.chat_id is not null and l.status='planned' and l.starts_at>now() and l.starts_at<=now()+interval '1 hour'
    and not exists(select 1 from hanspace_private.telegram_reminders r where r.lesson_id=l.id
                   and (r.sent_at is not null or r.claimed_at>now()-interval '10 minutes'))
  order by l.starts_at limit 40
 ), claimed as (
  insert into hanspace_private.telegram_reminders as r(lesson_id)
  select id from due on conflict(lesson_id) do update set claimed_at=now()
  where r.sent_at is null and r.claimed_at<=now()-interval '10 minutes'
  returning r.lesson_id
 )
 select d.id,d.starts_at,d.chat_id from due d join claimed c on c.lesson_id=d.id;
$$;
create function public.telegram_mark_sent(lesson uuid) returns void
language sql security definer set search_path='' as $$
 update hanspace_private.telegram_reminders set sent_at=now() where lesson_id=lesson;
$$;
revoke all on function public.telegram_claim(uuid,text),public.telegram_stop(text),public.telegram_next(text),public.telegram_due(),public.telegram_mark_sent(uuid) from public,anon,authenticated;
grant execute on function public.telegram_claim(uuid,text),public.telegram_stop(text),public.telegram_next(text),public.telegram_due(),public.telegram_mark_sent(uuid) to service_role;
