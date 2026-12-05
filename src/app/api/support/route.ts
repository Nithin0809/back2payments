import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z.object({ subject: z.string().trim().min(4).max(120), message: z.string().trim().min(10).max(5000) });

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data, error } = await admin.from("support_requests").select("id,subject,message,status,priority,created_at,updated_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
  if (error) return NextResponse.json({ error: "Could not load support requests." }, { status: 500 });
  return NextResponse.json({ requests: data || [] });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Sign in with a verified email to contact support." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a subject and a message of at least 10 characters." }, { status: 400 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle();
  const planKey = profile?.plan || "free";
  const { data: plan } = await admin.from("subscription_plans").select("priority_support").eq("plan_key", planKey).maybeSingle();
  const { data: ticket, error } = await admin.from("support_requests").insert({
    user_id: user.id, email: user.email, plan_key: planKey, priority: Boolean(plan?.priority_support),
    subject: parsed.data.subject, message: parsed.data.message, status: "open",
  }).select("id,priority,created_at").single();
  if (error || !ticket) return NextResponse.json({ error: "Could not record your support request. Try again." }, { status: 500 });

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  let notified = false;
  if (apiKey && from) {
    const to = process.env.SUPPORT_EMAIL || "allenithin14@gmail.com";
    const provider = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], reply_to: user.email, subject: `[Pay2Unlock ${ticket.priority ? "Priority " : ""}Support #${ticket.id.slice(0, 8)}] ${parsed.data.subject}`, text: `From: ${user.email}\nPlan: ${planKey}\nPriority: ${ticket.priority ? "yes" : "no"}\n\n${parsed.data.message}` }),
    });
    const body = await provider.json().catch(() => null);
    notified = provider.ok;
    if (provider.ok && body?.id) await admin.from("support_requests").update({ provider_message_id: body.id }).eq("id", ticket.id);
    if (!provider.ok) console.error("[support] Request email notification failed:", provider.status, body?.message || "No provider detail");
  }
  return NextResponse.json({ ok: true, ticket_id: ticket.id, priority: ticket.priority, notified }, { status: 201 });
}
