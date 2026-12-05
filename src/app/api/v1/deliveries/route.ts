import { NextResponse } from "next/server";
import { tokenHash } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer (p2u_[A-Za-z0-9_-]{40,80})$/.exec(authorization);
  if (!match) return NextResponse.json({ error: "A valid Pay2Unlock API bearer key is required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: key } = await admin.from("api_keys").select("id,user_id,scopes,expires_at,revoked_at").eq("token_hash", tokenHash(match[1])).maybeSingle();
  if (!key || key.revoked_at || (key.expires_at && new Date(key.expires_at) <= new Date())) return NextResponse.json({ error: "API key is invalid, expired, or revoked." }, { status: 401 });
  if (!key.scopes.includes("deliveries:read")) return NextResponse.json({ error: "API key does not include deliveries:read." }, { status: 403 });
  const [{ data: profile }, { data: projects, error }] = await Promise.all([
    admin.from("freelancer_profiles").select("plan,subscription_status,subscription_expiry").eq("user_id", key.user_id).maybeSingle(),
    admin.from("projects").select("id,title,description,price,currency,status,created_at").eq("owner_id", key.user_id).order("created_at", { ascending: false }).limit(100),
  ]);
  const { data: plan } = profile ? await admin.from("subscription_plans").select("api_access").eq("plan_key", profile.plan).maybeSingle() : { data: null };
  if (!profile || !plan?.api_access || profile.subscription_status !== "active" || (profile.subscription_expiry && new Date(profile.subscription_expiry) <= new Date())) return NextResponse.json({ error: "API access is not active for this account." }, { status: 403 });
  if (error) return NextResponse.json({ error: "Could not load deliveries." }, { status: 500 });
  await admin.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
  return NextResponse.json({ data: (projects || []).slice(offset, offset + limit), limit, offset });
}
