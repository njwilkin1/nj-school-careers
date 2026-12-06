begin;

alter table public.job_alert_subscribers
  add column priority_paid_through timestamptz,
  add column priority_checkout_at timestamptz;

create table public.ended_priority_subscriptions (
  subscription_id text primary key
);
alter table public.ended_priority_subscriptions enable row level security;
revoke all on public.ended_priority_subscriptions from public, anon, authenticated;
grant select, insert on public.ended_priority_subscriptions to service_role;

create function public.sync_priority_billing(
  p_event_id text, p_action text, p_subscription_id text, p_customer_id text,
  p_email text, p_checkout_at timestamptz, p_paid_through timestamptz
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  subscriber public.job_alert_subscribers%rowtype;
  matching_count bigint;
begin
  if p_event_id is null or p_subscription_id is null or p_action is null
    or p_action not in ('checkout', 'renew', 'end')
    or (p_action = 'checkout' and (p_email is null or p_checkout_at is null))
    or (p_action <> 'end' and p_paid_through is null) then
    raise exception 'Invalid Priority billing fields';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('priority-sub:' || p_subscription_id, 0));
  insert into public.billing_webhook_receipts (event_id) values (p_event_id)
    on conflict do nothing;
  if not found then return 'duplicate'; end if;

  if p_action = 'end' then
    insert into public.ended_priority_subscriptions values (p_subscription_id) on conflict do nothing;
    update public.job_alert_subscribers set priority_status = 'free', stripe_subscription_id = null
      where stripe_subscription_id = p_subscription_id;
    return 'ended';
  end if;

  if exists (select 1 from public.ended_priority_subscriptions where subscription_id = p_subscription_id) then
    return 'ended';
  end if;

  if p_action = 'renew' then
    update public.job_alert_subscribers
      set priority_paid_through = greatest(priority_paid_through, p_paid_through)
      where stripe_subscription_id = p_subscription_id and priority_status = 'active';
    if found then return 'updated'; end if;
    delete from public.billing_webhook_receipts where event_id = p_event_id;
    return 'unmatched';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('priority-email:' || lower(btrim(p_email)), 0));
  select count(*) into matching_count from public.job_alert_subscribers
    where lower(btrim(email)) = lower(btrim(p_email));
  if matching_count > 1 then raise exception 'Ambiguous subscriber address'; end if;

  select * into subscriber from public.job_alert_subscribers
    where lower(btrim(email)) = lower(btrim(p_email)) for update;
  if not found then
    insert into public.job_alert_subscribers (email, county, keyword, job_type,
      priority_status, stripe_customer_id, stripe_subscription_id, priority_checkout_at, priority_paid_through)
    values (lower(btrim(p_email)), null, null, null,
      'active', p_customer_id, p_subscription_id, p_checkout_at, p_paid_through);
    return 'updated';
  end if;

  if subscriber.priority_checkout_at >= p_checkout_at and
    subscriber.stripe_subscription_id is distinct from p_subscription_id then
    return 'superseded';
  end if;

  update public.job_alert_subscribers
    set priority_status = 'active', stripe_customer_id = p_customer_id,
      stripe_subscription_id = p_subscription_id,
      priority_checkout_at = greatest(priority_checkout_at, p_checkout_at),
      priority_paid_through = case when stripe_subscription_id = p_subscription_id
        then greatest(priority_paid_through, p_paid_through) else p_paid_through end
    where id = subscriber.id;
  return 'updated';
end $$;

revoke all on function public.sync_priority_billing(text,text,text,text,text,timestamptz,timestamptz)
  from public, anon, authenticated;
grant execute on function public.sync_priority_billing(text,text,text,text,text,timestamptz,timestamptz)
  to service_role;

notify pgrst, 'reload schema';
commit;
