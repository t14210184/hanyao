// Business identifiers admitted into contact telemetry and generic LINE messages.
const CANONICAL = {
  "about_general": "about_general",
  "ac_cleaning": "ac_cleaning",
  "ac_installation": "ac_installation",
  "ac_installation_pingtung": "ac_installation_pingtung",
  "ac_relocation": "ac_relocation",
  "ac_repair": "ac_repair",
  "commercial_ac": "commercial_ac",
  "contact_general": "contact_general",
  "contact_page": "contact_page",
  "emergency_plumbing": "emergency_plumbing",
  "erv": "erv",
  "faq_general": "faq_general",
  "general": "general",
  "plumbing_leak": "plumbing_leak",
  "privacy_general": "privacy_general",
  "rewiring": "rewiring",
  "services_index": "services_index",
} as const;
export type ServiceType = keyof typeof CANONICAL;

const ALIASES: Readonly<Record<string, ServiceType>> = {
  "ac-cleaning": "ac_cleaning",
  "ac-installation": "ac_installation",
  "ac-relocation": "ac_relocation",
  "ac-repair": "ac_repair",
  "chiller-system": "commercial_ac",
  "cleaning-airflow": "ac_cleaning",
  "cleaning-drip": "ac_cleaning",
  "cleaning-multiple": "ac_cleaning",
  "cleaning-odor": "ac_cleaning",
  "cleaning-other": "ac_cleaning",
  "cleaning-quote": "ac_cleaning",
  "cleaning-split": "ac_cleaning",
  "commercial-ac": "commercial_ac",
  "commercial-ac-chiller": "commercial_ac",
  "commercial-ac-factory": "commercial_ac",
  "commercial-ac-maintenance": "commercial_ac",
  "commercial-ac-office": "commercial_ac",
  "commercial-ac-other": "commercial_ac",
  "commercial-ac-restaurant": "commercial_ac",
  "commercial-ac-vrf": "commercial_ac",
  "emergency-plumbing": "emergency_plumbing",
  "factory-ac": "commercial_ac",
  "install-concealed": "ac_installation",
  "install-other": "ac_installation",
  "install-outdoor-assessment": "ac_installation",
  "install-piping-drainage": "ac_installation",
  "install-quote": "ac_installation",
  "install-replacement": "ac_installation",
  "install-split": "ac_installation",
  "maintenance-contract": "commercial_ac",
  "office-ac": "commercial_ac",
  "plumbing-leak": "plumbing_leak",
  "repair-leaking": "ac_repair",
  "repair-no-power": "ac_repair",
  "repair-noise": "ac_repair",
  "repair-not-cold": "ac_repair",
  "repair-other": "ac_repair",
  "repair-quote": "ac_repair",
  "repair-refrigerant": "ac_repair",
  "repair-trip": "ac_repair",
  "restaurant-retail": "commercial_ac",
  "vrf-vrv": "commercial_ac",
};
export function normalizeServiceType(value: unknown): ServiceType | undefined {
  if (typeof value !== "string") return undefined;
  if (Object.hasOwn(CANONICAL, value)) return CANONICAL[value as ServiceType];
  return Object.hasOwn(ALIASES, value) ? ALIASES[value] : undefined;
}
const LABELS: Partial<Record<ServiceType, string>> = {
  ac_repair: "冷氣維修",
  ac_cleaning: "冷氣清洗",
  ac_installation: "冷氣安裝",
  ac_installation_pingtung: "冷氣安裝",
  commercial_ac: "商用空調",
  ac_relocation: "冷氣移機",
  erv: "全熱交換器",
  emergency_plumbing: "緊急水電維修",
  plumbing_leak: "漏水檢修",
  rewiring: "配線更新",
};
export function lineServiceLabel(input: unknown): string | undefined {
  const key = normalizeServiceType(input);
  return key ? LABELS[key] : undefined;
}
