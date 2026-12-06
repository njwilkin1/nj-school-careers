-- Read-only catalog inspection. Save its output privately for rollback.
begin read only;

select current_setting('server_version') as server_version;

select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in ('employer_orders','jobs','job_alert_subscribers','jobs_browse','job_imports')
order by table_name, ordinal_position;

select pg_get_functiondef(to_regprocedure(
  'public.record_employer_checkout(text,text,text,text,integer,timestamptz,boolean,boolean,boolean,text,text,text,text,text)'
)) as existing_employer_checkout;

select pg_get_indexdef(to_regclass('public.employer_orders_stripe_payment_unique')) as payment_index;
select pg_get_viewdef(to_regclass('public.jobs_browse'), true) as jobs_browse_definition;

select c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relacl
from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
where ns.nspname = 'public'
  and c.relname in ('employer_orders','job_alert_subscribers','jobs','job_imports','jobs_browse')
order by c.relname;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('employer_orders','job_alert_subscribers','jobs','job_imports')
order by tablename, policyname;

select rolname, rolbypassrls from pg_roles where rolname in ('service_role','anon','authenticated');

select count(*) as duplicate_normalized_subscriber_addresses
from (
  select lower(btrim(email)) from public.job_alert_subscribers
  group by 1 having count(*) > 1
) as duplicates;

select count(*) as duplicate_non_null_stripe_payment_ids
from (
  select stripe_payment_id from public.employer_orders where stripe_payment_id is not null
  group by 1 having count(*) > 1
) as duplicates;

select count(*) as malformed_credit_balances
from public.employer_orders where remaining_posts < 0;

-- Review legacy rows privately. NULL does not by itself establish approval.
select count(*) as manual_jobs_without_publication_status
from public.jobs where status is null;

rollback;
