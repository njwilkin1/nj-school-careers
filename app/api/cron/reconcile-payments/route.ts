import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { billingDatabase, billingStripe, notifyBillingAdmin } from "@/app/lib/server-services";
import { checkoutPaymentId } from "../../stripe-webhook/employer-billing";
import { needsCheckoutFulfillment } from "../../stripe-webhook/fulfillment";

export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const provided = Buffer.from(req.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const headers = { "Cache-Control": "no-store" };
  try {
    const db = billingDatabase();
    const query = new URL(req.url).searchParams;
    if (query.get("check") === "dependencies") {
      const { data, error } = await db.rpc("billing_dependency_check");
      const ready = !error && Array.isArray(data) && data.length === 0;
      return NextResponse.json({ ready, missing: error ? ["billing_dependency_check"] : data }, {
        status: ready ? 200 : 503, headers,
      });
    }

    const upper = Math.floor(Date.now() / 1000) - 15 * 60;
    const requestedFrom = query.get("from");
    const from = requestedFrom === null ? upper - 3 * 86400 : Number(requestedFrom);
    if (!Number.isSafeInteger(from) || from < upper - 7 * 86400 || from >= upper) {
      return NextResponse.json({ error: "Provide a Unix timestamp within the last seven days." }, { status: 400, headers });
    }
    const stripe = billingStripe();
    const events = await stripe.events.list({
      limit: 100, created: { gte: from, lte: upper },
      types: ["checkout.session.completed", "checkout.session.async_payment_succeeded", "invoice.paid"],
      starting_after: query.get("cursor") || undefined,
    });
    const relevant = events.data.filter((event) => needsCheckoutFulfillment(event) ||
      (event.type === "invoice.paid" && event.data.object.billing_reason === "subscription_cycle"));
    const checkouts = relevant.filter(needsCheckoutFulfillment).filter(({ data }) => data.object.mode === "payment");
    const keys = [...new Set(checkouts.flatMap(({ data }) => [
      checkoutPaymentId(data.object), data.object.id,
    ]))];
    const receipts = relevant.length ? await db.from("billing_webhook_receipts").select("event_id")
      .in("event_id", relevant.map((event) => event.id)) : null;
    const orders = keys.length ? await db.from("employer_orders").select("stripe_payment_id")
      .in("stripe_payment_id", keys) : null;
    if (receipts?.error || orders?.error) throw new Error("reconciliation_lookup_failed");

    const recorded = new Set(receipts?.data?.map((receipt) => receipt.event_id));
    const payments = new Set(orders?.data?.map((order) => order.stripe_payment_id));
    const missing = relevant.flatMap((event) => {
      if (recorded.has(event.id)) return [];
      if (needsCheckoutFulfillment(event) && event.data.object.mode === "payment" &&
        (payments.has(event.data.object.id) || payments.has(checkoutPaymentId(event.data.object)))) return [];
      return [{ id: event.id, type: event.type }];
    });
    const nextCursor = events.has_more ? events.data.at(-1)?.id ?? null : null;

    if (missing.length || nextCursor) {
      const summary = [
        ...missing.map(({ id, type }) => `${type} ${id}`),
        ...(nextCursor ? [`Scan incomplete. Request the same start timestamp ${from} with cursor ${nextCursor}.`] : []),
      ].join("\n");
      const fingerprint = createHash("sha256").update(summary).digest("hex");
      await notifyBillingAdmin("Payment reconciliation needs review", summary,
        `billing-reconciliation/${new Date().toISOString().slice(0, 10)}/${fingerprint}`);
    }
    return NextResponse.json({ checked: relevant.length, missing, nextCursor, from }, { headers });
  } catch {
    console.error("Payment reconciliation failed");
    try {
      await notifyBillingAdmin("Payment reconciliation failed",
        "Check the reconciliation function logs and rerun the authenticated check.",
        `billing-reconciliation-failure/${new Date().toISOString().slice(0, 10)}`);
    } catch {
      console.error("Payment reconciliation failure alert could not be delivered");
    }
    return NextResponse.json({ error: "Payment reconciliation failed" }, { status: 503, headers });
  }
}
