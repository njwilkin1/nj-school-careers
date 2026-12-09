begin;

-- Keep the existing browse-view contract and import rules. NULL manual status
-- is ambiguous and must be reviewed and explicitly published by an operator.
create or replace view public.jobs_browse as
with combined as (
  select j.id::text as source_id,
    'manual'::text as source_type,
    j.slug as job_key,
    j.title,
    j.district,
    coalesce(j.city, j.location, '') as location,
    trim(regexp_replace(coalesce(j.county, ''), '\s+County$', '', 'i')) as county,
    coalesce(j.type, '') as type,
    coalesce(j.posted, j.created_at::date) as posted,
    coalesce(j."applyUrl", '') as apply_url,
    coalesce(j.is_featured, false) as is_featured,
    coalesce(j.is_urgent, false) as is_urgent,
    case
      -- Placement flags also cover existing listings promoted by an admin.
      -- A linked order still counts after its posting credit has been used.
      when j.is_featured or j.is_urgent or exists (
        select 1 from public.employer_orders o where o.id = j.employer_order_id
      ) then 0
      else 2
    end as source_rank
  from public.jobs j
  where j.status = 'published'

  union all

  select i.id::text as source_id,
    'imported'::text as source_type,
    i.id::text as job_key,
    i.title,
    i.district,
    coalesce(i.city, i.location, '') as location,
    trim(regexp_replace(coalesce(i.county, ''), '\s+County$', '', 'i')) as county,
    coalesce(i.position_type, i.type, '') as type,
    coalesce(i.date_posted, i.posted, i.created_at::date) as posted,
    coalesce(i."applyUrl", '') as apply_url,
    false as is_featured,
    false as is_urgent,
    1 as source_rank
  from public.job_imports i
  where i.status in ('new', 'published') or i.status is null
), deduped as (
  select distinct on (
    lower(trim(coalesce(title, ''))), lower(trim(coalesce(district, '')))
  )
    source_id, source_type, job_key, title, district, location, county, type, posted,
    apply_url, is_featured, is_urgent
  from combined
  order by lower(trim(coalesce(title, ''))), lower(trim(coalesce(district, ''))),
    source_rank, is_urgent desc, is_featured desc, posted desc nulls last
)
select source_id, source_type, job_key, title, district, location, county, type, posted,
  apply_url, is_featured, is_urgent,
  case
    when lower(title) like '%coach%' then 'Coaching'
    when lower(title) like '%substitute%' then 'Substitute'
    when lower(title) like '%principal%' or lower(title) like '%director%'
      or lower(title) like '%supervisor%' or lower(title) like '%administrator%' then 'Administrator'
    when lower(title) like '%counselor%' or lower(title) like '%nurse%'
      or lower(title) like '%social worker%' or lower(title) like '%child study%' then 'Special Services'
    when lower(title) like '%secretary%' or lower(title) like '%aide%'
      or lower(title) like '%paraprofessional%' or lower(title) like '%clerk%' then 'Support Staff'
    else 'Teacher'
  end as category
from deduped;

notify pgrst, 'reload schema';
commit;
