import { requireAdmin } from "@/lib/admin";
import AdminSupportPanel from "./support-panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Support queue — Pay2Unlock" };

export default async function AdminSupportPage() {
  await requireAdmin();
  return <main className="content"><div className="pagehead"><div><h1>Support queue</h1><p>Review and update account support requests.</p></div></div><AdminSupportPanel /></main>;
}
