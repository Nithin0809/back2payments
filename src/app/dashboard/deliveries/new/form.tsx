"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, LoaderCircle, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/browser";
import { makeWatermarkedPreview } from "@/lib/previews";
import { uploadDirectToR2 } from "@/lib/r2-upload-client";

const ALLOWED_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/quicktime",
  "application/zip",
];

type UploadProgress = (loadedBytes: number) => void;

function uploadWithProgress(
  path: string,
  file: File,
  accessToken: string,
  onProgress: UploadProgress,
) {
  return new Promise<void>((resolve, reject) => {
    const projectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!projectUrl) {
      reject(new Error("Storage is not configured."));
      return;
    }

    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${projectUrl.replace(/\/$/, "")}/storage/v1/object/originals/${encodedPath}`);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "");
    xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      onProgress(event.lengthComputable ? Math.min(event.loaded, file.size) : event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(file.size);
        resolve();
        return;
      }
      let message = `Storage returned error ${xhr.status}.`;
      let errorCode = "";
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string; code?: string };
        errorCode = body.code ? ` (${body.code})` : "";
        message = `${body.message || body.error || message}${errorCode}`;
        if (body.code === "P0001" && /database error/i.test(body.message || "")) {
          message = `Storage quota database check failed${errorCode}. Refresh and retry; the server logs contain the exact quota exception.`;
        }
      } catch {
        // Keep the useful status message when the response is not JSON.
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Network error while uploading."));
    xhr.onabort = () => reject(new Error("Upload was interrupted."));
    xhr.send(file);
  });
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DeliveryForm({maxFileSizeBytes,maxLinkExpiryDays,downloadControls,advancedPreview}:{maxFileSizeBytes:number;maxLinkExpiryDays:number|null;downloadControls:boolean;advancedPreview:boolean}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Preparing your delivery…");
  const [progressDetail, setProgressDetail] = useState("");
  const [expiryChoice,setExpiryChoice]=useState(String(maxLinkExpiryDays??30));
  const router = useRouter();
  const supabase = createClient();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setProgress(0);
    setProgressLabel("Preparing your delivery…");
    setProgressDetail("");

    const form = event.currentTarget;
    const data = new FormData(form);
    const fileInput = form.querySelector<HTMLInputElement>('input[name="files"]');
    const files = Array.from(fileInput?.files || []);

    if (!files.length) {
      setError("Choose at least one file to continue.");
      setBusy(false);
      return;
    }

    for (const file of files) {
      if (file.size > maxFileSizeBytes) {
        setError(`${file.name} exceeds your plan's ${Math.round(maxFileSizeBytes/1_000_000)} MB per-file limit.`);
        setBusy(false);
        return;
      }
      if (!ALLOWED_TYPES.includes(file.type)) {
        setError(`${file.name} is not a supported file type.`);
        setBusy(false);
        return;
      }
    }

    const result = await fetch("/api/deliveries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: data.get("title"),
        description: data.get("description"),
        price: Number(data.get("price")),
        client_email: data.get("client_email"),
        download_limit: data.get("download_limit") ? Number(data.get("download_limit")) : null,
        access_code: data.get("access_code"),
        files: files.map((file) => ({ name: file.name, mime_type: file.type, size_bytes: file.size })),
      }),
    });
    const json = await result.json();
    if (!result.ok) {
      setError(json.error || "Could not create this delivery.");
      setBusy(false);
      return;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      setError("Your session expired. Sign in again, then retry the upload.");
      setBusy(false);
      return;
    }

    const totalBytes = files.reduce((total, file) => total + file.size, 0);
    let completedBytes = 0;

    for (const [index, file] of files.entries()) {
      let path = "";
      setProgressLabel(`Uploading ${file.name}`);
      setProgressDetail(`File ${index + 1} of ${files.length} · ${formatBytes(file.size)}`);

      try {
        const allocationResponse = await fetch("/api/storage/upload-url", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ purpose: "original", project_id: json.project_id, name: file.name, content_type: file.type, size_bytes: file.size }),
        });
        const allocation = await allocationResponse.json();
        if (!allocationResponse.ok) throw new Error(allocation.error || "Could not prepare a secure upload.");
        path = allocation.storage_path;
        const onProgress = (loadedBytes: number) => {
          const overall = totalBytes ? ((completedBytes + loadedBytes) / totalBytes) * 100 : 100;
          setProgress(Math.min(100, Math.floor(overall)));
        };
        if (allocation.provider === "r2") await uploadDirectToR2(allocation, file, onProgress);
        else await uploadWithProgress(path, file, accessToken, onProgress);
      } catch (uploadError) {
        let message = uploadError instanceof Error ? uploadError.message : "Unknown upload error.";
        if (message.includes("PAY2UNLOCK_QUOTA_EXCEEDED")) message = "This upload would exceed your storage plan. Open Plan & storage to review your usage or upgrade.";
        else if (message.includes("PAY2UNLOCK_SUBSCRIPTION_EXPIRED")) message = "Your plan is inactive. New uploads are paused; existing files remain stored and available while you choose an active plan.";
        setError(`Upload failed for ${file.name}: ${message}`);
        setBusy(false);
        return;
      }
      completedBytes += file.size;

      setProgressLabel("Securing uploaded file…");
      const saved = await fetch("/api/deliveries/files", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          project_id: json.project_id,
          storage_path: path,
          name: file.name,
          mime_type: file.type,
          size_bytes: file.size,
          sort_order: index,
        }),
      });
      const savedJson = await saved.json();
      if (!saved.ok) {
        setError(`Could not register ${file.name}: ${savedJson.error || `HTTP ${saved.status}`}`);
        setBusy(false);
        return;
      }

      setProgressLabel("Preparing a protected preview…");
      try {
        const preview = await makeWatermarkedPreview(file, "PREVIEW ONLY", advancedPreview);
        if (preview) {
          const allocationResponse = await fetch("/api/storage/upload-url", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ purpose: "preview", project_id: json.project_id, file_id: savedJson.file_id, name: `${file.name}.${preview.type === "video/webm" ? "webm" : preview.type === "video/mp4" ? "mp4" : "jpg"}`, content_type: preview.type || "image/jpeg", size_bytes: preview.size }),
          });
          const allocation = await allocationResponse.json();
          if (allocationResponse.ok) {
            if (allocation.provider === "r2") await uploadDirectToR2(allocation, preview);
            else {
              const put = await supabase.storage.from("previews").upload(allocation.storage_path, preview, { contentType: preview.type || "image/jpeg", upsert: false });
              if (put.error) throw put.error;
            }
            await fetch("/api/deliveries/files/preview", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ project_id: json.project_id, file_id: savedJson.file_id, storage_path: allocation.storage_path, preview_type: file.type.startsWith("video/") ? "watermarked_video" : "watermarked_image" }),
            });
          }
        }
      } catch {
        // An unavailable preview does not block delivery of the original.
      }
    }

    setProgress(100);
    setProgressLabel("Creating your private link…");
    setProgressDetail("Your originals remain private until payment is approved.");
    const expiryRaw=data.get("expiry_days");
    const expiryDays=expiryRaw==="custom"?Number(data.get("custom_expiry_days")):Number(expiryRaw);
    if(expiryRaw==="custom"&&(!Number.isInteger(expiryDays)||expiryDays<1||expiryDays>3650)){setError("Enter a custom expiry between 1 and 3,650 days.");setBusy(false);return;}
    const link = await fetch("/api/deliveries", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project_id: json.project_id, expiry_days: expiryDays }),
    });
    const linked = await link.json();
    if (!link.ok) {
      setError(linked.error || "Files uploaded, but link creation failed.");
      setBusy(false);
      return;
    }

    setUrl(`${location.origin}/d/${linked.token}`);
    setBusy(false);
  }

  async function copy() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
  }

  if (url) {
    return (
      <section className="panel" style={{ maxWidth: 700 }}>
        <span className="eyebrow"><Check size={14} /> DELIVERY LINK READY</span>
        <h2 style={{ marginTop: 18 }}>Your client can review and pay</h2>
        <p className="client-muted">Share this private link with your client. Save it now—its secret token is only shown once.</p>
        <div className="form-group">
          <label className="label">Private delivery link</label>
          <input className="input" readOnly value={url} />
        </div>
        <button className="btn btn-primary" onClick={copy}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy link"}</button>
        <button className="btn" style={{ marginLeft: 9 }} onClick={() => router.push("/dashboard/deliveries")}>Go to deliveries</button>
      </section>
    );
  }

  return (
    <form className="panel" onSubmit={submit} style={{ maxWidth: 720 }}>
      <div className="form-group">
        <label className="label">Project title</label>
        <input className="input" name="title" maxLength={120} required placeholder="Brand identity — Acme Studio" disabled={busy} />
      </div>
      <div className="form-group">
        <label className="label">Description for your client</label>
        <textarea className="input" name="description" maxLength={2000} placeholder="A short note about the files included…" disabled={busy} />
      </div>
      <div className="form-group">
        <label className="label">Price (INR)</label>
        <input className="input" type="number" name="price" min="1" max="10000000" step="1" required placeholder="12000" disabled={busy} />
      </div>
      <div className="form-group">
        <label className="label">Client email <span style={{ color: "#818896" }}>· Optional, used for payment reminders on eligible plans</span></label>
        <input className="input" type="email" name="client_email" maxLength={254} placeholder="client@example.com" disabled={busy} />
      </div>
      {downloadControls&&<div className="form-group"><label className="label">Download limit <span style={{color:"#818896"}}>· Optional total downloads</span></label><input className="input" type="number" name="download_limit" min="1" max="10000" step="1" placeholder="Leave blank for unlimited" disabled={busy}/><label className="label">Client access code <span style={{color:"#818896"}}>· Optional, 4–32 characters</span></label><input className="input" type="password" name="access_code" minLength={4} maxLength={32} placeholder="Leave blank for no extra code" disabled={busy}/></div>}
      <div className="form-group">
        <label className="label">Link expiry</label>
        <select className="input" name="expiry_days" value={expiryChoice} onChange={event=>setExpiryChoice(event.target.value)} disabled={busy}>
          {[7,30,90,365].filter(days=>maxLinkExpiryDays===null||days<=maxLinkExpiryDays).map(days=><option key={days} value={days}>{days} days</option>)}
          {maxLinkExpiryDays===null&&<option value="0">Never expires</option>}
          {maxLinkExpiryDays===null&&<option value="custom">Custom days</option>}
        </select>
        {maxLinkExpiryDays===null&&expiryChoice==="custom"&&<input className="input" name="custom_expiry_days" type="number" min="1" max="3650" placeholder="Number of days (1–3,650)" disabled={busy}/>}
      </div>
      <div className="form-group">
        <label className="label">Original files <span style={{ color: "#818896" }}>· Up to {Math.round(maxFileSizeBytes/1_000_000)} MB each · PDF, images, video, ZIP</span></label>
        <label className="panel" style={{ display: "grid", placeItems: "center", padding: 26, cursor: busy ? "not-allowed" : "pointer", borderStyle: "dashed" }}>
          <Upload size={20} color="#b69fff" />
          <span style={{ fontSize: 13, marginTop: 10 }}>Choose files to upload</span>
          <span style={{ fontSize: 11, color: "#858c99", marginTop: 5 }}>Files are stored privately and stay locked until you approve payment.</span>
          <input name="files" type="file" multiple required accept=".pdf,.jpg,.jpeg,.png,.webp,.mp4,.mov,.zip" style={{ marginTop: 14, fontSize: 12 }} disabled={busy} />
        </label>
      </div>

      {busy && (
        <div className="upload-progress" role="status" aria-live="polite" style={{ marginBottom: 16 }}>
          <div className="upload-progress-heading">
            <span>{progressLabel}</span>
            <strong>{progress}%</strong>
          </div>
          <div className="upload-progress-track" role="progressbar" aria-label="File upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <div className="upload-progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <div className="upload-progress-detail">
            <span>{progressDetail || "Starting secure upload…"}</span>
            {progress < 100 && <LoaderCircle size={14} className="upload-progress-spinner" />}
          </div>
        </div>
      )}

      {error && <div className="alert">{error}</div>}
      <div className="notice"><Link2 size={15} /> Your client will pay you directly using your UPI QR. Pay2Unlock does not deduct transaction fees from that payment.</div>
      <button disabled={busy} className="btn btn-primary" style={{ marginTop: 18 }}>
        {busy ? "Uploading securely…" : "Create private delivery link"}
      </button>
    </form>
  );
}
