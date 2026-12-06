import { NextResponse } from "next/server";
import { prioritySubscription } from "../purchase";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    const subscription = await prioritySubscription(body?.sessionId);
    return NextResponse.json({ verified: !!subscription }, { status: subscription ? 200 : 403 });
  } catch {
    return NextResponse.json({ verified: false, error: "Unable to verify purchase right now." }, { status: 503 });
  }
}
