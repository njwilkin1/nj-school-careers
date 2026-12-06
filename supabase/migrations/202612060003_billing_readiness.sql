begin;

-- Public pages and the browse API use a server role. Direct access would bypass
-- application visibility filters and expose draft rows or employer information.
alter table public.jobs enable row level security;
alter table public.job_imports enable row level security;
revoke all on public.jobs, public.job_imports, public.jobs_browse from public, anon, authenticated;

create function public.billing_dependency_check()
returns text[] language sql stable security invoker set search_path = '' as $$
  select coalesce(array_agg(dep order by dep), '{}'::text[])
  from (
    select dep from unnest(array[
      'public.record_employer_checkout(text,text,text,text,integer,timestamptz,boolean,boolean,boolean,text,text,text,text,text)',
      'public.extend_employer_subscription_access(text,text,timestamptz)',
      'public.sync_priority_billing(text,text,text,text,text,timestamptz,timestamptz)',
      'public.issue_employer_email_challenge(text,text)',
      'public.verify_employer_email_challenge(text,text,text)',
      'public.submit_employer_job(text,uuid,jsonb)'
    ]) as f(dep)
    where to_regprocedure(dep) is null or not has_function_privilege(current_user, to_regprocedure(dep), 'EXECUTE')
    union all
    select dep from unnest(array[
      'public.billing_webhook_receipts', 'public.employer_orders', 'public.jobs',
      'public.jobs_browse', 'public.job_imports', 'public.job_alert_subscribers',
      'public.ended_priority_subscriptions', 'public.employer_email_challenges',
      'public.employer_post_sessions', 'public.employer_job_submissions'
    ]) as r(dep)
    where to_regclass(dep) is null or not has_table_privilege(current_user, to_regclass(dep), 'SELECT')
    union all
    select 'public.employer_orders_stripe_payment_unique'
    where not exists (
      select 1 from pg_index where indexrelid = to_regclass('public.employer_orders_stripe_payment_unique')
        and indisunique and indisvalid and indisready
    )
  ) missing;
$$;

revoke all on function public.billing_dependency_check() from public, anon, authenticated;
grant execute on function public.billing_dependency_check() to service_role;
notify pgrst, 'reload schema';
commit;
