-- Synthetic schema derived from repository reads/writes and the incident signature.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.employer_orders (
  id bigint generated always as identity primary key,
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
  employer_order_id bigint references public.employer_orders, is_featured boolean, is_urgent boolean,
  slug text unique, status text
);
create table public.job_imports (id bigint primary key);
create view public.jobs_browse as select id, title from public.jobs where status = 'published';
create table public.job_alert_subscribers (
  id bigint generated always as identity primary key,
  email text unique not null, county text, keyword text, job_type text, priority_status text,
  stripe_customer_id text, stripe_subscription_id text
);

grant select, insert, update, delete on all tables in schema public to service_role;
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
