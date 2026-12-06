import { NextRequest, NextResponse } from "next/server";
import { adminDenial } from "@/app/lib/admin-auth";

export function proxy(request: NextRequest) {
  return adminDenial(request) ?? NextResponse.next();
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/api/admin/:path*",
    "/api/jobs/:id/approve",
    "/api/jobs/:id/reject",
    "/api/add-job",
  ],
};
