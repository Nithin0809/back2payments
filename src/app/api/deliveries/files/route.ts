import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { matchesFileSignature } from "@/lib/security";
import { deleteR2Key, headR2Object, isR2Path, promoteR2Object, readR2Prefix, removeStoredObject } from "@/lib/storage";

const schema = z.object({ project_id: z.string().uuid(), storage_path: z.string().min(1).max(500), name: z.string().min(1).max(255), mime_type: z.string().max(100), size_bytes: z.number().int().positive().max(5_000_000_000), sort_order: z.number().int().min(0).max(24) });

function databaseError(error: { code?: string; message?: string }) {
  const code = error.code?.trim();
  const message = error.message?.replace(/[\r\n\t]+/g, " ").slice(0, 500) || "Unknown database error.";
  return `${code ? `Database error ${code}` : "Database error"}: ${message}`;
}

function databaseStatus(code?: string) {
  if (code === "42501") return 403;
  if (code === "P0001" || code === "23505" || code === "23503" || code === "23514") return 409;
  return 500;
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const body = schema.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "File metadata is not valid." }, { status: 400 });
  const f = body.data;
  const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "application/zip"];
  if (!allowed.includes(f.mime_type) || !f.storage_path.startsWith(`${user.id}/${f.project_id}/`) && !f.storage_path.startsWith(`r2:${user.id}/${f.project_id}/`)) {
    return NextResponse.json({ error: "Unsupported file type or invalid file location." }, { status: 400 });
  }
  const { data: project } = await supabase.from("projects").select("id").eq("id", f.project_id).eq("owner_id", user.id).maybeSingle();
  if (!project) return NextResponse.json({ error: "Delivery not found." }, { status: 404 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("freelancer_profiles").select("plan,subscription_status,subscription_expiry").eq("user_id", user.id).maybeSingle();
  const { data: plan } = profile ? await admin.from("subscription_plans").select("max_file_size_bytes").eq("plan_key", profile.plan).eq("is_active", true).maybeSingle() : { data: null };
  if (!profile || !plan?.max_file_size_bytes || f.size_bytes > Number(plan.max_file_size_bytes)) return NextResponse.json({ error: "This file exceeds the maximum file size for your plan." }, { status: 413 });

  if (isR2Path(f.storage_path)) {
    const { data: reservation } = await admin.from("r2_storage_upload_reservations")
      .select("staging_key,expected_bytes,purpose").eq("storage_path", f.storage_path).eq("owner_id", user.id).maybeSingle();
    if (!reservation || reservation.purpose !== "original" || Number(reservation.expected_bytes) !== f.size_bytes) {
      return NextResponse.json({ error: "Upload reservation expired. Please upload the file again." }, { status: 400 });
    }
    let promoted = false;
    try {
      const head = await headR2Object(reservation.staging_key);
      if (Number(head.ContentLength) !== f.size_bytes || head.ContentType !== f.mime_type) throw new Error("Uploaded file size could not be verified.");
      const bytes = await readR2Prefix(reservation.staging_key);
      if (!matchesFileSignature(f.mime_type, bytes)) throw new Error("File contents do not match the selected file type.");
      await promoteR2Object(reservation.staging_key, f.storage_path, f.size_bytes, f.mime_type);
      promoted = true;
      const { error: completed } = await admin.rpc("complete_r2_storage_upload", { p_storage_path: f.storage_path, p_actual_bytes: f.size_bytes });
      if (completed) throw new Error(databaseError(completed));
      const { data: file, error } = await admin.from("files").insert({ project_id: f.project_id, owner_id: user.id, storage_path: f.storage_path, name: f.name, mime_type: f.mime_type, size_bytes: f.size_bytes, sort_order: f.sort_order }).select("id").single();
      if (error) {
        let cleanupMessage = "";
        try {
          await removeStoredObject(f.storage_path, "originals");
        } catch (cleanupError) {
          cleanupMessage = cleanupError instanceof Error ? ` Cleanup needs attention: ${cleanupError.message}` : " Cleanup needs attention; the object remains tracked in storage inventory.";
          console.error("R2 cleanup after file metadata insert failure did not complete:", cleanupMessage);
        }
        return NextResponse.json({ error: `${databaseError(error)}${cleanupMessage}` }, { status: databaseStatus(error.code) });
      }
      return NextResponse.json({ ok: true, file_id: file.id });
    } catch (error) {
      let cleanupMessage = "";
      if (promoted) {
        try {
          await removeStoredObject(f.storage_path, "originals");
        } catch (cleanupError) {
          cleanupMessage = cleanupError instanceof Error ? ` R2 cleanup needs attention: ${cleanupError.message}` : " R2 cleanup needs attention; the object remains tracked in storage inventory.";
          console.error("R2 cleanup after finalization failure did not complete:", cleanupMessage);
        }
      } else {
        const { data: currentReservation } = await admin.from("r2_storage_upload_reservations")
          .select("staging_key").eq("storage_path", f.storage_path).eq("owner_id", user.id).maybeSingle();
        if (currentReservation?.staging_key) {
          try { await deleteR2Key(currentReservation.staging_key); }
          catch (cleanupError) {
            cleanupMessage = cleanupError instanceof Error ? ` Temporary R2 cleanup needs attention: ${cleanupError.message}` : " Temporary R2 cleanup needs attention.";
            console.error("R2 staging cleanup after finalization failure did not complete:", cleanupMessage);
          }
        }
        await admin.rpc("release_r2_storage_upload", { p_storage_path: f.storage_path });
      }
      const message = error instanceof Error ? error.message : "Could not validate uploaded file.";
      return NextResponse.json({ error: `${message}${cleanupMessage}` }, { status: message.startsWith("Database error") ? 409 : 400 });
    }
  }

  const info = await admin.storage.from("originals").info(f.storage_path);
  if (info.error || !info.data || Number(info.data.size) !== f.size_bytes) return NextResponse.json({ error: "Uploaded file size could not be verified." }, { status: 400 });
  const signed = await admin.storage.from("originals").createSignedUrl(f.storage_path, 60);
  if (signed.error || !signed.data) return NextResponse.json({ error: "Could not validate uploaded file." }, { status: 400 });
  const sample = await fetch(signed.data.signedUrl, { headers: { Range: "bytes=0-31" }, cache: "no-store" });
  if (!sample.ok || !matchesFileSignature(f.mime_type, new Uint8Array(await sample.arrayBuffer()))) return NextResponse.json({ error: "File contents do not match the selected file type." }, { status: 400 });
  const { data: file, error } = await admin.from("files").insert({ project_id: f.project_id, owner_id: user.id, storage_path: f.storage_path, name: f.name, mime_type: f.mime_type, size_bytes: f.size_bytes, sort_order: f.sort_order }).select("id").single();
  if (error) return NextResponse.json({ error: "Could not save file metadata." }, { status: 500 });
  return NextResponse.json({ ok: true, file_id: file.id });
}
