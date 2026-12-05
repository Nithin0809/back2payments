import "server-only";

import {
  CopyObjectCommand,
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  UploadPartCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createAdminClient } from "@/lib/supabase/admin";

const r2Configured = Boolean(
  process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID &&
  process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET_NAME && process.env.R2_ENDPOINT,
);

function getR2Settings() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const endpointValue = process.env.R2_ENDPOINT?.trim();
  if (!accountId || !process.env.R2_ACCESS_KEY_ID || !process.env.R2_SECRET_ACCESS_KEY || !bucket || !endpointValue) {
    throw new Error("Cloudflare R2 is missing one or more server environment variables.");
  }
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new Error("R2_ACCOUNT_ID must be the 32-character Cloudflare account ID.");
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..")) {
    throw new Error("R2_BUCKET_NAME is not a valid bucket name.");
  }

  let endpoint: URL;
  try { endpoint = new URL(endpointValue); }
  catch { throw new Error("R2_ENDPOINT must be the Cloudflare S3 endpoint URL."); }
  const expectedHost = `${accountId}.r2.cloudflarestorage.com`;
  if (endpoint.protocol !== "https:" || endpoint.hostname.toLowerCase() !== expectedHost.toLowerCase() || (endpoint.pathname !== "/" && endpoint.pathname !== "")) {
    throw new Error("R2_ENDPOINT must be https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com, without a bucket path or custom domain.");
  }
  return { accountId, bucket, endpoint: `https://${expectedHost}` };
}

let client: S3Client | null = null;
function getR2Client() {
  if (!r2Configured) throw new Error("Cloudflare R2 is not configured.");
  if (!client) {
    const settings = getR2Settings();
    client = new S3Client({
      region: "auto",
      endpoint: settings.endpoint,
      forcePathStyle: false,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      },
    });
  }
  return client;
}

export function isR2Configured() { return r2Configured; }
export function isR2Path(path: string) { return path.startsWith("r2:"); }
export function r2Key(path: string) {
  if (!isR2Path(path)) throw new Error("Not an R2 storage path.");
  return path.slice(3);
}

export async function createR2UploadUrl(key: string, contentType: string, contentLength: number) {
  const settings = getR2Settings();
  const command = new PutObjectCommand({
    Bucket: settings.bucket, Key: key, ContentType: contentType, ContentLength: contentLength,
  });
  const uploadUrl = await getSignedUrl(getR2Client(), command, {
    expiresIn: 600,
    signableHeaders: new Set(["content-type"]),
  });
  const parsed = new URL(uploadUrl);
  const signedHeaders = parsed.searchParams.get("X-Amz-SignedHeaders")?.toLowerCase().split(";") || [];
  const expectedHost = `${settings.bucket}.${settings.accountId}.r2.cloudflarestorage.com`.toLowerCase();
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== expectedHost || parsed.pathname !== `/${key}` || !parsed.searchParams.has("X-Amz-Signature")) {
    throw new Error("Generated upload URL does not target the configured private R2 bucket and object key.");
  }
  if (!signedHeaders.includes("content-type") || !signedHeaders.includes("content-length")) {
    throw new Error("Generated upload URL is missing required signed Content-Type or Content-Length headers.");
  }
  return {
    uploadUrl,
    requiredHeaders: { "Content-Type": contentType },
    signedHeaders,
    expiresIn: 600,
  };
}

export async function createR2MultipartUpload(key: string, contentType: string) {
  const result = await getR2Client().send(new CreateMultipartUploadCommand({ Bucket: getR2Settings().bucket, Key: key, ContentType: contentType }));
  if (!result.UploadId) throw new Error("Cloudflare R2 did not return a multipart upload ID.");
  return result.UploadId;
}

export async function signR2UploadPart(key: string, uploadId: string, partNumber: number) {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) throw new Error("Invalid multipart part number.");
  return getSignedUrl(getR2Client(), new UploadPartCommand({ Bucket: getR2Settings().bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn: 3600 });
}

export async function completeR2MultipartUpload(key: string, uploadId: string, expectedBytes: number) {
  const bucket = getR2Settings().bucket;
  const parts: { ETag: string; PartNumber: number; Size: number }[] = [];
  let marker: string | undefined;
  do {
    const result = await getR2Client().send(new ListPartsCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker }));
    for (const part of result.Parts || []) if (part.PartNumber && part.ETag && part.Size !== undefined) parts.push({ ETag: part.ETag, PartNumber: part.PartNumber, Size: part.Size });
    marker = result.IsTruncated ? result.NextPartNumberMarker : undefined;
  } while (marker !== undefined);
  parts.sort((a, b) => a.PartNumber - b.PartNumber);
  if (!parts.length || parts.some((part, index) => part.PartNumber !== index + 1) || parts.reduce((sum,part)=>sum+part.Size,0)!==expectedBytes) throw new Error("Multipart upload is incomplete or its part sizes do not match. Retry the failed parts before completing.");
  await getR2Client().send(new CompleteMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts.map(({ETag,PartNumber})=>({ETag,PartNumber})) } }));
  const head = await headR2Object(key);
  if (Number(head.ContentLength) !== expectedBytes) throw new Error("Completed multipart object size does not match the reservation.");
  return head;
}

export async function abortR2MultipartUpload(key: string, uploadId: string) {
  await getR2Client().send(new AbortMultipartUploadCommand({ Bucket: getR2Settings().bucket, Key: key, UploadId: uploadId }));
}

export async function headR2Object(key: string) {
  return getR2Client().send(new HeadObjectCommand({ Bucket: getR2Settings().bucket, Key: key }));
}

export async function readR2Prefix(key: string, end = 31) {
  const response = await getR2Client().send(new GetObjectCommand({
    Bucket: getR2Settings().bucket, Key: key, Range: `bytes=0-${end}`,
  }));
  return new Uint8Array(await response.Body!.transformToByteArray());
}

export async function promoteR2Object(stagingKey: string, finalPath: string, expectedSize: number, expectedContentType: string) {
  const finalKey = r2Key(finalPath);
  await getR2Client().send(new CopyObjectCommand({
    Bucket: getR2Settings().bucket,
    Key: finalKey,
    CopySource: `${getR2Settings().bucket}/${stagingKey.split("/").map(encodeURIComponent).join("/")}`,
    MetadataDirective: "COPY",
  }));
  try {
    const finalObject = await headR2Object(finalKey);
    if (Number(finalObject.ContentLength) !== expectedSize || finalObject.ContentType !== expectedContentType) {
      throw new Error("Cloudflare R2 copied the upload but its final object metadata did not match.");
    }
  } catch (error) {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2Settings().bucket, Key: finalKey })).catch(() => undefined);
    throw error;
  }
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2Settings().bucket, Key: stagingKey }));
}

export async function deleteR2Object(path: string) {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2Settings().bucket, Key: r2Key(path) }));
}

export async function deleteR2Key(key: string) {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2Settings().bucket, Key: key }));
}

export async function signPrivateObject(path: string, legacyBucket: "originals" | "previews", expires = 300, download?: string) {
  if (isR2Path(path)) {
    const command = new GetObjectCommand({
      Bucket: getR2Settings().bucket, Key: r2Key(path),
      ...(download ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(download)}` } : {}),
    });
    return getSignedUrl(getR2Client(), command, { expiresIn: expires });
  }
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(legacyBucket).createSignedUrl(path, expires, download ? { download } : undefined);
  if (error || !data) throw new Error("Could not sign private storage object.");
  return data.signedUrl;
}

export async function removeStoredObject(path: string, legacyBucket: "originals" | "previews") {
  if (isR2Path(path)) {
    await deleteR2Object(path);
    const { error } = await createAdminClient().rpc("remove_r2_storage_object", { p_storage_path: path });
    if (error) throw new Error(`R2 object was deleted, but storage inventory update failed: ${error.message}`);
    return;
  }
  await createAdminClient().storage.from(legacyBucket).remove([path]);
}
