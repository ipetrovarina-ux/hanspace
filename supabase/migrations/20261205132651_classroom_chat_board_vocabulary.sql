create table public.classroom_messages (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.classroom_sessions(id) on delete cascade,
 sender_id uuid not null default auth.uid() references public.profiles(id),
 body text not null check (length(btrim(body)) between 1 and 1500),
 created_at timestamptz not null default now()
);
create index classroom_messages_room_time on public.classroom_messages(room_id, created_at desc, id desc);

create table public.classroom_tools (
 room_id uuid primary key references public.classroom_sessions(id) on delete cascade,
 board text not null default '' check (length(board)<=4000),
 show_pinyin boolean not null default true,
 show_translation boolean not null default true,
 timer_ends_at timestamptz
);

create table public.classroom_vocabulary (
 room_id uuid not null references public.classroom_sessions(id) on delete cascade,
 hanzi text not null check (length(btrim(hanzi)) between 1 and 40),
 pinyin text not null default '' check(length(pinyin)<=120),
 translation text not null default '' check(length(translation)<=240),
 created_at timestamptz not null default now(),
 primary key(room_id,hanzi)
);

alter table public.classroom_messages enable row level security;
alter table public.classroom_tools enable row level security;
alter table public.classroom_vocabulary enable row level security;
revoke all on public.classroom_messages,public.classroom_tools,public.classroom_vocabulary from anon,authenticated;
grant select on public.classroom_messages to authenticated;
grant insert(room_id,body) on public.classroom_messages to authenticated;
grant select,insert,update on public.classroom_tools,public.classroom_vocabulary to authenticated;

create policy participants_read on public.classroom_messages for select to authenticated
using (exists (select 1 from public.classroom_sessions s where s.id=room_id));
create policy participants_post on public.classroom_messages for insert to authenticated
with check (sender_id=(select auth.uid()) and exists (
 select 1 from public.classroom_sessions s where s.id=room_id and s.active
));

create policy participants_read on public.classroom_tools for select to authenticated
using (exists (select 1 from public.classroom_sessions s where s.id=room_id));
create policy teacher_edit on public.classroom_tools for all to authenticated
using (exists (select 1 from public.classroom_sessions s where s.id=room_id and s.active and s.teacher_id=(select auth.uid())))
with check (exists (select 1 from public.classroom_sessions s where s.id=room_id and s.active and s.teacher_id=(select auth.uid())));

create policy participants_read on public.classroom_vocabulary for select to authenticated
using (exists (select 1 from public.classroom_sessions s where s.id=room_id));
create policy teacher_edit on public.classroom_vocabulary for all to authenticated
using (exists (select 1 from public.classroom_sessions s where s.id=room_id and s.active and s.teacher_id=(select auth.uid())))
with check (exists (select 1 from public.classroom_sessions s where s.id=room_id and s.active and s.teacher_id=(select auth.uid())));

alter publication supabase_realtime add table public.classroom_messages,public.classroom_tools,public.classroom_vocabulary;
