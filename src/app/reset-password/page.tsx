import type { Metadata } from "next";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import AuthForm from "@/app/auth-form";
import ThemeToggle from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "Choose a new password — Pay2Unlock",
  description: "Set a new password for your Pay2Unlock account.",
};

export default function ResetPassword() {
  return <main className="auth-shell"><aside className="auth-aside auth-recovery-aside">
    <div className="auth-brand-row"><Link className="brand" href="/"><span className="brandmark"><LockKeyhole size={16}/></span>pay2unlock</Link><ThemeToggle /></div>
    <div className="auth-aside-copy"><span className="eyebrow">ACCOUNT RECOVERY</span><h1>Choose a new password.</h1><p>Use a password you haven’t used elsewhere. We’ll confirm when it’s saved.</p></div>
    <span className="trust">Your files remain private while you recover access.</span>
  </aside><section className="auth-main"><div className="auth-box"><h2>Set a new password</h2><p>Create a password you can use on your next login.</p><AuthForm mode="reset" /></div></section></main>;
}
