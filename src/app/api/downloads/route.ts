import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { asArray } from "@/lib/utils";
import { tokenHash, verifyAccessCode } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/admin";
import { signPrivateObject } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const schema = z.object({ token: z.string().min(30).max(100), file_id: z.uuid(), access_code: z.string().max(128).optional() });

function isCompleteTransfer(upstreamStatus: number, requestRange: string | null, contentRange: string | null, bytesSent: number) {
  if (!requestRange || upstreamStatus === 200) return true;
  if (upstreamStatus !== 206 || !contentRange) return false;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(contentRange.trim());
  if (!match) return false;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  return start === 0 && end + 1 === total && bytesSent >= total;
}

export async function POST(request: Request) {
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid download request." }, { status: 400 });
  const admin = createAdminClient();
  const { data: link } = await admin.from("delivery_links")
    .select("id,project_id,expires_at,is_active,projects!inner(id,status,download_limit,access_code_hash,files(id,name,storage_path),payment_requests(id,payment_submissions(status)))")
    .eq("token_hash", tokenHash(body.data.token)).eq("is_active", true).maybeSingle();
  if (!link) return NextResponse.json({ error: "This delivery link is unavailable." }, { status: 404 });
  if (link.expires_at && new Date(link.expires_at) <= new Date()) return NextResponse.json({ error: "This delivery link has expired." }, { status: 410 });
  const project = link.projects as unknown as { status: string; download_limit: number | null; access_code_hash: string | null; files: { id: string; name: string; storage_path: string }[]; payment_requests: { payment_submissions: { status: string }[] | null } | { payment_submissions: { status: string }[] | null }[] | null };
  if (project.status !== "active") return NextResponse.json({ error: "This delivery is unavailable." }, { status: 410 });
  if (project.access_code_hash && !verifyAccessCode(body.data.access_code || "", project.access_code_hash)) return NextResponse.json({ error: "The access code is incorrect." }, { status: 403 });
  if (!asArray(project.payment_requests).some((item) => asArray(item.payment_submissions).some((submission) => submission.status === "approved"))) return NextResponse.json({ error: "The freelancer has not confirmed payment yet." }, { status: 403 });
  const file = project.files.find((item) => item.id === body.data.file_id);
  if (!file) return NextResponse.json({ error: "File not found." }, { status: 404 });
  if (project.download_limit !== null && project.download_limit !== undefined) {
    const { count } = await admin.from("downloads").select("id", { count: "exact", head: true })
      .eq("project_id", link.project_id).in("status", ["started", "completed", "interrupted", "partial"]);
    if ((count || 0) >= project.download_limit) {
      return NextResponse.json({ error: "This delivery has reached its download limit." }, { status: 429 });
    }
  }
  const grant = randomBytes(32).toString("base64url");
  const { error } = await admin.from("downloads").insert({ project_id: link.project_id, file_id: file.id, delivery_link_id: link.id, status: "authorized", grant_hash: tokenHash(grant), expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() });
  if (error) return NextResponse.json({ error: "Could not prepare a secure download." }, { status: 500 });
  return NextResponse.json({ url: `/api/downloads?grant=${encodeURIComponent(grant)}`, expires_in: 600 });
}

export async function GET(request: Request) {
  const grant = new URL(request.url).searchParams.get("grant") || "";
  if (grant.length < 40 || grant.length > 100) return NextResponse.json({ error: "Download link is invalid." }, { status: 400 });
  const admin = createAdminClient();
  const { data: download } = await admin.from("downloads")
    .select("id,project_id,file_id,delivery_link_id,expires_at,files!inner(name,storage_path,mime_type),delivery_links!inner(is_active,expires_at,projects!inner(status,download_limit,access_code_hash,payment_requests(id,payment_submissions(status))))")
    .eq("grant_hash", tokenHash(grant)).eq("status", "authorized").maybeSingle();
  if (!download || !download.expires_at || new Date(download.expires_at) <= new Date()) return NextResponse.json({ error: "Download link expired. Return to the delivery page and start again." }, { status: 410 });
  const link = download.delivery_links as unknown as { is_active: boolean; expires_at: string | null; projects: { status: string; payment_requests: { payment_submissions: { status: string }[] | null } | { payment_submissions: { status: string }[] | null }[] | null } };
  if (!link.is_active || (link.expires_at && new Date(link.expires_at) <= new Date()) || link.projects.status !== "active") return NextResponse.json({ error: "This delivery is unavailable." }, { status: 410 });
  if (!asArray(link.projects.payment_requests).some((item) => asArray(item.payment_submissions).some((submission) => submission.status === "approved"))) return NextResponse.json({ error: "Payment approval is no longer available." }, { status: 403 });

  const { error: startError } = await admin.rpc("start_delivery_download", { p_download_id: download.id });
  if (startError) {
    const msg = startError.message.includes("DOWNLOAD_LIMIT") ? "This delivery has reached its download limit." : startError.message.includes("PAYMENT_NOT_APPROVED") ? "The freelancer has not confirmed payment yet." : "This delivery or download link is no longer available.";
    return NextResponse.json({ error: msg }, { status: startError.message.includes("DOWNLOAD_LIMIT") ? 429 : 403 });
  }
  await admin.from("client_activity_events").insert({ project_id: download.project_id, delivery_link_id: download.delivery_link_id, event_type: "download_started" });

  const file = download.files as unknown as { name: string; storage_path: string; mime_type: string };
  try {
    const signedUrl = await signPrivateObject(file.storage_path, "originals", 300, file.name);
    const range = request.headers.get("range");
    const upstream = await fetch(signedUrl, { headers: range ? { range } : undefined, signal: request.signal, cache: "no-store" });
    if (!upstream.ok || !upstream.body) {
      await admin.from("downloads").update({ status: "failed", failure_reason: `Storage returned HTTP ${upstream.status}` }).eq("id", download.id);
      return NextResponse.json({ error: `Private storage returned HTTP ${upstream.status} while opening the file.` }, { status: 502 });
    }
    const contentRange = upstream.headers.get("content-range");
    let bytesSent = 0;
    const reader = upstream.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const result = await reader.read();
          if (result.done) {
            const complete = isCompleteTransfer(upstream.status, range, contentRange, bytesSent);
            await admin.from("downloads").update({ status: complete ? "completed" : "partial", completed_at: complete ? new Date().toISOString() : null, bytes_sent: bytesSent }).eq("id", download.id);
            if (complete) await admin.from("client_activity_events").insert({ project_id: download.project_id, delivery_link_id: download.delivery_link_id, event_type: "download_completed", metadata: { file_id: download.file_id, bytes_sent: bytesSent } });
            controller.close();
            return;
          }
          bytesSent += result.value.byteLength;
          controller.enqueue(result.value);
        } catch (error) {
          await admin.from("downloads").update({ status: "interrupted", bytes_sent: bytesSent, failure_reason: error instanceof Error ? error.message.slice(0, 250) : "stream interrupted" }).eq("id", download.id);
          controller.error(error);
        }
      },
      async cancel() {
        await reader.cancel().catch(() => undefined);
        try {
          await admin.from("downloads").update({ status: "interrupted", bytes_sent: bytesSent }).eq("id", download.id);
        } catch {
          // Ignore stream-cancel telemetry failure after client disconnect.
        }
      },
    });
    const headers = new Headers({ "content-type": upstream.headers.get("content-type") || file.mime_type || "application/octet-stream", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-disposition": upstream.headers.get("content-disposition") || `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` });
    for (const name of ["content-length", "content-range", "accept-ranges"]) { const value=upstream.headers.get(name); if(value)headers.set(name,value); }
    return new Response(stream, { status: upstream.status, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Private download failed.";
    await admin.from("downloads").update({ status: "failed", failure_reason: message.slice(0, 250) }).eq("id", download.id);
    console.error("[downloads] Private stream setup failed:", message);
    return NextResponse.json({ error: "Could not start the private download. Please retry." }, { status: 502 });
  }
}
