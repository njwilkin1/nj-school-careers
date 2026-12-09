import { NextResponse } from "next/server";
import Stripe from "stripe";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_TEST_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Test webhook disabled" }, { status: 404 });
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing Stripe signature" }, { status: 400 });

  try {
    const event = Stripe.webhooks.constructEvent(await req.text(), signature, secret);
    if (event.livemode) return NextResponse.json({ error: "Test events only" }, { status: 400 });
    return NextResponse.json({ received: true, event: event.type, test: true });
  } catch {
    return NextResponse.json({ error: "Invalid Stripe signature" }, { status: 400 });
  }
}
