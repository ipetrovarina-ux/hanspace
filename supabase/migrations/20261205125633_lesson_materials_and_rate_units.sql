alter table public.student_records add column rate_unit text not null default 'lesson'
  check (rate_unit in ('lesson','hour'));

create policy student_class_materials on public.learning_materials for select to authenticated
using (
  kind in ('presentation','textbook')
  and (student_account_id is null or student_account_id=(select auth.uid()))
  and exists (
    select 1 from public.classroom_sessions c
    where c.teacher_id=learning_materials.teacher_id
      and c.student_account_id=(select auth.uid())
      and c.active
      and (c.lesson -> 'blocks') @> jsonb_build_array(
        jsonb_build_object('type','Материал','material_id',learning_materials.id::text)
      )
  )
);

create policy hanspace_class_material_download on storage.objects for select to authenticated
using (
  bucket_id='hanspace-materials'
  and exists (
    select 1 from public.learning_materials m
    where m.object_path=storage.objects.name
      and m.teacher_id<>(select auth.uid())
  )
);
