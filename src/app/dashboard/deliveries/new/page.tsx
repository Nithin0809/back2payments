import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveAccountEntitlements } from "@/lib/entitlements";
import DeliveryForm from "./form";
export default async function NewDelivery(){const {user}=await requireUser();const admin=createAdminClient();const {plan}=await getEffectiveAccountEntitlements(admin,user.id);return <main className="content"><div className="pagehead"><div><h1>New delivery</h1><p>Upload your work, set your price, and create a private payment link.</p></div></div><DeliveryForm maxFileSizeBytes={Number(plan?.max_file_size_bytes||500_000_000)} maxLinkExpiryDays={plan?.max_link_expiry_days??null} downloadControls={Boolean(plan?.download_controls)} advancedPreview={plan?.preview_tier==="advanced"}/></main>}
