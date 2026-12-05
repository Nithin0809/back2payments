import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { abortR2MultipartUpload, completeR2MultipartUpload, deleteR2Key, headR2Object, signR2UploadPart } from "@/lib/storage";

const schema = z.object({ action: z.enum(["sign", "complete", "abort"]), storage_path: z.string().startsWith("r2:").max(500), part_numbers: z.array(z.number().int().min(1).max(10000)).min(1).max(100).optional() });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !parsed.data.storage_path.startsWith(`r2:${user.id}/`)) return NextResponse.json({ error: "Multipart upload details are invalid." }, { status: 400 });
  const admin = createAdminClient();
  const { data: reservation } = await admin.from("r2_storage_upload_reservations")
    .select("staging_key,expected_bytes,owner_id,purpose,multipart_upload_id,expires_at")
    .eq("storage_path", parsed.data.storage_path).eq("owner_id", user.id).maybeSingle();
  if (!reservation || reservation.purpose !== "original" || !reservation.multipart_upload_id || new Date(reservation.expires_at).getTime() <= Date.now()) {
    return NextResponse.json({ error: "Multipart reservation expired. Start the upload again." }, { status: 410 });
  }
  try {
    if (parsed.data.action === "sign") {
      const partNumbers = [...new Set(parsed.data.part_numbers || [])];
      if (partNumbers.length !== parsed.data.part_numbers?.length) return NextResponse.json({ error: "Multipart part numbers must be unique." }, { status: 400 });
      const urls = await Promise.all(partNumbers.map(async (partNumber) => ({ part_number: partNumber, url: await signR2UploadPart(reservation.staging_key, reservation.multipart_upload_id!, partNumber) })));
      return NextResponse.json({ urls, expires_in: 600 });
    }
    if (parsed.data.action === "complete") {
      try {
        const existing = await headR2Object(reservation.staging_key);
        if (Number(existing.ContentLength) === Number(reservation.expected_bytes)) return NextResponse.json({ ok: true, already_completed: true });
      } catch { /* No completed object yet; finish the multipart session below. */ }
      const result = await completeR2MultipartUpload(reservation.staging_key, reservation.multipart_upload_id, Number(reservation.expected_bytes));
      return NextResponse.json({ ok: true, size_bytes: result.ContentLength });
    }
    await abortR2MultipartUpload(reservation.staging_key, reservation.multipart_upload_id).catch(() => undefined);
    await deleteR2Key(reservation.staging_key).catch(() => undefined);
    await admin.rpc("release_r2_storage_upload", { p_storage_path: parsed.data.storage_path });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Multipart upload failed.";
    console.error("[storage/multipart] R2 multipart operation failed:", message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
