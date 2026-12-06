set role service_role;

do $$
declare result text;
begin
  assert public.billing_dependency_check() = '{}'::text[];
  assert not has_table_privilege('anon','public.employer_orders','SELECT');
  assert not has_function_privilege('authenticated','public.submit_employer_job(text,uuid,jsonb)','EXECUTE');

  result := public.record_employer_checkout('evt_legacy','Fixture','purchased@example.invalid','single_job',
    1,null,false,false,false,'pi_legacy',null,null,'stripe','fixture');
  assert result = 'duplicate';
  assert (select count(*) from public.employer_orders where stripe_payment_id = 'pi_legacy') = 1;

  result := public.extend_employer_subscription_access('evt_old','sub_old',now() + interval '15 days');
  assert result = 'extended';
  assert public.extend_employer_subscription_access('evt_old','sub_old',now() + interval '20 days') = 'duplicate';
  assert public.extend_employer_subscription_access('evt_older','sub_old',now() + interval '1 day') = 'extended';
  assert (select unlimited_until > now() + interval '14 days' from public.employer_orders where stripe_subscription_id = 'sub_old');
  assert public.extend_employer_subscription_access('evt_missing','sub_missing',now()) = 'unmatched';
  assert not exists (select 1 from public.billing_webhook_receipts where event_id = 'evt_missing');

  assert not public.issue_employer_email_challenge('blocked@example.invalid','fixture');
  assert not public.issue_employer_email_challenge('unknown@example.invalid','fixture');
  assert public.issue_employer_email_challenge('po@example.invalid','correct-code-hash');
  assert not public.issue_employer_email_challenge('po@example.invalid','replacement-hash');
  assert not public.verify_employer_email_challenge('po@example.invalid','wrong-hash','unauthorized-token');
  assert public.verify_employer_email_challenge('po@example.invalid','correct-code-hash','session-fixture');
  assert not public.verify_employer_email_challenge('po@example.invalid','correct-code-hash','replayed-token');
  assert public.submit_employer_job('unauthorized-token','10000000-0000-4000-8000-000000000001','{}')->>'status' = 'unauthorized';

  begin
    perform public.submit_employer_job('session-fixture','10000000-0000-4000-8000-000000000001','{}');
    raise exception 'Missing job should fail';
  exception when not_null_violation then null;
  end;
  assert (select remaining_posts from public.employer_orders where employer_email = 'po@example.invalid') = 1;
end $$;

do $$
begin
  assert public.sync_priority_billing('evt_early','renew','sub_priority',null,null,null,now()) = 'unmatched';
  assert public.sync_priority_billing('evt_priority','checkout','sub_priority','cus_fixture','priority@example.invalid',
    now(),now()+interval '20 days') = 'updated';
  assert public.sync_priority_billing('evt_priority','checkout','sub_priority','cus_fixture','priority@example.invalid',
    now(),now()+interval '30 days') = 'duplicate';
  assert public.sync_priority_billing('evt_early','renew','sub_priority',null,null,null,
    now()+interval '40 days') = 'updated';
  assert (select priority_paid_through > now()+interval '39 days' and keyword = 'music'
    from public.job_alert_subscribers where email = 'priority@example.invalid');
  assert public.sync_priority_billing('evt_end','end','sub_priority',null,null,null,null) = 'ended';
  assert public.sync_priority_billing('evt_late','checkout','sub_priority','cus_fixture','priority@example.invalid',
    now(),now()+interval '20 days') = 'ended';
  assert (select priority_status = 'free' from public.job_alert_subscribers where email = 'priority@example.invalid');
end $$;
