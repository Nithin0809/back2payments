import { NextResponse } from "next/server";
import { z } from "zod";
import { asArray } from "@/lib/utils";
import { tokenHash } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z.object({
  token: z.string().min(30).max(100),
  reference: z.string().trim().min(6).max(40),
  payer_name: z.string().trim().min(2).max(100),
  payer_note: z.string().max(300).optional(),
});

export async function POST(req: Request) {
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Enter a valid UPI reference and your name." }, { status: 400 });

  const admin = createAdminClient();
  const { data: link } = await admin
    .from("delivery_links")
    .select("id,project_id,expires_at,projects!inner(id,status,owner_id,payment_requests(id,status))")
    .eq("token_hash", tokenHash(body.data.token))
    .eq("is_active", true)
    .maybeSingle();
  if (!link) return NextResponse.json({ error: "This delivery link is unavailable." }, { status: 404 });
  if (link.expires_at && new Date(link.expires_at).getTime() <= Date.now()) {
    return NextResponse.json({ error: "This delivery link has expired." }, { status: 410 });
  }

  const project = link.projects as unknown as {
    id: string;
    status: string;
    owner_id: string;
    payment_requests: { id: string; status: string } | { id: string; status: string }[] | null;
  };
  const paymentRequests = asArray(project.payment_requests);
  if (project.status !== "active" || paymentRequests.length === 0) {
    return NextResponse.json({ error: "Payments are not available for this delivery." }, { status: 410 });
  }

  const paymentRequest = paymentRequests[0];
  const { error } = await admin.from("payment_submissions").insert({
    payment_request_id: paymentRequest.id,
    delivery_link_id: link.id,
    payer_name: body.data.payer_name,
    transaction_reference: body.data.reference.toUpperCase(),
    payer_note: body.data.payer_note || null,
    status: "pending",
  });

  if (error) {
    const duplicate = error.code === "23505";
    return NextResponse.json(
      { error: duplicate ? "This transaction reference was already submitted." : "Could not submit payment details." },
      { status: duplicate ? 409 : 500 },
    );
  }
  await admin.from("client_activity_events").insert({ project_id: project.id, delivery_link_id: link.id, event_type: "payment_submitted" });
  return NextResponse.json({ ok: true });
}
