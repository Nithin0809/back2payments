import type { Metadata } from "next";
import "./globals.css";
import "./marketing.css";
export const metadata: Metadata = { title: "Pay2Unlock — Get paid before files go live", description: "Share watermarked client previews, collect UPI directly, and release original files after you confirm payment." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("pay2unlock-theme");if(t==="dark"||t==="light"){document.documentElement.dataset.theme=t}else if(matchMedia("(prefers-color-scheme: dark)").matches){document.documentElement.dataset.theme="dark"}}catch(e){}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
