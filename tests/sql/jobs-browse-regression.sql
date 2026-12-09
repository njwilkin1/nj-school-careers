begin;
set local role service_role;

insert into public.jobs
  (slug, title, district, status, posted, employer_order_id, is_featured, is_urgent, "applyUrl")
values
  ('paid-standard', ' Algebra Teacher ', 'District A', 'published', '2026-01-01',
   (select id from public.employer_orders where employer_email = 'po@example.invalid'),
   false, false, 'https://apply.example.invalid/paid'),
  ('paid-featured', 'Counselor', 'District A', 'published', '2026-01-01', null, true, false, null),
  ('paid-urgent', 'Principal', 'District A', 'published', '2026-01-01', null, false, true, null),
  ('pending-paid', 'Nurse', 'District A', 'pending', '2026-02-01', null, false, true, null),
  ('null-paid', 'Art Teacher', 'District A', null, '2026-02-01', null, true, false, null),
  ('rejected-paid', 'Coach', 'District A', 'rejected', '2026-02-01', null, true, false, null),
  ('legacy-approved', ' Librarian', 'District A', 'published', '2026-01-01', null, null, null, null),
  ('legacy-unreviewed', 'Aide', 'District A', null, '2026-01-01', null, null, null, null),
  ('organic-duplicate', 'Custodian', 'District A', 'published', '2026-02-01', null, false, false, null);

insert into public.job_imports (id, title, district, status, posted, "applyUrl")
values
  (101, 'algebra teacher', 'district a ', 'new', '2026-02-01', 'https://apply.example.invalid/import'),
  (102, 'Counselor', 'District A', 'published', '2026-02-01', null),
  (103, 'Principal', 'District A', null, '2026-02-01', null),
  (104, 'Nurse', 'District A', 'new', '2026-01-01', null),
  (105, 'Art Teacher', 'District A', 'published', '2026-01-01', null),
  (106, 'Coach', 'District A', null, '2026-01-01', null),
  (107, 'Custodian', 'District A', 'new', '2026-01-01', null),
  (108, 'Algebra Teacher', 'District B', 'new', '2026-02-01', null),
  (109, 'Private Import', 'District A', 'pending', '2026-02-01', null),
  (111, 'Custodian', 'District A', 'new', '2025-12-31', null);

update public.job_imports set city = 'Trenton', location = 'Mercer',
  county = 'Mercer County', position_type = 'Full Time', type = 'Other', date_posted = '2026-01-02'
where id = 104;

do $$
begin
  assert (select array_agg(job_key::text order by job_key::text) from public.jobs_browse)
    = array['104','105','106','107','108','legacy-approved','paid-featured','paid-standard','paid-urgent'];
  assert (select apply_url = 'https://apply.example.invalid/paid'
    from public.jobs_browse where job_key = 'paid-standard');
  assert (select is_featured and not is_urgent from public.jobs_browse where job_key = 'paid-featured');
  assert (select is_urgent and not is_featured and category = 'Administrator'
    from public.jobs_browse where job_key = 'paid-urgent');
  assert (select status = 'used' from public.employer_orders where employer_email = 'po@example.invalid');
  assert (select source_type = 'imported' and source_id = '104' and location = 'Trenton'
      and county = 'Mercer' and type = 'Full Time' and posted = date '2026-01-02' and category = 'Special Services'
    from public.jobs_browse where job_key = '104');
  assert not has_table_privilege('anon','public.jobs_browse','SELECT');
  assert not has_table_privilege('authenticated','public.jobs_browse','SELECT');
end $$;

-- A normal import write remains visible after migration. A reviewed manual NULL
-- becomes visible only when the operator explicitly sets its status to published.
insert into public.job_imports (id, title, district, status) values (110, 'New Import', 'District A', 'new');
update public.jobs set status = 'published' where slug = 'legacy-unreviewed';
update public.jobs set status = 'pending' where slug = 'paid-standard';

do $$
begin
  assert exists (select 1 from public.jobs_browse where job_key = '110');
  assert exists (select 1 from public.jobs_browse where job_key = 'legacy-unreviewed');
  assert exists (select 1 from public.jobs_browse where job_key = '101');
  assert not exists (select 1 from public.jobs_browse where job_key = 'paid-standard');
end $$;

rollback;
