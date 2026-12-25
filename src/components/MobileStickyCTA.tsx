"use client";

import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { siteConfig } from "@/data/site";
import CTAButton from "./CTAButton";
import { trackEvent } from "@/lib/tracking";

export default function MobileStickyCTA() {
  const pathname = usePathname();
  const isCommercial =
    pathname?.includes("/services/commercial-ac") || pathname?.includes("/lp/commercial-ac");
  const isRepair =
    pathname?.includes("/services/ac-repair") || pathname?.includes("/lp/ac-repair");
  const isCleaning = pathname?.includes("/services/ac-cleaning") || pathname?.includes("/lp/ac-cleaning");
  const isInstallation = pathname?.includes("/services/ac-installation") || pathname?.includes("/lp/ac-installation");
  const isPaidServiceLanding = isCommercial || isRepair || isCleaning || isInstallation;
  const [hasContactSection, setHasContactSection] = useState(false);

  // Keep the mobile sticky bar aligned with each Search landing page's primary
  // promise while preserving phone/form fallbacks and the existing LINE handoff.
  const serviceType = isCommercial
    ? "commercial_ac"
    : isRepair
      ? "ac_repair"
      : isCleaning
        ? "ac_cleaning"
        : isInstallation
          ? "ac_installation"
          : "general";
  const phoneText = isCommercial
    ? "商用電話"
    : isRepair
      ? "電話詢問"
      : isCleaning
        ? "清洗電話"
        : isInstallation
          ? "安裝電話"
          : "電話聯絡";
  const lineText = isCommercial
    ? "傳平面圖"
    : isRepair
      ? "傳照片／症狀"
      : isCleaning
        ? "傳機型／台數"
        : isInstallation
          ? "傳現場照片"
          : "LINE諮詢";

  useEffect(() => {
    const contactSectionExists = !!document.getElementById("contact-section");
    setHasContactSection(contactSectionExists);
  }, [pathname]);

  const appointmentHref = hasContactSection ? "#contact-section" : "/contact/";
  const appointmentText = hasContactSection
    ? isCommercial
      ? "預約場勘"
      : isRepair
        ? "完整估價"
        : isCleaning
          ? "完整預約"
          : isInstallation
            ? "安裝估價"
            : "預約估價"
    : "聯絡表單";

  const handleAppointmentClick = (e: React.MouseEvent) => {
    if (hasContactSection) {
      e.preventDefault();

      trackEvent("sticky_cta_scroll", {
        cta_position: "mobile_sticky_bar",
        destination_element: "contact-section",
        service_type: serviceType,
      });

      const element = document.getElementById("contact-section");
      if (element) {
        element.scrollIntoView({ behavior: "smooth" });
      }
    }
  };

  const phoneButton = (
    <CTAButton
      href={siteConfig.phone1Link}
      trackEventName="phone_click"
      trackParams={{ service_type: serviceType, cta_position: "mobile_sticky_bar" }}
      className="flex-1 flex flex-col items-center justify-center bg-slate-800 text-white hover:bg-slate-700 py-3 rounded-xl font-bold border border-slate-700 text-sm sm:text-lg min-h-[64px] gap-1 transition-colors"
    >
      <svg className="w-6 h-6 text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.94.725l.548 2.2a1 1 0 01-.321.988l-1.305.98a10.582 10.582 0 004.872 4.872l.98-1.305a1 1 0 01.988-.321l2.2.548a1 1 0 01.725.94V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
      </svg>
      <span>{phoneText}</span>
    </CTAButton>
  );

  const lineButton = (
    <CTAButton
      href={siteConfig.lineUrl}
      external
      trackEventName="line_click"
      trackParams={{ service_type: serviceType, cta_position: "mobile_sticky_bar" }}
      className={`${isPaidServiceLanding ? "flex-[1.35]" : "flex-1"} flex flex-col items-center justify-center bg-green-600 hover:bg-green-500 text-white py-3 rounded-xl font-extrabold text-sm sm:text-lg min-h-[64px] gap-1 shadow-md shadow-green-950/20 transition-colors`}
    >
      <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
      <span>{lineText}</span>
    </CTAButton>
  );

  const appointmentButton = (
    <CTAButton
      href={appointmentHref}
      onClick={handleAppointmentClick}
      className="flex-1 flex flex-col items-center justify-center bg-orange-500 hover:bg-orange-400 text-white py-3 rounded-xl font-bold text-sm sm:text-lg min-h-[64px] gap-1 shadow-md shadow-orange-950/20 transition-colors"
    >
      <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <span>{appointmentText}</span>
    </CTAButton>
  );

  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-850 shadow-2xl py-3 px-4 flex items-center justify-between gap-2 safe-bottom">
      {isPaidServiceLanding ? lineButton : phoneButton}
      {isPaidServiceLanding ? phoneButton : lineButton}
      {appointmentButton}
    </div>
  );
}
