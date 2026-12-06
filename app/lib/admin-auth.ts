import { timingSafeEqual } from "node:crypto";
import { isCrossOrigin } from "./employer-access";

export function adminDenial(request: Request) {
  const user = process.env.ADMIN_USER;
  const password = process.env.ADMIN_PASSWORD;
  if (!user || !password) return new Response("Admin authentication unavailable.", { status: 503 });

  const supplied = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from("Basic " + Buffer.from(`${user}:${password}`).toString("base64"));
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response("Authentication required.", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Admin Area"', "Cache-Control": "no-store" },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD" && isCrossOrigin(request)) {
    return new Response("Request denied.", { status: 403 });
  }
  return null;
}
