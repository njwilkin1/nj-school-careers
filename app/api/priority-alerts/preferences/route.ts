import { NextResponse } from "next/server";
import { billingDatabase } from "@/app/lib/server-services";
import { isCrossOrigin } from "@/app/lib/employer-access";
import { prioritySubscription } from "../purchase";

export async function POST(req: Request) {
  if (isCrossOrigin(req)) return NextResponse.json({ error: "Request denied." }, { status: 403 });
  const body = await req.json().catch(() => null);
  try {
    const subscription = await prioritySubscription(body?.sessionId);
    if (!subscription) return NextResponse.json({ error: "A paid Priority checkout is required." }, { status: 403 });
    const value = (field: string) => typeof body[field] === "string" ? body[field].trim().slice(0, 250) || null : null;
    const { data, error } = await billingDatabase().from("job_alert_subscribers").update({
      county: value("county"), keyword: value("keyword"), job_type: value("job_type"),
    }).eq("stripe_subscription_id", subscription).eq("priority_status", "active")
      .or(`priority_paid_through.is.null,priority_paid_through.gt.${new Date().toISOString()}`)
      .select("id");
    if (error) throw new Error("preferences_update_failed");
    if (!data.length) return NextResponse.json({
      error: "Priority access is not available yet. If you just paid, please try again shortly.",
    }, { status: 409 });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Unable to save preferences right now." }, { status: 503 });
  }
}
