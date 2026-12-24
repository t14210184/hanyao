import type { Metadata } from "next";

const brandShare = {
  url: "https://www.xusen.pro/images/brand-share.png",
  width: 1200,
  height: 630,
  alt: "焓耀空調工程網站識別",
};

/** Keep each route's existing title, description, index policy and canonical. */
export function buildPageMetadata(metadata: Metadata): Metadata {
  return {
    ...metadata,
    openGraph: { ...metadata.openGraph, images: metadata.openGraph?.images ?? [brandShare] },
    twitter: { card: "summary_large_image", ...metadata.twitter, images: metadata.twitter?.images ?? [brandShare.url] },
  };
}
