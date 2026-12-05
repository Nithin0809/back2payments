import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminEmail } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z.object({ upi_id: z.string().trim().regex(/^[\w.-]+@[\w.-]+$/).max(120) });

export async function PUT(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!isAdminEmail(user.email)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid platform UPI ID." }, { status: 400 });

  const admin = createAdminClient();
  const { error } = await admin.from("platform_billing_settings").upsert({
    singleton: true,
    upi_id: parsed.data.upi_id,
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "singleton" });
  if (error) {
    console.error("[admin/billing-settings] Could not save settings:", error.message);
    return NextResponse.json({ error: "Could not save subscription payment settings." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
