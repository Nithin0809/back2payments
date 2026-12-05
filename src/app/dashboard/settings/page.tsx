import { requireUser } from "@/lib/auth";
import SettingsForm from "./settings-form";
import ApiKeysPanel from "./api-keys-panel";
import { signPrivateObject } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function Settings() {
  const { supabase, user } = await requireUser();
  const { data } = await supabase
    .from("freelancer_profiles")
    .select("display_name,upi_id,upi_qr_url,plan,brand_name,brand_logo_path,brand_color")
    .eq("user_id", user.id)
    .maybeSingle();

  let qrImageUrl: string | null = null;
  let brandLogoUrl: string | null = null;
  const qrPath = data?.upi_qr_url;
  if (qrPath?.startsWith(`${user.id}/qr/`)) {
    try { qrImageUrl = await signPrivateObject(qrPath, "previews", 300); } catch { qrImageUrl = null; }
  } else if (qrPath?.startsWith(`r2:${user.id}/qr/`)) {
    try { qrImageUrl = await signPrivateObject(qrPath, "previews", 300); } catch { qrImageUrl = null; }
  }
  const logoPath=data?.brand_logo_path;
  if(logoPath?.startsWith(`${user.id}/qr/`)||logoPath?.startsWith(`r2:${user.id}/qr/`)){try{brandLogoUrl=await signPrivateObject(logoPath,"previews",300)}catch{brandLogoUrl=null}}
  const admin=createAdminClient();
  const {data:plan}=data?.plan?await admin.from("subscription_plans").select("custom_branding,api_access").eq("plan_key",data.plan).maybeSingle():{data:null};

  return (
    <main className="content">
      <div className="pagehead">
        <div>
          <h1>Settings</h1>
          <p>Manage the account details shown to clients on your payment page.</p>
        </div>
      </div>
      <SettingsForm
        initial={{
          display_name: data?.display_name || "",
          upi_id: data?.upi_id || "",
          upi_qr_url: qrPath && (qrPath.startsWith(`${user.id}/qr/`) || qrPath.startsWith(`r2:${user.id}/qr/`)) ? qrPath : "",
          brand_name:data?.brand_name||"",
          brand_logo_path:logoPath&& (logoPath.startsWith(`${user.id}/qr/`)||logoPath.startsWith(`r2:${user.id}/qr/`))?logoPath:"",
          brand_color:data?.brand_color||"",
        }}
        email={user.email || ""}
        initialQrImageUrl={qrImageUrl}
        initialBrandLogoUrl={brandLogoUrl}
        customBranding={Boolean(plan?.custom_branding)}
      />
      {plan?.api_access&&<ApiKeysPanel/>}
    </main>
  );
}
