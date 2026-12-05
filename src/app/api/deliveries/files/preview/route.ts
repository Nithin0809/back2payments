import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveAccountEntitlements } from "@/lib/entitlements";
import { deleteR2Object, headR2Object, isR2Path, promoteR2Object, readR2Prefix } from "@/lib/storage";

const schema = z.object({ project_id: z.string().uuid(), file_id: z.string().uuid(), storage_path: z.string().min(1).max(500), preview_type: z.enum(["watermarked_image", "watermarked_video"]) });

function isValidPreviewHeader(mimeType: string, signature: Uint8Array, previewType: "watermarked_image" | "watermarked_video", previewTier?: string | null) {
  const isJpeg = mimeType === "image/jpeg";
  const isVideo = mimeType === "video/webm" || mimeType === "video/mp4";
  if (!isJpeg && !isVideo) return false;
  if (isVideo && (previewType !== "watermarked_video" || previewTier !== "advanced")) return false;
  if (isJpeg) return signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
  if (mimeType === "video/webm") return signature[0] === 0x1a && signature[1] === 0x45 && signature[2] === 0xdf && signature[3] === 0xa3;
  return String.fromCharCode(...signature.slice(4, 8)) === "ftyp";
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Preview details are not valid." }, { status: 400 });
  const input = parsed.data;
  const allowedPath = input.storage_path.startsWith(`${user.id}/${input.project_id}/`) || input.storage_path.startsWith(`r2:${user.id}/${input.project_id}/`);
  if (!allowedPath) return NextResponse.json({ error: "Invalid preview location." }, { status: 400 });
  const { data: file } = await supabase.from("files").select("id,mime_type").eq("id", input.file_id).eq("project_id", input.project_id).eq("owner_id", user.id).maybeSingle();
  if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });
  if (input.preview_type === "watermarked_video" && !file.mime_type.startsWith("video/")) return NextResponse.json({ error: "A video preview can only be attached to a video file." }, { status: 400 });
  const admin = createAdminClient();
  const { plan } = await getEffectiveAccountEntitlements(admin, user.id);

  if (isR2Path(input.storage_path)) {
    const { data: reservation } = await admin.from("r2_storage_upload_reservations").select("staging_key,expected_bytes,purpose")
      .eq("storage_path", input.storage_path).eq("owner_id", user.id).maybeSingle();
    if (!reservation || reservation.purpose !== "preview") return NextResponse.json({ error: "Preview upload expired." }, { status: 400 });
    let promoted = false;
    try {
      const head = await headR2Object(reservation.staging_key);
      const mimeType = head.ContentType || "";
      if (Number(head.ContentLength) !== Number(reservation.expected_bytes)) throw new Error("Preview does not match an allowed watermarked preview for this plan.");
      const signature = await readR2Prefix(reservation.staging_key, 12);
      if (!isValidPreviewHeader(mimeType, signature, input.preview_type, plan?.preview_tier)) throw new Error("Preview file signature or plan tier is invalid.");
      await promoteR2Object(reservation.staging_key, input.storage_path, Number(head.ContentLength), mimeType);
      promoted = true;
      const { error: completionError } = await admin.rpc("complete_r2_storage_upload", { p_storage_path: input.storage_path, p_actual_bytes: Number(head.ContentLength) });
      if (completionError) throw new Error("Could not account for preview storage.");
      const { error } = await admin.from("previews").insert({ file_id: file.id, storage_path: input.storage_path, preview_type: input.preview_type, mime_type: mimeType, watermark_text: "PREVIEW ONLY" });
      if (error) {
        await deleteR2Object(input.storage_path).catch(() => undefined);
        await admin.rpc("remove_r2_storage_object", { p_storage_path: input.storage_path });
        return NextResponse.json({ error: "Could not save preview details." }, { status: 500 });
      }
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (promoted) {
        await deleteR2Object(input.storage_path).catch(() => undefined);
        await admin.rpc("remove_r2_storage_object", { p_storage_path: input.storage_path });
      } else await admin.rpc("release_r2_storage_upload", { p_storage_path: input.storage_path });
      return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save preview." }, { status: 400 });
    }
  }

  const { data: object, error: objectError } = await admin.storage.from("previews").info(input.storage_path);
  const mimeType = object?.contentType || "";
  if (objectError || !object || !Number(object.size)) {
    return NextResponse.json({ error: "Preview could not be verified or is not enabled for this plan." }, { status: 400 });
  }
  const signed = await admin.storage.from("previews").createSignedUrl(input.storage_path, 60);
  const sample = signed.data?.signedUrl ? await fetch(signed.data.signedUrl, { headers: { Range: "bytes=0-12" }, cache: "no-store" }) : null;
  const headerBytes = sample?.ok ? new Uint8Array(await sample.arrayBuffer()) : null;
  if (!headerBytes || !isValidPreviewHeader(mimeType, headerBytes, input.preview_type, plan?.preview_tier)) {
    await admin.storage.from("previews").remove([input.storage_path]).catch(() => undefined);
    return NextResponse.json({ error: "Preview file signature or plan tier is invalid." }, { status: 400 });
  }
  const { error } = await admin.from("previews").insert({ file_id: file.id, storage_path: input.storage_path, preview_type: input.preview_type, mime_type: mimeType, watermark_text: "PREVIEW ONLY" });
  if (error) {
    await admin.storage.from("previews").remove([input.storage_path]).catch(() => undefined);
    return NextResponse.json({ error: "Could not save preview details." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
