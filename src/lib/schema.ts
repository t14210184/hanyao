import { siteConfig } from "@/data/site";

export const businessRef = () => ({ "@id": siteConfig.businessId });

export const businessNode = () => ({
    "@context": "https://schema.org",
    "@type": "HVACBusiness",
    "@id": siteConfig.businessId,
    "name": siteConfig.legalName,
    "alternateName": "焓耀空調",
    "url": siteConfig.domain,
    "telephone": siteConfig.phoneE164,
    "email": siteConfig.email,
    "taxID": siteConfig.taxId,
    "priceRange": "$$",
    "description": "焓耀空調工程有限公司具備經濟部冷凍空調業登記（字號：經冷字第 1120002883 號，登記為 E602011 冷凍空調工程業丙等），且為台灣區冷凍空調工程工業同業公會會員。旗下技師持有乙級冷凍空調裝修技術士證照，專精高雄與屏東地區之商用空調工程規劃、冷氣安裝、維修、清洗與保養。",
    "knowsAbout": [
      "經濟部冷凍空調業登記 經冷字第 1120002883 號",
      "E602011 冷凍空調工程業",
      "台灣區冷凍空調工程工業同業公會會員",
      "乙級冷凍空調裝修技術士",
      "高雄屏東空調工程",
      "商用空調工程",
      "冷氣安裝維修清洗保養"
    ],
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
    "openingHoursSpecification": { "@type": "OpeningHoursSpecification", ...siteConfig.openingHours },
    "address": { "@type": "PostalAddress", ...siteConfig.address }
  });

export const areaServiceNode = (input: { name: string; description: string; url: string; area: string }) => ({
  "@context": "https://schema.org",
  "@type": "Service",
  name: input.name,
  description: input.description,
  url: input.url,
  provider: businessRef(),
  areaServed: { "@type": "AdministrativeArea", name: input.area },
});
