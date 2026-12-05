"use client";

export type R2UploadTicket = {
  upload_url?: string;
  required_headers?: Record<string, string>;
  content_type?: string;
  multipart?: boolean;
  upload_id?: string;
  storage_path?: string;
  part_size?: number;
};

export function uploadDirectToR2(
  ticket: R2UploadTicket,
  body: Blob,
  onProgress: (loadedBytes: number) => void = () => undefined,
) {
  if (ticket.multipart) return uploadMultipartToR2(ticket, body, onProgress);
  if (!ticket.upload_url) return Promise.reject(new Error("The server did not return an R2 upload URL."));
  const uploadUrlValue = ticket.upload_url;
  return new Promise<void>((resolve, reject) => {
    let uploadUrl: URL;
    try { uploadUrl = new URL(uploadUrlValue); }
    catch { reject(new Error("The server returned an invalid Cloudflare upload URL.")); return; }
    if (uploadUrl.protocol !== "https:") {
      reject(new Error("Cloudflare upload URLs must use HTTPS."));
      return;
    }

    const contentType = ticket.required_headers?.["Content-Type"] || ticket.content_type;
    if (!contentType) {
      reject(new Error("The server did not provide the required Content-Type for the Cloudflare upload."));
      return;
    }
    const signedHeaders = uploadUrl.searchParams.get("X-Amz-SignedHeaders")?.toLowerCase().split(";") || [];
    if (!signedHeaders.includes("content-type")) {
      reject(new Error("The presigned URL does not sign Content-Type; no upload was attempted."));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrlValue, true);
    xhr.withCredentials = false;
    xhr.timeout = 10 * 60 * 1000;
    // The presigned URL is the only authorization. Do not add Authorization or API-key headers.
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (event) => {
      onProgress(event.lengthComputable ? Math.min(event.loaded, body.size) : event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(body.size);
        resolve();
        return;
      }
      const response = xhr.responseText?.trim().slice(0, 800);
      const detail = response ? ` Response: ${response}` : " The response body was empty.";
      reject(new Error(`Cloudflare R2 upload failed: HTTP ${xhr.status}${xhr.statusText ? ` ${xhr.statusText}` : ""}.${detail} Request host: ${uploadUrl.host}.`));
    };
    xhr.onerror = () => reject(new Error(
      `The browser could not read a response from Cloudflare R2 at ${uploadUrl.host}. ` +
      `This usually means the request was blocked by CORS or a network extension; ` +
      `XHR reports no HTTP status or response body for this browser-level failure. ` +
      `Check that the bucket allows origin ${window.location.origin}, method PUT, and header Content-Type.`,
    ));
    xhr.ontimeout = () => reject(new Error(`Cloudflare R2 upload timed out after 10 minutes (${uploadUrl.host}).`));
    xhr.onabort = () => reject(new Error("Cloudflare R2 upload was cancelled."));
    xhr.send(body);
  });
}

async function uploadMultipartToR2(ticket: R2UploadTicket, body: Blob, onProgress: (loadedBytes: number) => void) {
  if (!ticket.storage_path || !ticket.upload_id || !ticket.part_size) throw new Error("Multipart upload details are incomplete. Start the upload again.");
  const partCount = Math.ceil(body.size / ticket.part_size);
  const signed = await fetch("/api/storage/multipart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "sign", storage_path: ticket.storage_path, part_numbers: Array.from({ length: partCount }, (_, index) => index + 1) }) });
  const signedBody = await signed.json().catch(() => ({}));
  if (!signed.ok || !Array.isArray(signedBody.urls)) throw new Error(signedBody.error || "Could not prepare secure R2 multipart parts.");
  const loaded = new Array<number>(partCount).fill(0);
  let nextIndex = 0;
  const uploadWorker = async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= partCount) return;
      const item = signedBody.urls[index] as { part_number: number; url: string };
      const start = index * ticket.part_size!;
      const chunk = body.slice(start, Math.min(body.size, start + ticket.part_size!));
      await putPart(item.url, chunk, (bytes) => { loaded[index] = bytes; onProgress(loaded.reduce((sum, value) => sum + value, 0)); });
      loaded[index] = chunk.size;
      onProgress(loaded.reduce((sum, value) => sum + value, 0));
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(3, partCount) }, uploadWorker));
    const completed = await fetch("/api/storage/multipart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "complete", storage_path: ticket.storage_path }) });
    const result = await completed.json().catch(() => ({}));
    if (!completed.ok) throw new Error(result.error || "Cloudflare could not complete this multipart upload.");
    onProgress(body.size);
  } catch (error) {
    await fetch("/api/storage/multipart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "abort", storage_path: ticket.storage_path }) }).catch(() => undefined);
    throw error;
  }
}

function putPart(url: string, part: Blob, onProgress: (bytes: number) => void) {
  return new Promise<void>((resolve, reject) => {
    let parsed: URL;
    try { parsed = new URL(url); } catch { reject(new Error("The server returned an invalid multipart part URL.")); return; }
    if (parsed.protocol !== "https:") { reject(new Error("R2 multipart URLs must use HTTPS.")); return; }
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.withCredentials = false;
    xhr.timeout = 60 * 60 * 1000;
    // The presigned URL is the only authorization; part uploads send no auth or content-type headers.
    xhr.upload.onprogress = event => onProgress(event.lengthComputable ? Math.min(event.loaded, part.size) : event.loaded);
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`R2 part upload failed: HTTP ${xhr.status}${xhr.responseText ? ` — ${xhr.responseText.slice(0, 500)}` : ""}`));
    xhr.onerror = () => reject(new Error(`Browser CORS/network failure uploading an R2 part to ${parsed.host}; the browser did not expose an HTTP response.`));
    xhr.ontimeout = () => reject(new Error("R2 multipart part upload timed out."));
    xhr.onabort = () => reject(new Error("R2 multipart upload was cancelled."));
    xhr.send(part);
  });
}
