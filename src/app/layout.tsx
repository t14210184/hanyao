import { businessNode } from "@/lib/schema";
import type { Metadata } from "next";
import Script from "next/script";
import { GoogleTagManager } from "@next/third-parties/google";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import MobileStickyCTA from "@/components/MobileStickyCTA";
import AttributionBootstrap from "@/components/AttributionBootstrap";
import JsonLd from "@/components/JsonLd";
import { siteConfig } from "@/data/site";

export const metadata: Metadata = {
  // title 與 description 由各頁面自行定義（移除全域預設以避免雙重輸出）
  // alternates.canonical 由各頁面自行定義（移除全域 "/" 以避免所有子頁 canonical 指向首頁）
  metadataBase: new URL("https://www.xusen.pro"),
  openGraph: {
    title: "焓耀空調工程｜高雄、屏東冷氣空調安裝、維修、清洗保養、商用規劃",
    description: "高屏全區在地服務，國家級技術士執照師傅團隊。家用與商用空調量身規劃施工，收費透明先報價才施工，完工享售後專屬保固。",
    url: "https://www.xusen.pro",
    siteName: "焓耀空調工程",
    locale: "zh_TW",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const businessSchema = businessNode();

  return (
    <html lang="zh-Hant-TW" className="h-full scroll-smooth antialiased">
      <GoogleTagManager gtmId={siteConfig.gtmId} />
      <head>
        {/* Inject JSON-LD Schema */}
        <JsonLd schema={businessSchema} />
      </head>
      <body className="min-h-full flex flex-col bg-slate-950 text-slate-100 font-sans">
        <AttributionBootstrap />
        {/* GTM noscript fallback */}
        <noscript>
          <iframe
            src={`https://www.googletagmanager.com/ns.html?id=${siteConfig.gtmId}`}
            height="0"
            width="0"
            style={{ display: "none", visibility: "hidden" }}
          />
        </noscript>
        {/* Background dark grid overlay */}
        <div className="fixed inset-0 z-0 bg-[linear-gradient(to_right,#0f172a_1px,transparent_1px),linear-gradient(to_bottom,#0f172a_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)] opacity-30 pointer-events-none"></div>
        
        {/* Header */}
        <Header />

        {/* Main Content */}
        <div className="flex-1 flex flex-col relative z-10">{children}</div>

        {/* Footer */}
        <Footer />

        {/* Mobile Sticky CTA Bar */}
        <MobileStickyCTA />

        {/* Geo & Form helper scripts */}
        <Script src="/scripts/geo.js" strategy="afterInteractive" />
        <Script src="/scripts/form.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
