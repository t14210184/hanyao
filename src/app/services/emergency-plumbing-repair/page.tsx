import { businessRef } from "@/lib/schema";
import { buildPageMetadata } from "@/lib/seo";
import React from "react";
import { Metadata } from "next";
import { siteConfig } from "@/data/site";
import JsonLd from "@/components/JsonLd";
import EmergencyPlumbingRepairClient from "./EmergencyPlumbingRepairClient";

const pageTitle = "高雄屏東緊急水電維修｜跳電查修、水管破裂、堵塞疏通｜焓耀空調工程";
const pageDescription = "焓耀空調工程提供高雄、屏東緊急水電搶修服務。專業檢測跳電異常、漏電跳脫、水管爆裂漏水、馬桶水管堵塞疏通。可先用 LINE 或來電說明需求，確認能否安排、時間與費用。";
const canonicalUrl = "https://www.xusen.pro/services/emergency-plumbing-repair/";

export const metadata: Metadata = buildPageMetadata({
  title: pageTitle,
  description: pageDescription,
  alternates: {
    canonical: canonicalUrl,
  },
  openGraph: {
    title: pageTitle,
    description: pageDescription,
    url: canonicalUrl,
    siteName: siteConfig.brandName,
    locale: "zh_TW",
    type: "website",
  },
});

const faqs = [
  {
    id: "faq-ep-1",
    question: "晚上或假日發生水電故障，可以怎麼聯絡？",
    answer: "營業時間為週一至週五 08:00–17:00，沒有 24 小時或夜間到府服務。非營業時間可先用 LINE 留下地址、狀況與照片，我們將在營業時間回覆。如有漏電或大量漏水，請在安全可及、無觸電風險時先關總電源或自來水總閥；切勿接觸帶電或濕水的設備。有立即危險請撥 119。"
  },
  {
    id: "faq-ep-2",
    question: "到府檢測及後續維修如何計費？",
    answer: "到府檢測費為 300–500 元，委託維修可折抵，不施作則需支付檢測費；檢測後再確認施工項目和報價。"
  },
  {
    id: "faq-ep-3",
    question: "水管爆裂師傅來之前，我自己能做什麼應急措施？",
    answer: "請立即找到家中的自來水總閥（通常在廚房流理台下方或公共管道間）並將其關閉，可防止繼續漏水損壞地板牆面。關閉後請立即 LINE 或電話聯繫我們，告知地址與狀況。"
  },
  {
    id: "faq-ep-4",
    question: "加壓馬達一直轉不停是壞了嗎？",
    answer: "不一定是馬達本身損壞。可先試著將馬達端水閥關閉，若馬達立刻停止，代表室內管路存在漏水；若仍持續運轉，代表馬達壓力開關或控制盤故障。建議聯繫我們到場精確診斷。"
  },
  {
    id: "faq-ep-5",
    question: "跳電查修後找不到原因，也要收費嗎？",
    answer: "到府檢測費為 300–500 元，委託維修可折抵；未能判定原因時，仍需支付已事先確認的檢測費。我們會如實說明檢查結果及後續建議。"
  }
];

// WebPage Schema
const pageSchema = {
  "@context": "https://schema.org",
  "@type": "WebPage",
  "name": pageTitle,
  "description": pageDescription,
  "url": canonicalUrl
};

// Breadcrumbs Schema
const breadcrumbSchema = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    {
      "@type": "ListItem",
      "position": 1,
      "name": "首頁",
      "item": `${siteConfig.domain}/`
    },
    {
      "@type": "ListItem",
      "position": 2,
      "name": "服務項目",
      "item": `${siteConfig.domain}/services/`
    },
    {
      "@type": "ListItem",
      "position": 3,
      "name": "緊急水電維修",
      "item": canonicalUrl
    }
  ]
};


// Service Schema
const serviceSchema = {
  "@context": "https://schema.org",
  "@type": "Service",
  "serviceType": "EmergencyPlumbingRepair",
  "name": "緊急水電維修與故障排除",
  "provider": businessRef(),
  "areaServed": [
    {
      "@type": "AdministrativeArea",
      "name": "高雄市"
    },
    {
      "@type": "AdministrativeArea",
      "name": "屏東縣"
    }
  ],
  "description": "提供高雄、屏東緊急水電維修洽詢，包含跳電查修、水管破裂封管、馬桶堵塞疏通、加壓馬達故障排除。"
};

// FAQ Schema
const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": faqs.map((faq) => ({
    "@type": "Question",
    "name": faq.question,
    "acceptedAnswer": {
      "@type": "Answer",
      "text": faq.answer
    }
  }))
};

export default function EmergencyPlumbingRepairPage() {
  return (
    <>
      {/* JSON-LD Schemas — 由 Server Component 輸出 */}
      <JsonLd schema={pageSchema} />
      <JsonLd schema={breadcrumbSchema} />
      <JsonLd schema={serviceSchema} />
      <JsonLd schema={faqSchema} />

      {/* 互動式 Client Component */}
      <EmergencyPlumbingRepairClient />
    </>
  );
}
