import assert from "node:assert/strict";
import test from "node:test";
import Stripe from "stripe";

const app = "http://127.0.0.1:3100";
const mock = "http://127.0.0.1:43181";
const cronHeaders = { authorization: "Bearer audit-local-cron" };

function request(path, options = {}, base = app) {
  return fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(20_000), ...options });
}

function post(data, headers = {}) {
  return { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data) };
}

function event(id, type, object) {
  return { id: "evt_" + id, type, livemode: false, data: { object } };
}

function pay(id, options = {}) {
  return {
    id: "cs_test_" + id, mode: "payment", payment_status: "paid", payment_intent: "pi_" + id,
    customer: "cus_fixture", customer_details: { email: "payroll@example.invalid" }, created: 1_800_000_000,
    ...options,
  };
}

function webhook(e) {
  const payload = JSON.stringify(e);
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_audit_placeholder" });
  return request("/api/stripe-webhook", {
    method: "POST", headers: { "stripe-signature": signature }, body: payload,
  });
}

async function state() {
  return (await request("/audit/billing-state", {}, mock)).json();
}

test("signed Stripe delivery fulfills the visible products and delayed payments only after payment", async () => {
  assert.equal((await request("/api/stripe-webhook", { method: "POST", body: "{}" })).status, 400);
  for (const [name, featured, urgent] of [["standard",false,false],["featured",true,false],["urgent",false,true]]) {
    const paid = event(name, "checkout.session.completed", pay(name));
    assert.equal((await webhook(paid)).status, 200);
    assert.equal((await (await webhook(paid)).json()).result, "duplicate");
    const order = (await state()).payments.find((row) => row.p_stripe_payment_id === "pi_" + name);
    assert.equal(order.p_remaining_posts, 1);
    assert.equal(order.p_has_featured, featured);
    assert.equal(order.p_has_urgent, urgent);
  }
  const delayed = pay("standard", { payment_intent: "pi_async", payment_status: "unpaid" });
  assert.equal((await webhook(event("await", "checkout.session.completed", delayed))).status, 200);
  assert.equal((await webhook(event("fail", "checkout.session.async_payment_failed", delayed))).status, 200);
  assert.ok(!(await state()).payments.some((row) => row.p_stripe_payment_id === "pi_async"));
  assert.equal((await webhook(event("async", "checkout.session.async_payment_succeeded", {
    ...delayed, payment_status: "paid",
  }))).status, 200);
  assert.ok((await state()).payments.some((row) => row.p_stripe_payment_id === "pi_async"));
});

test("webhook failures are retriable, generic to callers and notify operators", async () => {
  assert.equal((await webhook(event("bad", "checkout.session.completed", pay("standard", { customer_details: null })))).status, 500);
  assert.equal((await webhook(event("unknown", "checkout.session.completed", pay("unknown")))).status, 500);
  await request("/audit/billing-controls", post({ suppressCheckout: true }), mock);
  const retried = event("retry", "checkout.session.completed", pay("standard", { payment_intent: "pi_retry" }));
  const failed = await webhook(retried);
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: "Stripe fulfillment failed" });
  assert.ok((await state()).mail.some((item) => item.text?.includes("evt_retry") && !item.text.includes("payroll")));
  await request("/audit/billing-controls", post({}), mock);
  assert.equal((await webhook(retried)).status, 200);
});

test("Priority purchase, renewal and cancellation use the subscription workflow", async () => {
  const checkout = pay("audit_paid", { mode: "subscription", subscription: "sub_fixture", invoice: "in_fixture" });
  assert.equal((await webhook(event("priority", "checkout.session.completed", checkout))).status, 200);
  const invoice = { id: "in_fixture", billing_reason: "subscription_cycle", parent: { subscription_details: {
    subscription: "sub_fixture",
  } } };
  assert.equal((await webhook(event("renew_failed", "invoice.payment_failed", invoice))).status, 200);
  assert.equal((await webhook(event("renew", "invoice.paid", invoice))).status, 200);
  assert.ok((await state()).receipts.includes("evt_renew"));
  assert.equal((await webhook(event("cancel", "customer.subscription.deleted", { id: "sub_fixture" }))).status, 200);
  assert.equal((await state()).priority, false);
});

test("employer posting requires email proof and uses the server session and retry key", async () => {
  assert.equal((await request("/api/jobs", post({ employerEmail: "payroll@example.invalid" }))).status, 403);
  for (const email of ["unknown@example.invalid", "payroll@example.invalid"]) {
    const response = await request("/api/employer-access", post({ action: "request", email }));
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { message: "If posting access is available, we sent a verification code." });
  }
  const address = "payroll@example.invalid";
  const sent = (await state()).mail.find((item) => item.to === address && item.text?.includes("verification code"));
  const code = sent?.text.match(/\b[A-F0-9]{12}\b/)?.[0];
  assert.ok(code);
  assert.equal((await request("/api/employer-access", post({ action: "verify", email: address, code: "AAAAAAAAAAAA" }))).status, 403);
  const verify = await request("/api/employer-access", post({ action: "verify", email: address, code }));
  assert.equal(verify.status, 200);
  const setCookie = verify.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /SameSite=strict/i);
  const cookie = setCookie.split(";")[0];
  assert.equal((await request("/api/employer-access", post({ action: "verify", email: address, code }))).status, 403);

  const job = {
    requestId: "10000000-0000-4000-8000-000000000001", title: "Fixture Teacher", district: "Fixture District",
    city: "Trenton", county: "Mercer", type: "Full Time", salary: "$50,000", benefits: "Healthcare",
    description: "Fixture position.", applyUrl: "https://apply.example.invalid/", contactName: "Fixture",
    contactTitle: "HR", contactEmail: address,
  };
  assert.equal((await request("/api/jobs", post(job, { cookie, origin: "https://other.example.invalid" }))).status, 403);
  assert.equal((await request("/api/jobs", post(job, { cookie }))).status, 200);
  assert.equal((await request("/api/jobs", post(job, { cookie }))).status, 200);
  assert.equal((await request("/api/jobs/123/approve", post({}))).status, 401);
  assert.equal((await request("/api/admin/toggle-featured", post({}))).status, 401);
});

test("authenticated reconciliation reports unfulfilled payments without creating credits", async () => {
  const path = "/api/cron/reconcile-payments";
  assert.equal((await request(path)).status, 401);
  const preflight = await request(path + "?check=dependencies", { headers: cronHeaders });
  assert.deepEqual(await preflight.json(), { ready: true, missing: [] });
  const events = [
    event("existing", "checkout.session.completed", pay("standard")),
    event("missing", "checkout.session.async_payment_succeeded", pay("urgent", { payment_intent: "pi_missing" })),
  ];
  await request("/audit/billing-controls", post({ events }), mock);
  const response = await request(path, { headers: cronHeaders });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).missing.map((item) => item.id), ["evt_missing"]);
  assert.ok(!(await state()).payments.some((row) => row.p_stripe_payment_id === "pi_missing"));
});
