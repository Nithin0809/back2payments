"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChartNoAxesCombined, CreditCard, FolderOpen, LayoutDashboard, LockKeyhole, LogOut, MessageCircle, Settings, ShieldCheck, Users, WalletCards } from "lucide-react";
import { createClient } from "@/lib/supabase/browser";

const links = [
  { href: "/dashboard", name: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/deliveries", name: "Deliveries", icon: FolderOpen },
  { href: "/dashboard/transactions", name: "Payments", icon: WalletCards },
  { href: "/dashboard/billing", name: "Plan & storage", icon: CreditCard },
  { href: "/dashboard/analytics", name: "Analytics", icon: ChartNoAxesCombined },
  { href: "/dashboard/team", name: "Team", icon: Users },
  { href: "/dashboard/support", name: "Support", icon: MessageCircle },
  { href: "/dashboard/settings", name: "Settings", icon: Settings },
];

export default function DashboardNav({ email, isAdmin }: { email: string; isAdmin: boolean }) {
  const path = usePathname();
  const router = useRouter();
  async function logout() {
    await createClient().auth.signOut();
    router.push("/");
    router.refresh();
  }

  return (
    <aside className="sidebar">
      <Link className="brand" href="/dashboard"><span className="brandmark"><LockKeyhole size={15} /></span><span>pay2unlock</span></Link>
      <nav className="side-nav">
        {links.map(({ href, name, icon: Icon }) => (
          <Link className={`side-link ${path === href || path.startsWith(href + "/") ? "active" : ""}`} href={href} key={href}>
            <Icon size={16} /><span>{name}</span>
          </Link>
        ))}
        {isAdmin && <Link className={`side-link ${path.startsWith("/admin") ? "active" : ""}`} href="/admin/subscriptions"><ShieldCheck size={16} /><span>Admin</span></Link>}
        {isAdmin && <Link className={`side-link ${path.startsWith("/admin/support") ? "active" : ""}`} href="/admin/support"><MessageCircle size={16} /><span>Support queue</span></Link>}
      </nav>
      <div className="side-spacer" />
      <div style={{ display: "flex", gap: 9, alignItems: "center", padding: "12px 4px", minWidth: 0 }}>
        <div className="avatar">{email.slice(0, 1).toUpperCase()}</div>
        <span style={{ fontSize: 10, color: "#9299a8", overflow: "hidden", textOverflow: "ellipsis" }}>{email}</span>
      </div>
      <button onClick={logout} className="side-link" style={{ border: 0, background: "none", cursor: "pointer" }}><LogOut size={16} /><span>Log out</span></button>
    </aside>
  );
}
