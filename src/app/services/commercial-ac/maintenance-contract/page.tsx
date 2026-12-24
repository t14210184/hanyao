import { buildPageMetadata } from "@/lib/seo";
import React from "react";
import { Metadata } from "next";
import { commercialSubpagesData } from "../subpageData";
import CommercialAcSubpageTemplate from "../CommercialAcSubpageTemplate";

const slug = "maintenance-contract";
const data = commercialSubpagesData[slug];

export const metadata: Metadata = buildPageMetadata({
  title: data.title,
  description: data.description,
  alternates: {
    canonical: data.canonical,
  },
  openGraph: {
    title: data.ogTitle,
    description: data.ogDescription,
    url: data.canonical,
    type: "website",
  },
});

export default function MaintenanceContractPage() {
  return <CommercialAcSubpageTemplate data={data} />;
}
