-- Apply with an application deployment window. See docs/reliability-audit.md.
begin;

-- Require the incident index to have the documented semantics, even if it already exists.
create unique index if not exists employer_orders_stripe_payment_unique
  on public.employer_orders (stripe_payment_id);

do $$
begin
  if not exists (
    select 1 from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attname = 'stripe_payment_id'
    where i.indexrelid = 'public.employer_orders_stripe_payment_unique'::regclass
      and i.indrelid = 'public.employer_orders'::regclass
      and i.indisunique and i.indisvalid and i.indisready and i.indimmediate and not i.indnullsnotdistinct
      and i.indnkeyatts = 1 and i.indkey[0] = a.attnum
      and i.indpred is null and i.indexprs is null
  ) then
    raise exception 'Unexpected employer_orders_stripe_payment_unique definition. Review before migrating.';
  end if;
end $$;

create table public.billing_webhook_receipts (
  event_id text primary key,
  fulfilled_at timestamptz not null default now()
);

create table public.employer_email_challenges (
  email text primary key,
  code_hash text not null,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  failed_attempts integer not null default 0
);

create table public.employer_post_sessions (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null
);
create index employer_post_sessions_expiry on public.employer_post_sessions (expires_at);

create table public.employer_job_submissions (
  email text not null,
  request_id uuid not null,
  payload_hash text not null,
  result jsonb not null,
  primary key (email, request_id)
);

alter table public.billing_webhook_receipts enable row level security;
alter table public.employer_email_challenges enable row level security;
alter table public.employer_post_sessions enable row level security;
alter table public.employer_job_submissions enable row level security;

-- The application reads these tables through server routes using service_role.
alter table public.employer_orders enable row level security;
alter table public.job_alert_subscribers enable row level security;
revoke all on public.employer_orders, public.job_alert_subscribers,
  public.billing_webhook_receipts, public.employer_email_challenges,
  public.employer_post_sessions, public.employer_job_submissions from public, anon, authenticated;
grant select, insert, update, delete on public.employer_orders, public.job_alert_subscribers,
  public.billing_webhook_receipts, public.employer_email_challenges,
  public.employer_post_sessions, public.employer_job_submissions to service_role;

-- Keep this signature and result compatible with the incident repair.
create or replace function public.record_employer_checkout(
  p_event_id text, p_employer_name text, p_employer_email text, p_plan_type text,
  p_remaining_posts integer, p_unlimited_until timestamptz, p_has_featured boolean,
  p_has_urgent boolean, p_has_social boolean, p_stripe_payment_id text,
  p_stripe_customer_id text, p_stripe_subscription_id text, p_payment_method text,
  p_notes text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  new_order public.employer_orders%rowtype;
  inserted integer;
begin
  if nullif(btrim(p_event_id), '') is null or nullif(btrim(p_stripe_payment_id), '') is null
    or nullif(btrim(p_employer_email), '') is null or p_payment_method is distinct from 'stripe'
    or (coalesce(p_remaining_posts, 0) <= 0 and p_unlimited_until is null)
    or p_remaining_posts < 0 then
    raise exception 'Invalid employer checkout';
  end if;
  insert into public.billing_webhook_receipts (event_id) values (p_event_id)
    on conflict do nothing;
  if not found then return 'duplicate'; end if;

  select * into new_order from jsonb_populate_record(null::public.employer_orders,
    jsonb_build_object('employer_name', p_employer_name, 'employer_email', lower(btrim(p_employer_email)),
      'plan_type', p_plan_type, 'remaining_posts', p_remaining_posts,
      'unlimited_until', p_unlimited_until, 'has_featured', p_has_featured,
      'has_urgent', p_has_urgent, 'has_social', p_has_social, 'stripe_payment_id', p_stripe_payment_id,
      'stripe_customer_id', p_stripe_customer_id, 'stripe_subscription_id', p_stripe_subscription_id,
      'payment_method', p_payment_method, 'notes', p_notes, 'status', 'active'));

  insert into public.employer_orders (
    employer_name, employer_email, plan_type, remaining_posts, unlimited_until,
    has_featured, has_urgent, has_social, stripe_payment_id, stripe_customer_id,
    stripe_subscription_id, payment_method, notes, status
  ) values (
    new_order.employer_name, new_order.employer_email, new_order.plan_type,
    new_order.remaining_posts, new_order.unlimited_until, new_order.has_featured,
    new_order.has_urgent, new_order.has_social, new_order.stripe_payment_id,
    new_order.stripe_customer_id, new_order.stripe_subscription_id, new_order.payment_method,
    new_order.notes, new_order.status
  ) on conflict (stripe_payment_id) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 0 then return 'duplicate'; end if;
  return 'created';
end $$;

create function public.extend_employer_subscription_access(
  p_event_id text, p_stripe_subscription_id text, p_period_end timestamptz
) returns text language plpgsql security invoker set search_path = '' as $$
begin
  if p_event_id is null or p_stripe_subscription_id is null or p_period_end is null then
    raise exception 'Missing subscription renewal fields';
  end if;
  insert into public.billing_webhook_receipts (event_id) values (p_event_id)
    on conflict do nothing;
  if not found then return 'duplicate'; end if;
  update public.employer_orders
    set unlimited_until = greatest(unlimited_until, p_period_end),
        status = case when p_period_end > now() then 'active' else status end
    where stripe_subscription_id = p_stripe_subscription_id and status in ('active', 'expired')
      and (remaining_posts is null or unlimited_until is not null);
  if found then return 'extended'; end if;
  delete from public.billing_webhook_receipts where event_id = p_event_id;
  return 'unmatched';
end $$;

create function public.issue_employer_email_challenge(p_email text, p_code_hash text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('employer-code:' || p_email, 0));
  if not exists (select 1 from public.employer_orders
    where lower(btrim(employer_email)) = p_email and status = 'active'
      and (remaining_posts > 0 or unlimited_until > now())) then
    return false;
  end if;
  -- Cleanup is incremental for active addresses. A private deployment-only maintenance
  -- query can remove other expired entries if volume warrants it.
  delete from public.employer_post_sessions where email = p_email and expires_at <= now();
  insert into public.employer_email_challenges (email, code_hash, expires_at)
    values (p_email, p_code_hash, now() + interval '15 minutes')
  on conflict (email) do update set code_hash = excluded.code_hash,
    expires_at = excluded.expires_at, issued_at = now(), failed_attempts = 0
    where public.employer_email_challenges.issued_at <= now() - interval '2 minutes'
      and (public.employer_email_challenges.failed_attempts < 5
        or public.employer_email_challenges.expires_at <= now());
  return found;
end $$;

create function public.verify_employer_email_challenge(
  p_email text, p_code_hash text, p_session_hash text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare challenge public.employer_email_challenges%rowtype;
begin
  select * into challenge from public.employer_email_challenges
    where email = p_email and expires_at > now() and failed_attempts < 5 for update;
  if not found then return false; end if;
  if challenge.code_hash is distinct from p_code_hash then
    update public.employer_email_challenges set failed_attempts = failed_attempts + 1
      where email = p_email;
    return false;
  end if;
  -- Keep the issue timestamp for the resend cooldown while making the code single-use.
  update public.employer_email_challenges set expires_at = now() where email = p_email;
  insert into public.employer_post_sessions (token_hash, email, expires_at)
    values (p_session_hash, p_email, now() + interval '8 hours');
  return true;
end $$;

create function public.submit_employer_job(p_session_hash text, p_request_id uuid, p_job jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_email text;
  selected_order public.employer_orders%rowtype;
  submitted_job public.jobs%rowtype;
  previous public.employer_job_submissions%rowtype;
  fingerprint text := encode(sha256(convert_to(p_job::text, 'UTF8')), 'hex');
  result jsonb;
begin
  select email into owner_email from public.employer_post_sessions
    where token_hash = p_session_hash and expires_at > now();
  if not found then return jsonb_build_object('status', 'unauthorized'); end if;

  -- Serialize retries for this email across even different app instances and sessions.
  perform pg_advisory_xact_lock(hashtextextended('employer-submit:' || owner_email, 0));
  select * into previous from public.employer_job_submissions
    where email = owner_email and request_id = p_request_id;
  if found then
    if previous.payload_hash <> fingerprint then return jsonb_build_object('status', 'conflict'); end if;
    return previous.result || jsonb_build_object('status', 'duplicate');
  end if;

  select * into selected_order from public.employer_orders
    where lower(btrim(employer_email)) = owner_email and status = 'active'
      and (remaining_posts > 0 or unlimited_until > now())
    order by case when remaining_posts > 0 then 0 else 1 end, id
    limit 1 for update;
  if not found then return jsonb_build_object('status', 'no_credit'); end if;

  select * into submitted_job from jsonb_populate_record(null::public.jobs, p_job);
  insert into public.jobs (
    title, district, city, county, location, type, posted, closing_date, salary_range,
    benefits, job_description, "applyUrl", contact_name, contact_title, contact_email,
    employer_email, employer_order_id, is_featured, is_urgent, slug, status
  ) values (
    submitted_job.title, submitted_job.district, submitted_job.city, submitted_job.county,
    submitted_job.location, submitted_job.type, submitted_job.posted, submitted_job.closing_date,
    submitted_job.salary_range, submitted_job.benefits, submitted_job.job_description,
    submitted_job."applyUrl", submitted_job.contact_name, submitted_job.contact_title,
    submitted_job.contact_email, owner_email, selected_order.id,
    coalesce(selected_order.has_featured, false), coalesce(selected_order.has_urgent, false),
    left(submitted_job.slug, 120) || '-' || p_request_id::text, 'pending'
  );

  if selected_order.remaining_posts > 0 then
    update public.employer_orders set remaining_posts = remaining_posts - 1,
      status = case when remaining_posts = 1 and (unlimited_until is null or unlimited_until <= now())
        then 'used' else status end
      where id = selected_order.id;
  end if;
  result := jsonb_build_object('status', 'created');
  insert into public.employer_job_submissions (email, request_id, payload_hash, result)
    values (owner_email, p_request_id, fingerprint, result);
  return result;
end $$;

revoke all on function
  public.record_employer_checkout(text,text,text,text,integer,timestamptz,boolean,boolean,boolean,text,text,text,text,text),
  public.extend_employer_subscription_access(text,text,timestamptz),
  public.issue_employer_email_challenge(text,text),
  public.verify_employer_email_challenge(text,text,text),
  public.submit_employer_job(text,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function
  public.record_employer_checkout(text,text,text,text,integer,timestamptz,boolean,boolean,boolean,text,text,text,text,text),
  public.extend_employer_subscription_access(text,text,timestamptz),
  public.issue_employer_email_challenge(text,text),
  public.verify_employer_email_challenge(text,text,text),
  public.submit_employer_job(text,uuid,jsonb)
  to service_role;

notify pgrst, 'reload schema';
commit;
