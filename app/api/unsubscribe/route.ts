import { validUnsubscribeToken } from "@/app/lib/alert-unsubscribe";
import { billingDatabase } from "@/app/lib/server-services";

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

function confirmation(req: Request) {
  const { searchParams } = new URL(req.url);
  const email = searchParams.get("email") || "";
  const token = searchParams.get("token") || "";
  const secret = process.env.CRON_SECRET;
  return secret && email.length <= 254 && validUnsubscribeToken(email, token, secret) ? email : null;
}

function page(text: string, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><title>NJ School Careers alerts</title></head>
    <body><main style="max-width:36rem;margin:4rem auto;font:1rem system-ui">${text}</main></body></html>`,
  { status, headers });
}

export function GET(req: Request) {
  if (!confirmation(req)) return page("<h1>Unsubscribe link unavailable</h1><p>Use a recent alert or contact info@njschoolcareers.com.</p>", 400);
  return page('<h1>Stop job alerts</h1><form method="post"><button>Confirm unsubscribe</button></form>');
}

export async function POST(req: Request) {
  const email = confirmation(req);
  if (!email) return page("<h1>Invalid unsubscribe link</h1>", 400);
  try {
    const { error } = await billingDatabase().from("job_alert_subscribers").update({
      status: "unsubscribed", is_unsubscribed: true, unsubscribed_at: new Date().toISOString(),
    }).eq("email", email).is("unsubscribed_at", null);
    if (error) throw new Error("unsubscribe_failed");
    return page("<h1>You’re unsubscribed</h1><p>You will no longer receive job alerts.</p>");
  } catch {
    return page("<h1>Unsubscribe temporarily unavailable</h1>", 503);
  }
}
