import { NextResponse } from "next/server";
import {
  employerCode, employerSessionCookie, employerSessionSeconds, hashEmployerCode, hashEmployerSession,
  isCrossOrigin, normalizeEmployerEmail, opaqueToken,
} from "@/app/lib/employer-access";
import { billingDatabase, sendServiceEmail } from "@/app/lib/server-services";

const headers = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  if (isCrossOrigin(req)) return NextResponse.json({ error: "Request denied." }, { status: 403, headers });
  const body = await req.json().catch(() => null);
  const email = normalizeEmployerEmail(body?.email);
  if (!email) return NextResponse.json({ error: "Enter a valid employer email." }, { status: 400, headers });

  try {
    const database = billingDatabase();
    if (body.action === "verify") {
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      if (!/^[0-9A-F]{12}$/.test(code)) {
        return NextResponse.json({ error: "Invalid or expired verification code." }, { status: 400, headers });
      }
      const token = opaqueToken();
      const verified = await database.rpc("verify_employer_email_challenge", {
        p_email: email, p_code_hash: hashEmployerCode(email, code), p_session_hash: hashEmployerSession(token),
      });
      if (verified.error) throw new Error("employer_verification_failed");
      if (verified.data !== true) {
        return NextResponse.json({ error: "Invalid or expired verification code." }, { status: 403, headers });
      }
      const response = NextResponse.json({ verified: true }, { headers });
      response.cookies.set(employerSessionCookie, token, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
        maxAge: employerSessionSeconds, path: "/",
      });
      return response;
    }

    if (body.action !== "request") {
      return NextResponse.json({ error: "Invalid verification request." }, { status: 400, headers });
    }
    const code = employerCode();
    const issued = await database.rpc("issue_employer_email_challenge", {
      p_email: email, p_code_hash: hashEmployerCode(email, code),
    });
    if (issued.error) throw new Error("employer_challenge_failed");
    if (issued.data === true) {
      try {
        await sendServiceEmail(email, "NJ School Careers employer verification",
          `Your verification code is ${code}. It expires in 15 minutes. If you did not request a code, ignore this email.`);
      } catch {
        // Keep the same response for unknown addresses, cooldowns and individual delivery failures.
        console.error("Employer verification email could not be sent");
      }
    }
    return NextResponse.json({ message: "If posting access is available, we sent a verification code." }, { status: 202, headers });
  } catch {
    console.error("Employer verification service failed");
    return NextResponse.json({ error: "Employer verification is temporarily unavailable." }, { status: 503, headers });
  }
}
