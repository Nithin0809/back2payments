import { NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { abortR2MultipartUpload, createR2MultipartUpload, createR2UploadUrl, isR2Configured } from "@/lib/storage";

const schema = z.object({
  purpose: z.enum(["original", "preview", "qr"]),
  project_id: z.string().uuid().optional(),
  file_id: z.string().uuid().optional(),
  name: z.string().min(1).max(255),
  content_type: z.string().min(1).max(100),
  size_bytes: z.number().int().positive().max(5_000_000_000),
});

const limits = {
  original: 5_000_000_000,
  preview: 50 * 1000 * 1000,
  qr: 5 * 1024 * 1024,
};

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Upload details are not valid." }, { status: 400 });
  const input = parsed.data;
  if (input.size_bytes > limits[input.purpose]) return NextResponse.json({ error: "This file exceeds the upload size limit." }, { status: 413 });

  const allowed = input.purpose === "original"
    ? ["application/pdf", "image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "application/zip"]
    : input.purpose === "preview" ? ["image/jpeg", "image/png", "image/webp", "video/webm", "video/mp4"] : ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(input.content_type)) return NextResponse.json({ error: "This file type is not supported." }, { status: 400 });

  if (input.purpose === "qr") {
    if (!input.name.match(/\.(jpg|jpeg|png|webp)$/i)) return NextResponse.json({ error: "Choose a JPG, PNG, or WebP QR image." }, { status: 400 });
  } else {
    if (!input.project_id) return NextResponse.json({ error: "Delivery not found." }, { status: 400 });
    const { data: project } = await supabase.from("projects").select("id")
      .eq("id", input.project_id).eq("owner_id", user.id).maybeSingle();
    if (!project) return NextResponse.json({ error: "Delivery not found." }, { status: 404 });
    if (input.purpose === "preview" && !input.file_id) return NextResponse.json({ error: "File not found." }, { status: 400 });
    if (input.file_id) {
      const { data: file } = await supabase.from("files").select("id")
        .eq("id", input.file_id).eq("project_id", input.project_id).eq("owner_id", user.id).maybeSingle();
      if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });
    }
  }

  if (input.purpose === "original") {
    const admin = createAdminClient();
    const { data: profile } = await admin.from("freelancer_profiles").select("plan,subscription_status,subscription_expiry").eq("user_id", user.id).maybeSingle();
    if (!profile) return NextResponse.json({ error: "Your freelancer profile could not be found." }, { status: 404 });
    if (profile.subscription_status !== "active" || (profile.subscription_expiry && new Date(profile.subscription_expiry).getTime() <= Date.now())) {
      return NextResponse.json({ error: "PAY2UNLOCK_SUBSCRIPTION_EXPIRED" }, { status: 403 });
    }
    const { data: plan } = await admin.from("subscription_plans").select("max_file_size_bytes").eq("plan_key", profile.plan).eq("is_active", true).maybeSingle();
    if (!plan?.max_file_size_bytes || input.size_bytes > Number(plan.max_file_size_bytes)) {
      return NextResponse.json({ error: `PAY2UNLOCK_FILE_SIZE_LIMIT: Your ${profile.plan} plan allows a maximum file size of ${Math.round(Number(plan?.max_file_size_bytes || 0) / 1_000_000)} MB.` }, { status: 413 });
    }
  }

  const random = randomUUID();
  const extension = input.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "bin";
  const previewExt = input.content_type === "video/webm" ? "webm" : input.content_type === "video/mp4" ? "mp4" : input.content_type === "image/png" ? "png" : input.content_type === "image/webp" ? "webp" : "jpg";
  const relative = input.purpose === "qr" ? `${user.id}/qr/${random}.${extension}`
    : `${user.id}/${input.project_id}/${random}-${input.purpose === "preview" ? `preview.${previewExt}` : input.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;

  if (!isR2Configured()) {
    if (input.purpose === "original" && input.size_bytes > 250 * 1024 * 1024) return NextResponse.json({ error: "Files over 250 MB require Cloudflare R2 multipart uploads. Configure R2 before uploading this file." }, { status: 503 });
    return NextResponse.json({ provider: "supabase", storage_path: relative });
  }

  const storagePath = `r2:${relative}`;
  const stagingKey = `staging/${user.id}/${random}`;
  const admin = createAdminClient();
  const { error: reserveError } = await admin.rpc("reserve_r2_storage_upload", {
    p_user_id: user.id,
    p_storage_path: storagePath,
    p_staging_key: stagingKey,
    p_expected_bytes: input.size_bytes,
    p_purpose: input.purpose,
  });
  if (reserveError) {
    const isQuota = reserveError.message.includes("PAY2UNLOCK_QUOTA_EXCEEDED");
    const expired = reserveError.message.includes("PAY2UNLOCK_SUBSCRIPTION_EXPIRED");
    return NextResponse.json({ error: isQuota ? "PAY2UNLOCK_QUOTA_EXCEEDED" : expired ? "PAY2UNLOCK_SUBSCRIPTION_EXPIRED" : "Could not reserve storage for this upload." }, { status: isQuota || expired ? 409 : 500 });
  }

  try {
    if (input.purpose === "original" && input.size_bytes >= 100 * 1024 * 1024) {
      const uploadId = await createR2MultipartUpload(stagingKey, input.content_type);
      const { error: updateError } = await admin.from("r2_storage_upload_reservations").update({ multipart_upload_id: uploadId }).eq("storage_path", storagePath).eq("owner_id", user.id);
      if (updateError) {
        await abortR2MultipartUpload(stagingKey, uploadId).catch(() => undefined);
        throw new Error("Could not save the secure multipart upload reservation.");
      }
      return NextResponse.json({ provider: "r2", multipart: true, upload_id: uploadId, storage_path: storagePath, content_type: input.content_type, part_size: 64 * 1024 * 1024, expires_in: 600 });
    }
    const signed = await createR2UploadUrl(stagingKey, input.content_type, input.size_bytes);
    return NextResponse.json({
      provider: "r2",
      storage_path: storagePath,
      upload_url: signed.uploadUrl,
      content_type: input.content_type,
      required_headers: signed.requiredHeaders,
      expires_in: signed.expiresIn,
    });
  } catch (error) {
    await admin.rpc("release_r2_storage_upload", { p_storage_path: storagePath });
    let detail = error instanceof Error ? error.message : "Unexpected signing error.";
    for (const secret of [process.env.R2_ACCESS_KEY_ID, process.env.R2_SECRET_ACCESS_KEY]) {
      if (secret) detail = detail.replaceAll(secret, "[redacted]");
    }
    console.error("R2 upload URL generation failed:", detail);
    return NextResponse.json({ error: `Could not prepare a private R2 upload: ${detail}` }, { status: 500 });
  }
}
