import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminEmail } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!isAdminEmail(user.email)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const { data, error } = await createAdminClient().from("support_requests").select("id,user_id,email,plan_key,priority,subject,message,status,created_at,updated_at").order("priority", { ascending: false }).order("created_at", { ascending: false }).limit(300);
  if (error) return NextResponse.json({ error: "Could not load support queue." }, { status: 500 });
  return NextResponse.json({ requests: data || [] });
}

export async function PATCH(request: Request) {
  const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!isAdminEmail(user.email)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const body = z.object({ id: z.uuid(), status: z.enum(["open", "in_progress", "resolved", "closed"]) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid ticket update." }, { status: 400 });
  const { error } = await createAdminClient().from("support_requests").update({ status: body.data.status, updated_at: new Date().toISOString() }).eq("id", body.data.id);
  if (error) return NextResponse.json({ error: "Could not update this ticket." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
