import { NextResponse } from "next/server";
import Stripe from "stripe";
import { billingDatabase, billingStripe, notifyBillingAdmin } from "@/app/lib/server-services";
import { fulfillStripeEvent } from "./fulfillment";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook unavailable" }, { status: 503 });
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature" }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(await req.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: "Invalid Stripe signature" }, { status: 400 });
  }

  try {
    const key = process.env.STRIPE_SECRET_KEY;
    if (key && /^(sk|rk)_(live|test)_/.test(key) && event.livemode !== /^(sk|rk)_live_/.test(key)) {
      return NextResponse.json({ error: "Stripe mode mismatch" }, { status: 400 });
    }
    const result = await fulfillStripeEvent(event, billingStripe(), billingDatabase());
    return NextResponse.json({ received: true, result });
  } catch (error) {
    const failure = error instanceof Stripe.errors.StripeError
      ? error.type
      : error instanceof Error && /^[a-z][a-z_]{1,80}$/.test(error.message) ? error.message : "fulfillment_failed";
    console.error("Stripe fulfillment failed", { id: event.id, type: event.type, failure });
    try {
      await notifyBillingAdmin(
        "Stripe fulfillment needs attention",
        `Stripe event: ${event.id}\nType: ${event.type}\nFailure: ${failure}\nReview the event in the Stripe Dashboard before retrying.`,
        `stripe-fulfillment/${event.id}`,
      );
    } catch {
      console.error("Stripe fulfillment alert could not be delivered", { id: event.id });
    }
    return NextResponse.json({ error: "Stripe fulfillment failed" }, { status: 500 });
  }
}
