import { NextResponse } from "next/server";
import { z } from "zod";
import { newToken, tokenHash } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

async function authorize() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Sign in required." }, { status: 401 }) };
  const admin = createAdminClient();
  const { data: profile } = await admin.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle();
  const { data: plan } = profile ? await admin.from("subscription_plans").select("api_access").eq("plan_key", profile.plan).maybeSingle() : { data: null };
  if (!plan?.api_access) return { error: NextResponse.json({ error: "API access is available on the Business plan." }, { status: 403 }) };
  return { user, admin };
}

export async function GET() {
  const auth = await authorize();
  if (auth.error) return auth.error;
  const { data, error } = await auth.admin.from("api_keys").select("id,name,token_prefix,scopes,last_used_at,expires_at,revoked_at,created_at").eq("user_id", auth.user.id).order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: "Could not load API keys." }, { status: 500 });
  return NextResponse.json({ keys: data || [] });
}

export async function POST(request: Request) {
  const auth = await authorize();
  if (auth.error) return auth.error;
  const body = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Enter a name between 2 and 80 characters." }, { status: 400 });
  const token = `p2u_${newToken()}`;
  const { data, error } = await auth.admin.from("api_keys").insert({ user_id: auth.user.id, name: body.data.name, token_hash: tokenHash(token), token_prefix: token.slice(0, 12), scopes: ["deliveries:read"] }).select("id,name,token_prefix,scopes,created_at").single();
  if (error || !data) return NextResponse.json({ error: "Could not create the API key." }, { status: 500 });
  return NextResponse.json({ key: data, token });
}

export async function DELETE(request: Request) {
  const auth = await authorize();
  if (auth.error) return auth.error;
  const body = z.object({ id: z.uuid() }).safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "API key ID is invalid." }, { status: 400 });
  const { data, error } = await auth.admin.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", body.data.id).eq("user_id", auth.user.id).is("revoked_at", null).select("id").maybeSingle();
  if (error) return NextResponse.json({ error: "Could not revoke the API key." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Active API key not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
