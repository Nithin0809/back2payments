import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveAccountEntitlements } from "@/lib/entitlements";
import { asArray } from "@/lib/utils";

const schema = z.object({ project_id: z.uuid() });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Delivery details are invalid." }, { status: 400 });
  const admin = createAdminClient();
  const [{ profile, plan }, { data: project }] = await Promise.all([
    getEffectiveAccountEntitlements(admin, user.id),
    admin.from("projects").select("id,title,price,currency,client_email,owner_id,payment_requests(status,payment_submissions(status))").eq("id", parsed.data.project_id).eq("owner_id", user.id).maybeSingle(),
  ]);
  if (!profile || !project) return NextResponse.json({ error: "Delivery not found." }, { status: 404 });
  if (!plan?.payment_reminders) return NextResponse.json({ error: "Payment reminders require an active Starter or higher plan." }, { status: 403 });
  if (!project.client_email) return NextResponse.json({ error: "Add the client's email to this delivery before sending a reminder." }, { status: 400 });
  const requests = asArray(project.payment_requests as { status: string; payment_submissions?: { status: string }[] | { status: string } | null } | { status: string; payment_submissions?: { status: string }[] | { status: string } | null }[] | null);
  const isApproved = requests.some((item) => item.status === "closed" || asArray(item.payment_submissions).some((sub) => sub.status === "approved"));
  if (isApproved) return NextResponse.json({ error: "Payment is already approved for this delivery." }, { status: 409 });
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) return NextResponse.json({ error: "Payment reminder email is not configured yet. Set RESEND_API_KEY and EMAIL_FROM." }, { status: 503 });
  const now = new Date();
  const { data: recent } = await admin.from("payment_reminders").select("id").eq("project_id", project.id).eq("status", "sent").gte("sent_at", new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()).limit(1).maybeSingle();
  if (recent) return NextResponse.json({ error: "A reminder was already sent within the last 24 hours." }, { status: 429 });
  const { data: reminder, error: insertError } = await admin.from("payment_reminders").insert({ project_id: project.id, owner_id: user.id, client_email: project.client_email, scheduled_for: now.toISOString(), status: "queued" }).select("id").single();
  if (insertError || !reminder) return NextResponse.json({ error: "Could not record this reminder." }, { status: 500 });

  const title = escapeHtml(project.title);
  const amount = new Intl.NumberFormat("en-IN", { style: "currency", currency: project.currency || "INR", maximumFractionDigits: 0 }).format(Number(project.price));
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [project.client_email], subject: `Payment reminder: ${project.title}`, text: `A reminder from your freelancer about ${project.title} (${amount}). Please open the private Pay2Unlock link they shared with you to review payment instructions. If you have already paid, reply to the freelancer and disregard this reminder.`, html: `<p>A reminder from your freelancer about <strong>${title}</strong> (${escapeHtml(amount)}).</p><p>Please open the private Pay2Unlock link they shared with you to review the payment instructions.</p><p>If you have already paid, reply to the freelancer and disregard this reminder.</p>` }),
  });
  const providerBody = await response.json().catch(() => null);
  if (!response.ok) {
    await admin.from("payment_reminders").update({ status: "failed", failure_reason: `Email provider returned ${response.status}` }).eq("id", reminder.id);
    console.error("[deliveries/remind] Email send failed:", response.status, providerBody?.message || "No provider detail");
    return NextResponse.json({ error: "The email provider could not send this reminder. No email was sent." }, { status: 502 });
  }
  await admin.from("payment_reminders").update({ status: "sent", sent_at: now.toISOString() }).eq("id", reminder.id);
  return NextResponse.json({ ok: true, sent_at: now.toISOString() });
}

function escapeHtml(value: string) { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
