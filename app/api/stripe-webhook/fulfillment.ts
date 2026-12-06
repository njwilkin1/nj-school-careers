import type Stripe from "stripe";
import { billingDatabase } from "@/app/lib/server-services";
import {
  billingRpc, checkoutProduct, invoiceSubscriptionId, isPaidCheckoutSession, isPriorityProduct,
  paidInvoicePeriod, productName, recordEmployerCheckout, stripeId, timestamp, type RpcExecutor,
} from "./employer-billing";

type Database = ReturnType<typeof billingDatabase>;

export async function checkoutItem(stripe: Stripe, id: string) {
  const lines = await stripe.checkout.sessions.listLineItems(id, {
    limit: 2,
    expand: ["data.price.product"],
  });
  const line = lines.data[0];
  return {
    hasMore: lines.has_more || lines.data.length !== 1,
    quantity: line?.quantity ?? null,
    name: productName(line?.price?.product),
    currency: line?.price?.currency,
    cents: line?.price?.unit_amount,
  };
}

async function invoicePeriod(stripe: Stripe, invoiceId: string, subscriptionId: string) {
  const lines = await stripe.invoices.listLineItems(invoiceId, { limit: 100 });
  if (lines.has_more) throw new Error("invoice_lines_incomplete");
  return paidInvoicePeriod(lines.data, subscriptionId);
}

const successful = ["updated", "duplicate", "ended", "superseded"];

function syncPriority(
  rpc: RpcExecutor, eventId: string, action: "checkout" | "renew" | "end",
  subscriptionId: string, fields?: { customer?: string | null; email?: string; created?: string; through?: string },
) {
  return billingRpc(rpc, "sync_priority_billing", {
    p_event_id: eventId,
    p_action: action,
    p_subscription_id: subscriptionId,
    p_customer_id: fields?.customer ?? null,
    p_email: fields?.email ?? null,
    p_checkout_at: fields?.created ?? null,
    p_paid_through: fields?.through ?? null,
  }, successful);
}

export function needsCheckoutFulfillment(event: Stripe.Event): event is
  Stripe.CheckoutSessionCompletedEvent | Stripe.CheckoutSessionAsyncPaymentSucceededEvent {
  return (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") &&
    isPaidCheckoutSession(event.data.object);
}

export async function fulfillStripeEvent(event: Stripe.Event, stripe: Stripe, database: Database) {
  const rpc: RpcExecutor = (name, args) => database.rpc(name, args);
  if (event.type === "checkout.session.async_payment_succeeded" && !isPaidCheckoutSession(event.data.object)) {
    throw new Error("async_checkout_not_paid");
  }
  if (!needsCheckoutFulfillment(event) && event.type !== "customer.subscription.deleted" &&
    !(event.type === "invoice.paid" && event.data.object.billing_reason === "subscription_cycle")) return "ignored";

  const receipt = await database.from("billing_webhook_receipts").select("event_id")
    .eq("event_id", event.id).maybeSingle();
  if (receipt.error) throw new Error("billing_receipt_lookup_failed");
  if (receipt.data) return "duplicate";

  if (needsCheckoutFulfillment(event)) {
    const session = event.data.object;
    const email = (session.customer_details?.email || session.customer_email || "").trim().toLowerCase();
    if (!session.id || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("checkout_identity_missing");
    const item = await checkoutItem(stripe, session.id);
    if (checkoutProduct(item, session.mode) !== "priority") {
      // Avoid charging historical sessions twice if they used the session ID as a fallback.
      if (session.payment_intent) {
        const legacy = await database.from("employer_orders").select("id")
          .eq("stripe_payment_id", session.id).maybeSingle();
        if (legacy.error) throw new Error("legacy_payment_lookup_failed");
        if (legacy.data) return "duplicate";
      }
      return recordEmployerCheckout(rpc, event.id, session, item, email);
    }

    const subscriptionId = stripeId(session.subscription);
    const invoiceId = stripeId(session.invoice);
    if (!subscriptionId || !invoiceId) throw new Error("priority_checkout_references_missing");
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (subscription.status === "canceled" || subscription.status === "incomplete_expired") {
      return syncPriority(rpc, event.id, "end", subscriptionId);
    }
    const invoice = await stripe.invoices.retrieve(invoiceId);
    if (invoice.status !== "paid" || invoiceSubscriptionId(invoice) !== subscriptionId) {
      throw new Error("priority_invoice_unverified");
    }
    return syncPriority(rpc, event.id, "checkout", subscriptionId, {
      customer: stripeId(session.customer), email, created: timestamp(session.created),
      through: await invoicePeriod(stripe, invoiceId, subscriptionId),
    });
  }

  if (event.type === "customer.subscription.deleted") {
    // Employer subscriptions retain their previously paid-through date; no cancellation can extend it.
    return syncPriority(rpc, event.id, "end", event.data.object.id);
  }
  if (event.type === "invoice.paid" && event.data.object.billing_reason === "subscription_cycle") {
    const invoice = event.data.object;
    const subscriptionId = invoiceSubscriptionId(invoice);
    if (!subscriptionId) throw new Error("renewal_subscription_missing");
    const employer = await database.from("employer_orders").select("id")
      .eq("stripe_subscription_id", subscriptionId).limit(1);
    if (employer.error) throw new Error("employer_renewal_lookup_failed");
    if (employer.data.length) {
      return billingRpc(rpc, "extend_employer_subscription_access", {
        p_event_id: event.id,
        p_stripe_subscription_id: subscriptionId,
        p_period_end: await invoicePeriod(stripe, invoice.id, subscriptionId),
      }, ["duplicate", "extended"]);
    }

    const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["items.data.price.product"] });
    if (subscription.status === "canceled" || subscription.status === "incomplete_expired") {
      return syncPriority(rpc, event.id, "end", subscriptionId);
    }
    const names = subscription.items.data.map((item) => productName(item.price.product));
    if (!subscription.items.has_more && names.length === 1 && isPriorityProduct(names[0])) {
      return syncPriority(rpc, event.id, "renew", subscriptionId, {
        through: await invoicePeriod(stripe, invoice.id, subscriptionId),
      });
    }
    throw new Error("paid_renewal_unmatched");
  }

  // Failed, open and administrative updates never grant or extend an entitlement.
  return "ignored";
}
