import type Stripe from "stripe";

export type RpcExecutor = (
  functionName: string,
  parameters: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: unknown }>;

const plans = {
  "standard job posting": { cents: 14900, featured: false, urgent: false },
  "featured job visibility": { cents: 7900, featured: true, urgent: false },
  "urgent hiring promotion": { cents: 14900, featured: false, urgent: true },
};

export function getEmployerProductPlan(name: string) {
  const key = name.trim().toLowerCase();
  return Object.hasOwn(plans, key) ? plans[key as keyof typeof plans] : null;
}

export function stripeId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

export function productName(product?: Stripe.Price["product"] | null) {
  return product && typeof product === "object" && "name" in product ? product.name : "";
}

export function isPriorityProduct(name: string) {
  return name.trim().toLowerCase() === "priority job alerts";
}

export type CheckoutItem = {
  hasMore: boolean;
  quantity: number | null;
  name: string;
  currency?: string;
  cents?: number | null;
};

export function checkoutProduct(item: CheckoutItem, mode: string) {
  if (item.hasMore || item.quantity !== 1) throw new Error("checkout_line_count");
  if (mode === "subscription" && isPriorityProduct(item.name)) return "priority";
  const plan = getEmployerProductPlan(item.name);
  if (mode !== "payment" || !plan || item.currency !== "usd" || item.cents !== plan.cents) {
    throw new Error("checkout_product_unrecognized");
  }
  return plan;
}

export function isPaidCheckoutSession(session: { payment_status: string }) {
  return session.payment_status === "paid";
}

export function checkoutPaymentId(session: Pick<Stripe.Checkout.Session, "payment_intent" | "id">) {
  // Keep the incident deduplication key. Older orders used the session ID as a fallback.
  return stripeId(session.payment_intent) ?? session.id;
}

export function invoiceSubscriptionId(invoice: Stripe.Invoice) {
  const legacy = (invoice as Stripe.Invoice & { subscription?: string | Stripe.Subscription }).subscription;
  return stripeId(invoice.parent?.subscription_details?.subscription ?? legacy);
}

export type InvoiceLine = Pick<Stripe.InvoiceLineItem, "amount" | "parent" | "period"> & {
  subscription?: string | { id: string } | null;
  proration?: boolean;
  type?: string;
};

export function paidInvoicePeriod(lines: InvoiceLine[], subscriptionId: string) {
  const periods = lines.flatMap((line) => {
    const details = line.parent?.subscription_item_details;
    const matches = details
      ? details.subscription === subscriptionId && !details.proration
      : line.type === "subscription" && stripeId(line.subscription) === subscriptionId && !line.proration;
    return matches && line.amount >= 0 && Number.isSafeInteger(line.period.end) &&
      line.period.end > line.period.start ? [line.period.end] : [];
  });
  if (!periods.length) throw new Error("invoice_paid_period_missing");
  // For a multi-item legacy subscription, do not extend past the earliest covered item.
  return timestamp(Math.min(...periods));
}

export function timestamp(seconds: number) {
  const date = new Date(seconds * 1000);
  if (seconds <= 0 || !Number.isFinite(date.getTime())) throw new Error("invalid_stripe_timestamp");
  return date.toISOString();
}

export async function billingRpc(
  rpc: RpcExecutor,
  name: string,
  input: Record<string, unknown>,
  expected: readonly string[]
) {
  const { data, error } = await rpc(name, input);
  if (error || typeof data !== "string" || !expected.includes(data)) {
    throw new Error(name + "_failed");
  }
  return data;
}

export async function recordEmployerCheckout(
  rpc: RpcExecutor,
  eventId: string,
  session: Stripe.Checkout.Session,
  item: CheckoutItem,
  email: string
) {
  const plan = checkoutProduct(item, session.mode);
  if (plan === "priority") throw new Error("employer_product_required");
  return billingRpc(rpc, "record_employer_checkout", {
    p_event_id: eventId,
    p_employer_name: session.customer_details?.name || "",
    p_employer_email: email,
    p_plan_type: "single_job",
    p_remaining_posts: 1,
    p_unlimited_until: null,
    p_has_featured: plan.featured,
    p_has_urgent: plan.urgent,
    p_has_social: false,
    p_stripe_payment_id: checkoutPaymentId(session),
    p_stripe_customer_id: stripeId(session.customer),
    p_stripe_subscription_id: null,
    p_payment_method: "stripe",
    p_notes: `Created automatically from Stripe product: ${item.name}`,
  }, ["created", "duplicate"]);
}
