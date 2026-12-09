import { createClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import Stripe from "stripe";

export function billingDatabase() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function billingStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { timeout: 8_000, maxNetworkRetries: 1 });
}

export async function sendServiceEmail(
  to: string,
  subject: string,
  text: string,
  idempotencyKey?: string
) {
  const from = process.env.ALERTS_FROM_EMAIL;
  if (!from || !process.env.RESEND_API_KEY) throw new Error("service_email_unconfigured");
  const resend = new Resend(process.env.RESEND_API_KEY);
  const { error } = await resend.emails.send({ from, to, subject, text }, { idempotencyKey });
  if (error) throw new Error("service_email_failed");
}

export async function notifyBillingAdmin(subject: string, message: string, key?: string) {
  await sendServiceEmail(process.env.ADMIN_ALERT_EMAIL || "info@njschoolcareers.com", subject, message, key);
}
