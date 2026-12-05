import { NextResponse } from "next/server";
import { z } from "zod";
import { isAdminEmail } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z.object({
  plan_key: z.enum(["free", "starter", "pro", "business"]),
  name: z.string().trim().min(2).max(40),
  monthly_price_inr: z.number().int().min(0).nullable(),
  storage_limit_bytes: z.number().int().min(0).nullable(),
  max_file_size_bytes: z.number().int().min(1).nullable().optional(),
  monthly_delivery_limit: z.number().int().min(0).nullable().optional(),
  active_delivery_limit: z.number().int().min(0).nullable().optional(),
  max_link_expiry_days: z.number().int().min(1).nullable().optional(),
  preview_tier: z.enum(["basic", "advanced"]).optional(),
  payment_reminders: z.boolean().optional(),
  download_tracking: z.boolean().optional(),
  analytics_tier: z.enum(["basic", "detailed", "advanced"]).optional(),
  remove_branding: z.boolean().optional(),
  custom_branding: z.boolean().optional(),
  download_controls: z.boolean().optional(),
  client_activity: z.boolean().optional(),
  priority_support: z.boolean().optional(),
  team_accounts: z.boolean().optional(),
  team_seat_limit: z.number().int().min(1).nullable().optional(),
  api_access: z.boolean().optional(),
}).superRefine((plan, ctx) => {
  if (plan.plan_key !== "business" && (plan.monthly_price_inr === null || plan.storage_limit_bytes === null)) {
    ctx.addIssue({ code: "custom", message: "Standard plans need a price and storage limit." });
  }
  if (plan.plan_key === "free" && plan.monthly_price_inr !== 0) {
    ctx.addIssue({ code: "custom", message: "The Free plan must cost ₹0." });
  }
  if (plan.plan_key !== "free" && plan.monthly_price_inr !== null && plan.monthly_price_inr <= 0) {
    ctx.addIssue({ code: "custom", message: "Paid plans must have a price above ₹0." });
  }
  if (plan.storage_limit_bytes !== null && plan.storage_limit_bytes <= 0) {
    ctx.addIssue({ code: "custom", message: "Storage limit must be greater than zero." });
  }
});

export async function PUT(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!isAdminEmail(user.email)) return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid plan settings." }, { status: 400 });

  const admin = createAdminClient();
  const { error } = await admin.from("subscription_plans").update({
    name: parsed.data.name,
    monthly_price_inr: parsed.data.monthly_price_inr,
    storage_limit_bytes: parsed.data.storage_limit_bytes,
    ...(parsed.data.max_file_size_bytes !== undefined ? { max_file_size_bytes: parsed.data.max_file_size_bytes } : {}),
    ...(parsed.data.monthly_delivery_limit !== undefined ? { monthly_delivery_limit: parsed.data.monthly_delivery_limit } : {}),
    ...(parsed.data.active_delivery_limit !== undefined ? { active_delivery_limit: parsed.data.active_delivery_limit } : {}),
    ...(parsed.data.max_link_expiry_days !== undefined ? { max_link_expiry_days: parsed.data.max_link_expiry_days } : {}),
    ...(parsed.data.preview_tier !== undefined ? { preview_tier: parsed.data.preview_tier } : {}),
    ...(parsed.data.payment_reminders !== undefined ? { payment_reminders: parsed.data.payment_reminders } : {}),
    ...(parsed.data.download_tracking !== undefined ? { download_tracking: parsed.data.download_tracking } : {}),
    ...(parsed.data.analytics_tier !== undefined ? { analytics_tier: parsed.data.analytics_tier } : {}),
    ...(parsed.data.remove_branding !== undefined ? { remove_branding: parsed.data.remove_branding } : {}),
    ...(parsed.data.custom_branding !== undefined ? { custom_branding: parsed.data.custom_branding } : {}),
    ...(parsed.data.download_controls !== undefined ? { download_controls: parsed.data.download_controls } : {}),
    ...(parsed.data.client_activity !== undefined ? { client_activity: parsed.data.client_activity } : {}),
    ...(parsed.data.priority_support !== undefined ? { priority_support: parsed.data.priority_support } : {}),
    ...(parsed.data.team_accounts !== undefined ? { team_accounts: parsed.data.team_accounts } : {}),
    ...(parsed.data.team_seat_limit !== undefined ? { team_seat_limit: parsed.data.team_seat_limit } : {}),
    ...(parsed.data.api_access !== undefined ? { api_access: parsed.data.api_access } : {}),
    updated_at: new Date().toISOString(),
  }).eq("plan_key", parsed.data.plan_key);
  if (error) {
    console.error("[admin/plans] Could not update plan:", error.message);
    return NextResponse.json({ error: "Could not save plan settings." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
