import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { tokenHash } from "@/lib/security";

const inviteSchema = z.object({ email: z.email().max(254).transform((value) => value.toLowerCase()) });

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const workspace = await findWorkspace(admin, user.id);
  if (!workspace) return NextResponse.json({ error: "An active Business workspace is required." }, { status: 403 });
  const [{ data: members, error: memberError }, { data: logs, error: logError }] = await Promise.all([
    admin.from("business_team_members").select("id,invited_email,role,status,invited_at,accepted_at,invite_expires_at").eq("owner_id", workspace.ownerId).order("created_at", { ascending: false }),
    admin.from("business_team_activity").select("id,action,created_at,metadata").eq("owner_id", workspace.ownerId).order("created_at", { ascending: false }).limit(100),
  ]);
  if (memberError || logError) return NextResponse.json({ error: "Could not load the team workspace." }, { status: 500 });
  return NextResponse.json({ owner: workspace.ownerId === user.id, role: workspace.role, members, activity: logs });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const parsed = inviteSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid teammate email." }, { status: 400 });
  if (parsed.data.email === user.email?.toLowerCase()) return NextResponse.json({ error: "You cannot invite your own account." }, { status: 400 });
  const admin = createAdminClient();
  const workspace = await findWorkspace(admin, user.id);
  if (!workspace || workspace.ownerId !== user.id) return NextResponse.json({ error: "Only the Business workspace owner can invite teammates." }, { status: 403 });
  const now = new Date();
  await admin.from("business_team_members").update({ status: "failed", invite_token_hash: null }).eq("owner_id", user.id).eq("status", "invited").lt("invite_expires_at", now.toISOString());
  const [{ data: plan }, { count: activeCount }, { count: invitedCount }, { count: dailyInvites }] = await Promise.all([
    admin.from("subscription_plans").select("team_seat_limit").eq("plan_key", "business").maybeSingle(),
    admin.from("business_team_members").select("id", { count: "exact", head: true }).eq("owner_id", user.id).eq("status", "active"),
    admin.from("business_team_members").select("id", { count: "exact", head: true }).eq("owner_id", user.id).eq("status", "invited").gt("invite_expires_at", now.toISOString()),
    admin.from("business_team_members").select("id", { count: "exact", head: true }).eq("owner_id", user.id).gte("invited_at", new Date(now.getTime() - 86400000).toISOString()),
  ]);
  if ((dailyInvites || 0) >= 20) return NextResponse.json({ error: "This workspace has reached the limit of 20 invitations per day." }, { status: 429 });
  const seatCount = (activeCount || 0) + (invitedCount || 0);
  if (plan?.team_seat_limit !== null && plan?.team_seat_limit !== undefined && seatCount >= plan.team_seat_limit) {
    return NextResponse.json({ error: `Your Business plan has reached its ${plan.team_seat_limit}-seat limit.` }, { status: 409 });
  }
  const resendKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!resendKey || !from) return NextResponse.json({ error: "Team invitation email is not configured. Set RESEND_API_KEY and EMAIL_FROM." }, { status: 503 });
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + 7 * 86400000).toISOString();
  const { data: member, error: insertError } = await admin.from("business_team_members").insert({
    owner_id: user.id, invited_email: parsed.data.email, role: "member", status: "invited",
    invite_token_hash: tokenHash(token), invite_expires_at: expiresAt,
  }).select("id").single();
  if (insertError || !member) return NextResponse.json({ error: insertError?.code === "23505" ? "This email already has an active or pending invitation." : "Could not create the invitation." }, { status: insertError?.code === "23505" ? 409 : 500 });

  const origin = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
  const inviteUrl = `${origin}/team/accept?token=${encodeURIComponent(token)}`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { authorization: `Bearer ${resendKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [parsed.data.email], subject: "Invitation to a Pay2Unlock Business workspace", text: `${user.email || "A Pay2Unlock freelancer"} invited you to view their shared Business workspace. Sign in with this email address and accept within seven days: ${inviteUrl}`, html: `<p>${escapeHtml(user.email || "A Pay2Unlock freelancer")} invited you to view their shared Business workspace.</p><p><a href="${escapeHtml(inviteUrl)}">Review and accept invitation</a></p><p>This invite expires in seven days and only works for ${escapeHtml(parsed.data.email)}.</p>` }),
  });
  const delivery = await response.json().catch(() => null);
  if (!response.ok) {
    await admin.from("business_team_members").update({ status: "failed", invite_token_hash: null }).eq("id", member.id);
    await logActivity(admin, user.id, user.id, member.id, "invite_failed", { email: parsed.data.email, provider_status: response.status });
    console.error("[team] Invite email send failed:", response.status, delivery?.message || "No provider detail");
    return NextResponse.json({ error: "Invitation email could not be sent. No invite is active; check the email provider and try again." }, { status: 502 });
  }
  await logActivity(admin, user.id, user.id, member.id, "invite_sent", { email: parsed.data.email });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = z.object({ member_id: z.uuid() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Choose a valid team member." }, { status: 400 });
  const admin = createAdminClient();
  const workspace = await findWorkspace(admin, user.id);
  if (!workspace || workspace.ownerId !== user.id) return NextResponse.json({ error: "Only the Business workspace owner can remove teammates." }, { status: 403 });
  const { data: member, error } = await admin.from("business_team_members").update({ status: "revoked", revoked_at: new Date().toISOString(), invite_token_hash: null })
    .eq("id", body.data.member_id).eq("owner_id", user.id).in("status", ["invited", "active"]).select("id,invited_email").maybeSingle();
  if (error || !member) return NextResponse.json({ error: "Team member was not found or could not be removed." }, { status: 404 });
  await logActivity(admin, user.id, user.id, member.id, "member_revoked", { email: member.invited_email });
  return NextResponse.json({ ok: true });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = z.object({ token: z.string().min(40).max(100) }).safeParse(await request.json().catch(() => null));
  if (!body.success || !user.email || !user.email_confirmed_at) return NextResponse.json({ error: "Confirm the invited email address before accepting this invitation." }, { status: 400 });
  const admin = createAdminClient();
  const { data: member, error } = await admin.from("business_team_members").select("id,owner_id,invited_email,invite_expires_at,status")
    .eq("invite_token_hash", tokenHash(body.data.token)).maybeSingle();
  if (error || !member || member.status !== "invited" || member.invited_email !== user.email.toLowerCase() || !member.invite_expires_at || new Date(member.invite_expires_at) <= new Date()) {
    return NextResponse.json({ error: "This invite is invalid, expired, or belongs to a different signed-in email." }, { status: 403 });
  }
  const workspace = await findWorkspace(admin, member.owner_id);
  if (!workspace) return NextResponse.json({ error: "The Business workspace is no longer active." }, { status: 403 });
  const { data: accepted, error: acceptError } = await admin.from("business_team_members").update({ member_user_id: user.id, status: "active", accepted_at: new Date().toISOString(), invite_token_hash: null, invite_expires_at: null }).eq("id", member.id).eq("status", "invited").select("id").maybeSingle();
  if (acceptError || !accepted) return NextResponse.json({ error: "This invitation was already used or could not be accepted." }, { status: 409 });
  await logActivity(admin, member.owner_id, user.id, member.id, "invite_accepted");
  return NextResponse.json({ ok: true });
}

async function findWorkspace(admin: ReturnType<typeof createAdminClient>, userId: string) {
  const { data: owner } = await admin.from("freelancer_profiles").select("user_id,plan,subscription_status,subscription_expiry")
    .eq("user_id", userId).eq("plan", "business").eq("subscription_status", "active").maybeSingle();
  if (owner && (!owner.subscription_expiry || new Date(owner.subscription_expiry) > new Date())) return { ownerId: owner.user_id, role: "owner" };
  const { data: ownerId } = await admin.rpc("active_business_team_owner", { p_member_user_id: userId });
  return ownerId ? { ownerId: ownerId as string, role: "member" } : null;
}

async function logActivity(admin: ReturnType<typeof createAdminClient>, ownerId: string, actorId: string, memberId: string | null, action: string, metadata: Record<string, unknown> = {}) {
  const { error } = await admin.from("business_team_activity").insert({ owner_id: ownerId, actor_user_id: actorId, member_id: memberId, action, metadata });
  if (error) console.error("[team] Could not record activity:", error.message);
}

function escapeHtml(value: string) { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
