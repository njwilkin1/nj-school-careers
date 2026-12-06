import { createHmac, timingSafeEqual } from "node:crypto";

function signature(email: string, secret: string) {
  return createHmac("sha256", secret).update(`job-alert-unsubscribe:v1:${email}`).digest("hex");
}

export function createUnsubscribeUrl(email: string, secret: string) {
  const url = new URL("https://www.njschoolcareers.com/api/unsubscribe");
  url.searchParams.set("email", email);
  url.searchParams.set("token", signature(email, secret));
  return url.href;
}

export function validUnsubscribeToken(email: string, token: string, secret: string) {
  return /^[a-f0-9]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(signature(email, secret)));
}
