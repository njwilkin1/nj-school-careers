import { NextRequest, NextResponse } from "next/server";
import { isCrossOrigin, normalizeEmployerEmail, postingSession } from "@/app/lib/employer-access";
import { billingDatabase, notifyBillingAdmin } from "@/app/lib/server-services";

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isValidUrlOrEmail(value: string) {
  const trimmed = value.trim();

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;

  try {
    const url = new URL(trimmed);
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

function addDays(dateString: string, days: number) {
  const date = dateString ? new Date(dateString) : new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function isDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function POST(req: NextRequest) {
  const sessionHash = postingSession(req);
  if (!sessionHash || isCrossOrigin(req)) {
    return NextResponse.json({ error: "Employer email verification is required." }, { status: 403 });
  }
  const body = await req.json().catch(() => null);
  if (!body || typeof body.requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)) {
    return NextResponse.json({ error: "Invalid posting request." }, { status: 400 });
  }
  try {
    const title = String(body.title || "").trim();
    const district = String(body.district || "").trim();
    const city = String(body.city || "").trim();
    const county = String(body.county || "").trim();
    const location = String(body.location || "").trim();
    const type = String(body.type || "").trim();
    const postingDate =
      String(body.postingDate || "").trim() ||
      new Date().toISOString().slice(0, 10);
    if (!isDate(postingDate)) {
      return NextResponse.json({ error: "Invalid posting date." }, { status: 400 });
    }
    const applicationDeadline =
      String(body.applicationDeadline || "").trim() || addDays(postingDate, 45);
    if (!isDate(applicationDeadline) || applicationDeadline < postingDate) {
      return NextResponse.json({ error: "Invalid application deadline." }, { status: 400 });
    }
    const salary = String(body.salary || "").trim();
    const benefits = String(body.benefits || "").trim();
    const description = String(body.description || "").trim();
    const applyUrl = String(body.applyUrl || "").trim();
    const contactName = String(body.contactName || "").trim();
    const contactTitle = String(body.contactTitle || "").trim();
    const contactEmail = String(body.contactEmail || "").trim();

    if (!title) return NextResponse.json({ error: "Job title is required." }, { status: 400 });
    if (!district) return NextResponse.json({ error: "School / district name is required." }, { status: 400 });
    if (!city) return NextResponse.json({ error: "City is required." }, { status: 400 });
    if (!county) return NextResponse.json({ error: "County is required." }, { status: 400 });
    if (!type) return NextResponse.json({ error: "Job type is required." }, { status: 400 });
    if (!salary) return NextResponse.json({ error: "Salary range is required." }, { status: 400 });
    if (!benefits) return NextResponse.json({ error: "Benefits summary is required." }, { status: 400 });
    if (!description) return NextResponse.json({ error: "Job description is required." }, { status: 400 });
    if (!contactName) return NextResponse.json({ error: "Contact name is required." }, { status: 400 });
    if (!contactTitle) return NextResponse.json({ error: "Contact title is required." }, { status: 400 });
    if (!normalizeEmployerEmail(contactEmail)) return NextResponse.json({ error: "A valid contact email is required." }, { status: 400 });
    if ([title, district, city, county, location, type, salary, contactName, contactTitle].some((field) => field.length > 250) ||
      benefits.length > 4000 || applyUrl.length > 2048) {
      return NextResponse.json({ error: "One or more job details are too long." }, { status: 400 });
    }

    if (description.length > 2000) {
      return NextResponse.json(
        {
          error:
            "Job description must be 2,000 characters or fewer. Please shorten the description and try again.",
        },
        { status: 400 }
      );
    }

    if (!applyUrl || !isValidUrlOrEmail(applyUrl)) {
      return NextResponse.json(
        { error: "Valid application URL or email is required." },
        { status: 400 }
      );
    }

    const supabase = billingDatabase();
    const { data, error } = await supabase.rpc("submit_employer_job", {
      p_session_hash: sessionHash,
      p_request_id: body.requestId,
      p_job: {
        title, district, city, county, location, type, posted: postingDate,
        closing_date: applicationDeadline, salary_range: salary, benefits,
        job_description: description, applyUrl, contact_name: contactName,
        contact_title: contactTitle, contact_email: contactEmail,
        slug: slugify(`${title}-${district}-${city}`) || "job",
      },
    });
    if (error) throw new Error("job_submission_failed");
    if (data?.status === "unauthorized") {
      return NextResponse.json({ error: "Employer email verification has expired. Please verify again." }, { status: 403 });
    }
    if (data?.status === "no_credit" || data?.status === "conflict") {
      const error = data.status === "no_credit"
        ? "No active posting credit is available. If you just paid, allow time for processing."
        : "This submission was already received with different details.";
      return NextResponse.json({ error }, { status: 409 });
    }
    if (data?.status !== "created" && data?.status !== "duplicate") {
      throw new Error("job_submission_result_unexpected");
    }
    if (data.status === "created") {
      try {
        await notifyBillingAdmin("New job submitted for review",
          `${title} at ${district} is pending review in the admin dashboard.`, `employer-job/${body.requestId}`);
      } catch {
        console.error("Employer job notification could not be delivered");
      }
    }
    return NextResponse.json({
      success: true,
      job: { title, district, posted: postingDate, application_deadline: applicationDeadline },
    });
  } catch {
    console.error("Employer job submission failed");
    return NextResponse.json({ error: "Unable to submit the job right now." }, { status: 500 });
  }
}
