"use client";

import { useEffect, useState, type FormEvent, type ChangeEvent } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/browser";
import { uploadDirectToR2 } from "@/lib/r2-upload-client";

const MAX_QR_SIZE = 5 * 1024 * 1024;
const QR_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

type SettingsInitial = { display_name: string; upi_id: string; upi_qr_url: string; brand_name:string; brand_logo_path:string; brand_color:string };

export default function SettingsForm({
  initial,
  email,
  initialQrImageUrl,
  initialBrandLogoUrl,
  customBranding,
}: {
  initial: SettingsInitial;
  email: string;
  initialQrImageUrl: string | null;
  initialBrandLogoUrl: string | null;
  customBranding:boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [qrPath, setQrPath] = useState(initial.upi_qr_url);
  const [previewUrl, setPreviewUrl] = useState<string | null>(initialQrImageUrl);
  const [removeQr, setRemoveQr] = useState(false);
  const [brandFile,setBrandFile]=useState<File|null>(null);
  const [brandPath,setBrandPath]=useState(initial.brand_logo_path);
  const [brandPreview,setBrandPreview]=useState<string|null>(initialBrandLogoUrl);
  const [removeBrand,setRemoveBrand]=useState(false);
  const supabase = createClient();

  useEffect(() => () => {
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    if (brandPreview?.startsWith("blob:")) URL.revokeObjectURL(brandPreview);
  }, [previewUrl,brandPreview]);

  function chooseQr(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!QR_TYPES[file.type]) {
      setError("Choose a JPG, PNG, or WebP QR image.");
      event.target.value = "";
      return;
    }
    if (file.size > MAX_QR_SIZE) {
      setError("The QR image must be 5 MB or smaller.");
      event.target.value = "";
      return;
    }
    setError("");
    setQrFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setRemoveQr(false);
  }

  function clearQr() {
    setQrFile(null);
    setPreviewUrl(null);
    setRemoveQr(true);
    setQrPath("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);

    const form = new FormData(event.currentTarget);
    let nextQrPath = removeQr ? "" : qrPath;
    let uploadedPath = "";
    let nextBrandPath=removeBrand?"":brandPath;
    let uploadedBrandPath="";
    if (qrFile) {
      const allocatedResponse = await fetch("/api/storage/upload-url", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ purpose: "qr", name: qrFile.name, content_type: qrFile.type, size_bytes: qrFile.size }),
      });
      const allocated = await allocatedResponse.json();
      if (!allocatedResponse.ok) {
        setError(allocated.error || "Could not prepare the QR upload.");
        setBusy(false);
        return;
      }
      uploadedPath = allocated.storage_path;
      nextQrPath = uploadedPath;
      if (allocated.provider === "r2") {
        try {
          await uploadDirectToR2(allocated, qrFile);
        } catch (uploadError) {
          setError(uploadError instanceof Error ? uploadError.message : "Could not upload the QR image to Cloudflare.");
          setBusy(false);
          return;
        }
      } else {
        const upload = await supabase.storage.from("previews").upload(uploadedPath, qrFile, { contentType: qrFile.type, upsert: false });
        if (upload.error) {
          setError(`Could not upload the QR image: ${upload.error.message}`);
          setBusy(false);
          return;
        }
      }
    }

    if(brandFile){
      const allocatedResponse=await fetch("/api/storage/upload-url",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({purpose:"qr",name:brandFile.name,content_type:brandFile.type,size_bytes:brandFile.size})});
      const allocated=await allocatedResponse.json().catch(()=>({}));
      if(!allocatedResponse.ok){setError(allocated.error||"Could not prepare the logo upload.");setBusy(false);return;}
      uploadedBrandPath=allocated.storage_path;nextBrandPath=uploadedBrandPath;
      if(allocated.provider==="r2"){try{await uploadDirectToR2(allocated,brandFile)}catch(uploadError){setError(uploadError instanceof Error?uploadError.message:"Could not upload the logo to Cloudflare.");setBusy(false);return;}}
      else{const upload=await supabase.storage.from("previews").upload(uploadedBrandPath,brandFile,{contentType:brandFile.type,upsert:false});if(upload.error){setError(`Could not upload logo: ${upload.error.message}`);setBusy(false);return;}}
    }

    const response = await fetch("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        display_name: form.get("display_name"),
        upi_id: form.get("upi_id"),
        upi_qr_url: nextQrPath,
        brand_name:form.get("brand_name")||"",
        brand_logo_path:nextBrandPath,
        brand_color:form.get("brand_color")||"",
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (uploadedPath && !uploadedPath.startsWith("r2:")) await supabase.storage.from("previews").remove([uploadedPath]);
      if (uploadedBrandPath && !uploadedBrandPath.startsWith("r2:")) await supabase.storage.from("previews").remove([uploadedBrandPath]);
      setError(result.error || "Could not save your profile.");
      setBusy(false);
      return;
    }

    setQrPath(nextQrPath);
    setQrFile(null);
    setRemoveQr(false);
    setBrandPath(nextBrandPath);
    setBrandFile(null);
    setRemoveBrand(false);
    setSaved(true);
    setBusy(false);
    window.location.reload();
  }

  return (
    <section className="panel" style={{ maxWidth: 680 }}>
      <h2>Freelancer profile</h2>
      <p className="panel-sub">These details appear on your client’s UPI payment instructions.</p>
      <form onSubmit={submit}>
        <div className="form-group">
          <label className="label">Account email</label>
          <input className="input" readOnly value={email} />
        </div>
        <section className="panel" style={{margin:"18px 0",padding:16}}>
          <h3>Client page branding</h3>
          {customBranding?<><p className="panel-sub">Pro and Business branding appears on your real client delivery pages.</p><label className="label">Brand name<input className="input" name="brand_name" defaultValue={initial.brand_name} maxLength={100} placeholder="Your studio name" disabled={busy}/></label><label className="label">Brand accent color<input className="input" type="color" name="brand_color" defaultValue={initial.brand_color||"#8B5CF6"} disabled={busy}/></label><label className="label">Logo image <span style={{color:"#818896"}}>· Private JPG, PNG, WebP · up to 5 MB</span></label>{brandPreview?<div style={{display:"flex",gap:14,alignItems:"center",marginBottom:10}}><img src={brandPreview} alt="Brand logo preview" style={{width:100,height:70,objectFit:"contain",background:"#fff",borderRadius:8,padding:6}}/><button className="btn btn-sm" type="button" disabled={busy} onClick={()=>{setBrandPreview(null);setBrandFile(null);setBrandPath("");setRemoveBrand(true)}}><Trash2 size={14}/>Remove logo</button></div>:null}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event=>{const file=event.target.files?.[0];if(!file)return;if(!QR_TYPES[file.type]||file.size>MAX_QR_SIZE){setError("Choose a JPG, PNG, or WebP logo under 5 MB.");event.target.value="";return;}setError("");setBrandFile(file);setBrandPath("");setBrandPreview(URL.createObjectURL(file));setRemoveBrand(false)}}/><p className="panel-sub">Uploaded logos stay in private storage and are shown using a short-lived image URL.</p></>:<p className="panel-sub">Custom brand names, colors, and logos require Pro or Business. Starter removes Pay2Unlock branding automatically.</p>}
        </section>
        <div className="form-group">
          <label className="label">Display name</label>
          <input className="input" name="display_name" defaultValue={initial.display_name} maxLength={100} placeholder="Your name or studio" disabled={busy} />
        </div>
        <div className="form-group">
          <label className="label">UPI ID</label>
          <input className="input" name="upi_id" defaultValue={initial.upi_id} maxLength={120} placeholder="name@bank" disabled={busy} />
        </div>
        <div className="form-group">
          <label className="label">UPI QR image <span style={{ color: "#818896" }}>· JPG, PNG, or WebP · Up to 5 MB</span></label>
          {previewUrl ? (
            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", padding: 14, border: "1px solid #ffffff16", borderRadius: 10, background: "#15171e" }}>
              <img src={previewUrl} alt="UPI QR preview" style={{ width: 120, height: 120, objectFit: "contain", padding: 6, borderRadius: 8, background: "white" }} />
              <div style={{ display: "grid", gap: 9 }}>
                <span style={{ color: "#c2c6cf", fontSize: 12 }}>{qrFile?.name || "Saved QR image"}</span>
                <button type="button" className="btn btn-sm" onClick={clearQr} disabled={busy}><Trash2 size={14} /> Remove image</button>
              </div>
            </div>
          ) : (
            <label className="panel" style={{ display: "grid", placeItems: "center", gap: 8, padding: 22, cursor: busy ? "not-allowed" : "pointer", borderStyle: "dashed" }}>
              <ImagePlus size={20} color="#b69fff" />
              <span style={{ fontSize: 13 }}>Choose your UPI QR image</span>
              <span style={{ fontSize: 11, color: "#858c99" }}>Clients can scan this image to pay you directly.</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseQr} disabled={busy} style={{ maxWidth: "100%", fontSize: 12 }} />
            </label>
          )}
          {previewUrl && (
            <label className="btn btn-sm" style={{ marginTop: 10, cursor: busy ? "not-allowed" : "pointer" }}>
              <ImagePlus size={14} /> Replace QR image
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseQr} disabled={busy} style={{ display: "none" }} />
            </label>
          )}
          <p className="panel-sub">The QR image is stored privately and shared with clients through a short-lived secure image link.</p>
        </div>
        <div className="notice">Your client pays you directly. This setup does not collect, hold, or split funds.</div>
        {saved && <p className="success" style={{ fontSize: 13 }}>Settings saved.</p>}
        {error && <div className="alert">{error}</div>}
        <button disabled={busy} className="btn btn-primary" style={{ marginTop: 16 }}>{busy ? "Saving…" : "Save settings"}</button>
      </form>
    </section>
  );
}
