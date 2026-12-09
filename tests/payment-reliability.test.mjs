import assert from "node:assert/strict";
import test from "node:test";
import {
  checkoutPaymentId, checkoutProduct, invoiceSubscriptionId, isPaidCheckoutSession,
  paidInvoicePeriod, recordEmployerCheckout,
} from "../app/api/stripe-webhook/employer-billing.ts";
import {
  employerCode, hashEmployerCode, hashEmployerSession, normalizeEmployerEmail, opaqueToken,
} from "../app/lib/employer-access.ts";
import { createUnsubscribeUrl, validUnsubscribeToken } from "../app/lib/alert-unsubscribe.ts";

const checkout = {
  id: "cs_test_fixture", mode: "payment", payment_status: "paid",
  payment_intent: { id: "pi_fixture" }, customer: { id: "cus_fixture" },
  customer_details: { name: "Fixture Employer", email: "employer@example.invalid" },
};

for (const [name, cents, featured, urgent] of [
  ["Standard Job Posting", 14900, false, false],
  ["Featured Job Visibility", 7900, true, false],
  ["Urgent Hiring Promotion", 14900, false, true],
]) {
  test(name + " records one posting credit with the purchased placement", async () => {
    const rpc = async (functionName, args) => {
      assert.equal(functionName, "record_employer_checkout");
      assert.equal(args.p_remaining_posts, 1);
      assert.equal(args.p_employer_email, "employer@example.invalid");
      assert.equal(args.p_event_id, "evt_fixture");
      assert.equal(args.p_stripe_payment_id, "pi_fixture");
      assert.equal(args.p_stripe_customer_id, "cus_fixture");
      assert.equal(args.p_has_featured, featured);
      assert.equal(args.p_has_urgent, urgent);
      return { data: "created", error: null };
    };
    assert.equal(await recordEmployerCheckout(rpc, "evt_fixture", checkout,
      { name, cents, currency: "usd", quantity: 1, hasMore: false }, "employer@example.invalid"), "created");
  });
}

test("checkout identification fails closed on malformed bundles, price, currency and mode", () => {
  const standard = { name: "Standard Job Posting", cents: 14900, currency: "usd", quantity: 1, hasMore: false };
  for (const patch of [
    { name: "" }, { name: "Other Standard Job Posting" }, { cents: 7900 }, { currency: "eur" },
    { quantity: 2 }, { hasMore: true },
  ]) assert.throws(() => checkoutProduct({ ...standard, ...patch }, "payment"));
  assert.throws(() => checkoutProduct(standard, "subscription"));
  assert.equal(checkoutProduct({ ...standard, name: "Priority Job Alerts" }, "subscription"), "priority");
  assert.throws(() => checkoutProduct({ ...standard, name: "Priority Job Alerts" }, "payment"));
  assert.equal(checkoutPaymentId({ ...checkout, payment_intent: null }), checkout.id);
  assert.equal(isPaidCheckoutSession(checkout), true);
  assert.equal(isPaidCheckoutSession({ ...checkout, payment_status: "unpaid" }), false);
});

test("fulfillment requires an affirmative RPC result and permits idempotent replay", async () => {
  const item = { name: "Standard Job Posting", cents: 14900, currency: "usd", quantity: 1, hasMore: false };
  for (const response of [{ data: null, error: { code: "PGRST202" } }, { data: "ignored", error: null }]) {
    await assert.rejects(recordEmployerCheckout(async () => response, "evt_fixture", checkout, item,
      "employer@example.invalid"), /record_employer_checkout_failed/);
  }
  const duplicate = async () => ({ data: "duplicate", error: null });
  assert.equal(await recordEmployerCheckout(duplicate, "evt_fixture", checkout, item, "employer@example.invalid"), "duplicate");
});

test("renewal derives entitlement only from matching recurring invoice periods", () => {
  const modern = { parent: { subscription_details: { subscription: { id: "sub_fixture" } } } };
  assert.equal(invoiceSubscriptionId(modern), "sub_fixture");
  assert.equal(invoiceSubscriptionId({ subscription: "sub_legacy" }), "sub_legacy");
  const end = 1_900_000_000;
  const line = {
    amount: 100, parent: { subscription_item_details: { subscription: "sub_fixture", proration: false } },
    period: { start: end - 86400, end },
  };
  const proration = {
    ...line, parent: { subscription_item_details: { subscription: "sub_fixture", proration: true } },
    period: { start: end, end: end + 5000 },
  };
  assert.equal(paidInvoicePeriod([line, proration], "sub_fixture"), new Date(end * 1000).toISOString());
  assert.throws(() => paidInvoicePeriod([proration], "sub_fixture"));
  assert.throws(() => paidInvoicePeriod([line], "sub_other"));
});

test("email normalization, posting tokens and unsubscribe signatures use separate scopes", () => {
  assert.equal(normalizeEmployerEmail(" Employer@Example.invalid "), "employer@example.invalid");
  assert.equal(normalizeEmployerEmail("employer"), "");
  assert.match(employerCode(), /^[0-9A-F]{12}$/);
  const token = opaqueToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(hashEmployerSession(token), token);
  const email = "employer@example.invalid";
  const secret = "synthetic-test-only";
  const signed = new URL(createUnsubscribeUrl(email, secret)).searchParams.get("token");
  assert.equal(validUnsubscribeToken(email, signed, secret), true);
  assert.equal(validUnsubscribeToken("other@example.invalid", signed, secret), false);
  const previous = process.env.EMPLOYER_VERIFICATION_SECRET;
  process.env.EMPLOYER_VERIFICATION_SECRET = secret;
  try {
    assert.notEqual(hashEmployerCode(email, "123456ABCDEF"), hashEmployerCode("other@example.invalid", "123456ABCDEF"));
    assert.notEqual(hashEmployerCode(email, "123456ABCDEF"), signed);
  } finally {
    if (previous === undefined) delete process.env.EMPLOYER_VERIFICATION_SECRET;
    else process.env.EMPLOYER_VERIFICATION_SECRET = previous;
  }
});
