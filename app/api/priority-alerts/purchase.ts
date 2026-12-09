import { checkoutProduct, isPaidCheckoutSession, stripeId } from "../stripe-webhook/employer-billing";
import { checkoutItem } from "../stripe-webhook/fulfillment";
import { billingStripe } from "@/app/lib/server-services";

export async function prioritySubscription(sessionId: unknown) {
  if (typeof sessionId !== "string" || !/^cs_(test|live)_[a-zA-Z0-9_]{1,180}$/.test(sessionId)) return null;
  const stripe = billingStripe();
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (!isPaidCheckoutSession(session) || session.mode !== "subscription") return null;
    if (checkoutProduct(await checkoutItem(stripe, sessionId), session.mode) !== "priority") return null;
    return stripeId(session.subscription);
  } catch (error) {
    if (error instanceof Error && (
      ("statusCode" in error && error.statusCode === 404) ||
      error.message === "checkout_product_unrecognized" || error.message === "checkout_line_count"
    )) return null;
    throw error;
  }
}
