import Link from "next/link";
import type { CSSProperties } from "react";
import { notFound } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import PaymentPanel from "./payment-panel";
import { asArray, formatMoney } from "@/lib/utils";
import { tokenHash } from "@/lib/security";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSubscriptionActive } from "@/lib/entitlements";
import { signPrivateObject } from "@/lib/storage";
import { SUPPORT_EMAIL } from "@/components/public-site";

type Submission = { id: string; status: string };
type PaymentRequest = { status: string; payment_submissions: Submission[] | null };
type Preview = { storage_path: string; preview_type: string; mime_type: string };
type DeliveryFile = {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  previews: Preview | Preview[] | null;
};
type DeliveryProject = {
  title: string;
  description: string;
  price: number;
  currency: string;
  status: string;
  access_code_hash: string | null;
  download_limit: number | null;
  owner_id: string;
  files: DeliveryFile[];
  payment_requests: PaymentRequest | PaymentRequest[] | null;
};

export default async function ClientDelivery({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ state?: string }>;
}) {
  const { token } = await params;
  const { state } = await searchParams;
  const admin = createAdminClient();
  const { data: link } = await admin
    .from("delivery_links")
    .select("id,project_id,expires_at,view_count,projects!inner(id,title,description,price,currency,status,owner_id,access_code_hash,download_limit,files(id,name,mime_type,size_bytes,previews(storage_path,preview_type,mime_type)),payment_requests(id,status,payment_submissions(id,status,transaction_reference,payer_name)))")
    .eq("token_hash", tokenHash(token))
    .eq("is_active", true)
    .maybeSingle();

  if (!link || (link.expires_at && new Date(link.expires_at) < new Date())) notFound();
  const project = link.projects as unknown as DeliveryProject;
  if (project.status !== "active") notFound();

  await admin
    .from("delivery_links")
    .update({ view_count: (link.view_count || 0) + 1, last_viewed_at: new Date().toISOString() })
    .eq("id", link.id);
  await admin.from("client_activity_events").insert({ project_id: link.project_id, delivery_link_id: link.id, event_type: "delivery_viewed" });

  const { data: profile } = await admin
    .from("freelancer_profiles")
    .select("upi_id,upi_qr_url,display_name,plan,subscription_status,subscription_expiry,brand_name,brand_logo_path,brand_color")
    .eq("user_id", project.owner_id)
    .maybeSingle();

  let qrImageUrl: string | null = null;
  let brandLogoUrl: string | null = null;
  const qrPath = profile?.upi_qr_url;
  if (qrPath?.startsWith(`${project.owner_id}/qr/`) || qrPath?.startsWith(`r2:${project.owner_id}/qr/`)) {
    try { qrImageUrl = await signPrivateObject(qrPath, "previews", 300); } catch { qrImageUrl = null; }
  }
  const effectiveBrandingPlan = isSubscriptionActive(profile) ? profile!.plan : "free";
  const { data: brandingPlan } = await admin.from("subscription_plans").select("remove_branding,custom_branding").eq("plan_key", effectiveBrandingPlan).maybeSingle();
  const logoPath=profile?.brand_logo_path;
  if(brandingPlan?.custom_branding&&(logoPath?.startsWith(`${project.owner_id}/qr/`)||logoPath?.startsWith(`r2:${project.owner_id}/qr/`))){try{brandLogoUrl=await signPrivateObject(logoPath,"previews",90)}catch{brandLogoUrl=null}}
  const brandName=brandingPlan?.custom_branding?(profile?.brand_name||profile?.display_name||"Your freelancer"):profile?.display_name||"Your freelancer";
  const brandColor=brandingPlan?.custom_branding&&/^#[0-9a-fA-F]{6}$/.test(profile?.brand_color||"")?profile?.brand_color:"#8B5CF6";

  // These are unique foreign-key relationships, so PostgREST can return one object instead of an array.
  const paymentRequests = asArray(project.payment_requests);
  const submissions = paymentRequests.flatMap((request) => asArray(request.payment_submissions));
  const approved = submissions.some((submission) => submission.status === "approved");
  const pending = submissions.some((submission) => submission.status === "pending");
  const rejected = submissions.some((submission) => submission.status === "rejected");

  const visualFiles = await Promise.all(project.files.map(async (file) => {
    const preview = asArray(file.previews)[0];
    if (!preview) return null;
    try {
      const url = await signPrivateObject(preview.storage_path, "previews", 90);
      return { name: file.name, url, type: preview.preview_type, mimeType: preview.mime_type };
    } catch { return null; }
  }));
  const visuals = visualFiles.filter((file): file is { name: string; url: string; type: string; mimeType: string } => Boolean(file));
  const hasPlayableVideoPreview = visuals.some((visual) => visual.mimeType.startsWith("video/"));

  return (
    <main className="client-wrap">
      <header className="wrap client-header">
        {brandingPlan?.remove_branding?<div className="brand client-brand-owner">{brandLogoUrl?<img src={brandLogoUrl} alt={`${brandName} logo`} style={{maxHeight:38,maxWidth:150,objectFit:"contain"}}/>:<span>{brandName}</span>}</div>:<Link className="brand" href="/"><span className="brandmark"><LockKeyhole size={15} /></span>pay2unlock</Link>}
        <span className="client-secure">Secure private delivery</span>
      </header>
      <article className="client-card" style={{"--brand-accent":brandColor} as CSSProperties}>
        <span className="eyebrow">PRIVATE CLIENT DELIVERY</span>
        <div className="client-from">From {brandName}</div>
        <h1 className="client-title">{project.title}</h1>
        <p className="client-muted">{project.description || "Your files are ready for review."}</p>
        {visuals.length ? visuals.map((visual) => (
          <div key={visual.name} className="client-preview-image">
            {visual.mimeType.startsWith("video/") ? <video className="client-preview-photo" src={visual.url} controls playsInline preload="metadata" controlsList="nodownload noplaybackrate" aria-label={`Watermarked video preview of ${visual.name}`} /> : <img className="client-preview-photo" src={visual.url} alt={`Watermarked preview of ${visual.name}`} />}
            <span className="watermark client-preview-watermark">PREVIEW · {brandName}</span>
          </div>
        )) : (
          <div className="preview">
            <div className="watermark">PREVIEW · {brandName}</div>
            <div style={{ textAlign: "center", zIndex: 1 }}>
              <LockKeyhole size={25} color="#d0c2ff" />
              <div style={{ fontSize: 12, marginTop: 9, color: "#ded8ef" }}>
                {project.files.length} original {project.files.length === 1 ? "file" : "files"} protected
              </div>
            </div>
          </div>
        )}
        <div className="notice" style={{ marginTop: 14 }}>
          These are watermarked previews{hasPlayableVideoPreview ? "; Pro and Business video previews are short, muted sample clips" : ", with video uploads shown as a watermarked sample frame"}. Screenshots and screen recording cannot be completely prevented; original files stay private until payment is approved.
        </div>
        <section className="client-deliverables" aria-label="Files included after payment approval">
          <h2>After payment approval, download {project.files.length} original {project.files.length === 1 ? "file" : "files"}</h2>
          <ul>{project.files.map((file) => <li key={file.id}>{file.name}</li>)}</ul>
        </section>
        <div className="price-row">
          <span className="client-muted">Amount due</span>
          <strong style={{ fontSize: 21 }}>{formatMoney(Number(project.price), project.currency)}</strong>
        </div>
        {approved ? (
          <section style={{ marginTop: 15 }}>
            <div className="notice client-status-ok">
              Payment confirmed by {profile?.display_name || "the freelancer"}. Your original files are unlocked below.
            </div>
            <PaymentPanel token={token} files={project.files.map((file) => ({ id: file.id, name: file.name }))} unlocked requiresAccessCode={Boolean(project.access_code_hash)} />
          </section>
        ) : pending ? (
          <div className="notice client-status-wait">
            Waiting for {profile?.display_name || "the freelancer"} to confirm. They check the payment in their bank app; response time can vary. Return to this link later to check again.
          </div>
        ) : state === "submitted" ? (
          <div className="notice client-status-wait">
            Payment reference submitted. {profile?.display_name || "The freelancer"} will check the transaction and confirm it here.
          </div>
        ) : (
          <PaymentPanel
            token={token}
            files={project.files.map((file) => ({ id: file.id, name: file.name }))}
            upiId={profile?.upi_id || null}
            qrImageUrl={qrImageUrl}
            amount={Number(project.price)}
            rejected={rejected}
          />
        )}
        <aside className="client-help">
          <strong>Need help?</strong>
          <p>For payment or refund questions, contact {profile?.display_name || "the freelancer"} using the contact details they shared with you. Pay2Unlock does not receive UPI payments or issue refunds.</p>
          <p>For a broken link or website issue, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
        </aside>
      </article>
      <footer className="wrap client-footer">
        UPI payments go directly to the freelancer.
      </footer>
    </main>
  );
}
