import type { Metadata } from "next";
import { siteConfig } from "@/data/site";

const brandShare = {
  url: "https://www.xusen.pro/images/brand-share.png",
  width: 1200,
  height: 630,
  alt: "焓耀空調工程網站識別",
};

/** Keep each route's existing title, description, index policy and canonical. */
export function buildPageMetadata(metadata: Metadata): Metadata {
  const canonical = metadata.alternates?.canonical;
  const canonicalUrl = typeof canonical === "string" || canonical instanceof URL ? canonical : canonical?.url;
  return {
    ...metadata,
    openGraph: {
      ...metadata.openGraph,
      siteName: metadata.openGraph?.siteName ?? siteConfig.brandName,
      locale: metadata.openGraph?.locale ?? "zh_TW",
      url: metadata.openGraph?.url ?? canonicalUrl,
      images: metadata.openGraph?.images ?? [brandShare],
    },
    twitter: { card: "summary_large_image", ...metadata.twitter, images: metadata.twitter?.images ?? [brandShare.url] },
  };
}
