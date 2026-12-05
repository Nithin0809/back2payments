import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { deleteR2Key, headR2Object, isR2Path, promoteR2Object, readR2Prefix, removeStoredObject } from "@/lib/storage";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const schema = z.object({
  display_name: z.string().trim().max(100).default(""),
  upi_id: z.string().trim().max(120).regex(/^$|^[\w.-]+@[\w.-]+$/).default(""),
  upi_qr_url: z.string().trim().max(500).default(""),
  brand_name: z.string().trim().max(100).optional().default(""),
  brand_logo_path: z.string().trim().max(500).optional().default(""),
  brand_color: z.string().trim().regex(/^$|^#[0-9a-fA-F]{6}$/).optional().default(""),
});

function validImageSignature(type: string, bytes: Uint8Array) {
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (type === "image/webp") return String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  return false;
}

export async function PUT(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Check your display name, UPI ID, and branding settings." }, { status: 400 });
  const { upi_qr_url: qrPath, brand_logo_path: logoPath } = body.data;
  const validPath = (path: string) => !path || ((path.startsWith(`${user.id}/qr/`) || path.startsWith(`r2:${user.id}/qr/`)) && /\.(jpg|jpeg|png|webp)$/i.test(path));
  if (!validPath(qrPath) || !validPath(logoPath)) return NextResponse.json({ error: "Choose a private image uploaded to your account." }, { status: 400 });
  const admin = createAdminClient();
  const [{ data: oldProfile }, { data: profile }] = await Promise.all([
    admin.from("freelancer_profiles").select("upi_qr_url,brand_logo_path,brand_name,brand_color").eq("user_id", user.id).maybeSingle(),
    admin.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle(),
  ]);
  const { data: plan } = profile ? await admin.from("subscription_plans").select("custom_branding").eq("plan_key", profile.plan).maybeSingle() : { data: null };
  const attemptingNewBranding = (logoPath && logoPath !== oldProfile?.brand_logo_path) || (body.data.brand_name && body.data.brand_name !== oldProfile?.brand_name) || (body.data.brand_color && body.data.brand_color !== oldProfile?.brand_color);
  if (attemptingNewBranding && !plan?.custom_branding) return NextResponse.json({ error: "Custom branding and logo require Pro or Business." }, { status: 403 });

  const newlyFinalized: string[] = [];
  for (const [path, oldPath, label] of [[qrPath, oldProfile?.upi_qr_url || "", "QR image"], [logoPath, oldProfile?.brand_logo_path || "", "brand logo"]] as const) {
    if (!path || path === oldPath) continue;
    if (isR2Path(path)) {
      const { data: reservation } = await admin.from("r2_storage_upload_reservations").select("staging_key,expected_bytes,purpose").eq("storage_path", path).eq("owner_id", user.id).maybeSingle();
      if (!reservation || reservation.purpose !== "qr") return cleanupAndError(400, `${label} upload expired. Upload it again.`, newlyFinalized);
      let promoted = false;
      try {
        const head = await headR2Object(reservation.staging_key);
        const type = head.ContentType || "";
        if (!IMAGE_TYPES.includes(type) || Number(head.ContentLength) !== Number(reservation.expected_bytes) || Number(head.ContentLength) > MAX_IMAGE_SIZE || !validImageSignature(type, await readR2Prefix(reservation.staging_key, 11))) throw new Error(`${label} must be a valid JPG, PNG, or WebP under 5 MB.`);
        await promoteR2Object(reservation.staging_key, path, Number(head.ContentLength), type);
        promoted = true;
        const { error } = await admin.rpc("complete_r2_storage_upload", { p_storage_path: path, p_actual_bytes: Number(head.ContentLength) });
        if (error) throw new Error(`Could not account for ${label} storage.`);
        newlyFinalized.push(path);
      } catch (error) {
        if (promoted) await removeStoredObject(path, "previews").catch(() => undefined);
        else await deleteR2Key(reservation.staging_key).catch(() => undefined);
        await admin.rpc("release_r2_storage_upload", { p_storage_path: path });
        return cleanupAndError(400, error instanceof Error ? error.message : `Could not verify ${label}.`, newlyFinalized);
      }
    } else {
      const { data: object, error } = await admin.storage.from("previews").info(path);
      if (error || !object || !object.size || object.size > MAX_IMAGE_SIZE || !IMAGE_TYPES.includes(object.contentType || "")) return cleanupAndError(400, `${label} must be a valid JPG, PNG, or WebP under 5 MB.`, newlyFinalized);
      const signed = await admin.storage.from("previews").createSignedUrl(path, 60);
      const sample = signed.data?.signedUrl ? await fetch(signed.data.signedUrl, { headers: { range: "bytes=0-15" }, cache: "no-store" }) : null;
      if (!sample?.ok || !validImageSignature(object.contentType || "", new Uint8Array(await sample.arrayBuffer()))) return cleanupAndError(400, `${label} file signature is invalid.`, newlyFinalized);
      newlyFinalized.push(path);
    }
  }

  const update = {
    display_name: body.data.display_name || null,
    upi_id: body.data.upi_id || null,
    upi_qr_url: qrPath || null,
    brand_name: body.data.brand_name || null,
    brand_logo_path: logoPath || null,
    brand_color: body.data.brand_color || null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase.from("freelancer_profiles").update(update).eq("user_id", user.id);
  if (error) return cleanupAndError(500, "Could not save your profile. Your previous settings were kept.", newlyFinalized);
  for (const old of [oldProfile?.upi_qr_url, oldProfile?.brand_logo_path]) {
    if (old && old !== qrPath && old !== logoPath) await removeStoredObject(old, "previews").catch((cleanup) => console.error("Profile image cleanup failed:", cleanup));
  }
  return NextResponse.json({ ok: true });
}

async function cleanupAndError(status: number, message: string, paths: string[]) {
  for (const path of paths) await removeStoredObject(path, "previews").catch((error) => console.error("Profile upload rollback failed:", error));
  return NextResponse.json({ error: message }, { status });
}
