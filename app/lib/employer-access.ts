import { createHash, createHmac, randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";

export const employerSessionCookie = "employer_post_session";
export const employerSessionSeconds = 8 * 60 * 60;

export function normalizeEmployerEmail(value: unknown) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function opaqueToken() {
  return randomBytes(32).toString("hex");
}

export function employerCode() {
  return randomBytes(6).toString("hex").toUpperCase();
}

export function hashEmployerCode(email: string, code: string) {
  const secret = process.env.EMPLOYER_VERIFICATION_SECRET || process.env.CRON_SECRET;
  if (!secret) throw new Error("employer_verification_unconfigured");
  return createHmac("sha256", secret).update(`employer-verification:v1:${email}:${code}`).digest("hex");
}

export function hashEmployerSession(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function postingSession(req: NextRequest) {
  const token = req.cookies.get(employerSessionCookie)?.value;
  return token && /^[a-f0-9]{64}$/.test(token) ? hashEmployerSession(token) : null;
}

export function isCrossOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return req.headers.get("sec-fetch-site") === "cross-site" ||
    (origin !== null && origin !== new URL(req.url).origin);
}
