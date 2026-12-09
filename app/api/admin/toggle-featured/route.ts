import { adminDenial } from "@/app/lib/admin-auth";
import { createClient } from "@supabase/supabase-js";

export async function POST(req: Request) {
  const denied = adminDenial(req);
  if (denied) return denied;
  const supabase = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { id, is_featured } = await req.json();

  const { error } = await supabase
    .from("jobs")
    .update({ is_featured: !is_featured })
    .eq("id", id);

  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  return Response.json({ success: true });
}
