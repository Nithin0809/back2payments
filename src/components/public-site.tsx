import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import type { ReactNode } from "react";
import ThemeToggle from "@/components/theme-toggle";

export const SUPPORT_EMAIL = "allenithin14@gmail.com";

export function Brand() {
  return (
    <Link className="brand" href="/" aria-label="Pay2Unlock home">
      <span className="brandmark"><LockKeyhole size={16} /></span>
      <span>pay2unlock</span>
    </Link>
  );
}

export function MarketingHeader() {
  return (
    <header className="marketing-header wrap">
      <Brand />
      <nav className="marketing-nav" aria-label="Main navigation">
        <Link href="/#how-it-works">How it works</Link>
        <Link href="/pricing">Pricing</Link>
        <Link href="/login">Log in</Link>
        <ThemeToggle />
        <Link href="/signup" className="btn btn-primary btn-sm">Create free account</Link>
      </nav>
    </header>
  );
}

export function MarketingFooter() {
  return (
    <footer className="marketing-footer wrap">
      <div className="footer-top">
        <Brand />
        <p>Built by Nithin, a video editor, for independent creators who want a clearer handoff between preview and final files.</p>
      </div>
      <div className="footer-bottom">
        <span>© {new Date().getFullYear()} Pay2Unlock</span>
        <nav aria-label="Legal and support">
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/refunds">Refund policy</Link>
          <a href={`mailto:${SUPPORT_EMAIL}`}>Contact</a>
        </nav>
      </div>
    </footer>
  );
}

export function PolicyLayout({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main className="marketing-shell">
      <MarketingHeader />
      <article className="policy-page wrap">
        <Link href="/" className="text-link">← Back to Pay2Unlock</Link>
        <h1>{title}</h1>
        <p className="policy-intro">{intro}</p>
        <div className="policy-content">{children}</div>
        <p className="policy-contact">Questions? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      </article>
      <MarketingFooter />
    </main>
  );
}
