import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { NextEditorBridge } from "./next-editor-bridge";
import { LocaleProvider } from "@/lib/localization";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f5f7" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0c10" },
  ],
};

export const metadata: Metadata = {
  title: "EduVis Chrome On-Device AI Studio — Local AI Workspace",
  description:
    "Workspace AI berbasis Chrome On-Device AI dengan Generative UI, Agent Tools, RAG dokumen, Canvas Artifacts, dan telemetri real-time.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "EduVis Chrome AI",
  },
  icons: {
    icon: "/eduvis-icon.png",
    apple: "/eduvis-icon.png",
  },
};

const FOUC_THEME_SCRIPT = `try{var s=localStorage.getItem("color-scheme");var m=document.querySelector('meta[name="color-scheme"]');if(m&&(s==="light"||s==="dark")){m.content=s;}}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
      </head>
      <body>
        <Script
          id="eduvis-theme-bootstrap"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{ __html: FOUC_THEME_SCRIPT }}
        />
        <LocaleProvider>{children}</LocaleProvider>
        <NextEditorBridge />
      </body>
    </html>
  );
}
