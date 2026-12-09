-- Synthetic schema derived from repository reads/writes and the incident signature.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.employer_orders (
  id uuid primary key default gen_random_uuid(),
  employer_email text not null, employer_name text, plan_type text, remaining_posts integer,
  unlimited_until timestamptz, has_featured boolean, has_urgent boolean, has_social boolean,
  stripe_payment_id text, stripe_customer_id text, stripe_subscription_id text,
  payment_method text, notes text, status text
);
create table public.jobs (
  id bigint generated always as identity primary key,
  title text not null, district text, city text, county text, location text, type text, posted date,
  closing_date date, salary_range text, benefits text, job_description text, "applyUrl" text,
  contact_name text, contact_title text, contact_email text, employer_email text,
  employer_order_id uuid references public.employer_orders, is_featured boolean, is_urgent boolean,
  slug text unique, status text, created_at timestamptz
);
create table public.job_imports (
  id bigint primary key, title text, district text, city text, location text,
  county text, type text, position_type text, posted date,
  date_posted date, "applyUrl" text, status text, created_at timestamptz
);

-- Model the reported pre-migration visibility and import-first deduplication.
create view public.jobs_browse as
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
    coalesce(j.is_urgent, false) as is_urgent
  from public.jobs j
  where j.status = 'published' or j.status is null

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
    false as is_urgent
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
    case when source_type = 'imported' then 0 else 1 end, posted desc nulls last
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
create table public.job_alert_subscribers (
  id bigint generated always as identity primary key,
  email text unique not null, county text, keyword text, job_type text, priority_status text,
  stripe_customer_id text, stripe_subscription_id text
);

grant select, insert, update, delete on all tables in schema public to service_role;
grant select on public.jobs_browse to anon, authenticated;
grant usage, select on all sequences in schema public to service_role;

create unique index employer_orders_stripe_payment_unique on public.employer_orders (stripe_payment_id);
create function public.record_employer_checkout(
  p_event_id text, p_employer_name text, p_employer_email text, p_plan_type text,
  p_remaining_posts integer, p_unlimited_until timestamptz, p_has_featured boolean,
  p_has_urgent boolean, p_has_social boolean, p_stripe_payment_id text,
  p_stripe_customer_id text, p_stripe_subscription_id text, p_payment_method text, p_notes text
) returns text language sql as 'select ''created''::text';

insert into public.employer_orders (employer_email, stripe_payment_id, remaining_posts, payment_method, status)
  values ('purchased@example.invalid','pi_legacy',1,'stripe','active'),
    ('po@example.invalid',null,1,'purchase_order','active'),
    ('blocked@example.invalid',null,2,'purchase_order','expired');
insert into public.employer_orders (employer_email, stripe_subscription_id, unlimited_until, status)
  values ('legacy-sub@example.invalid','sub_old',now() + interval '5 days','active');
insert into public.job_alert_subscribers (email, keyword, priority_status)
  values ('priority@example.invalid','music','free');
