import type { Metadata } from "next";
import ContactForm from "@/components/ContactForm";
import CTAButton from "@/components/CTAButton";
import { siteConfig } from "@/data/site";

const title = "高雄・屏東冷氣安裝、維修與商用空調｜焓耀空調工程";
const description = "冷氣不冷、滴水、異音，或需要換新及商用空調規劃？先用 LINE 傳照片說明需求，或致電焓耀預約評估。";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/lp/chatgpt-ads/" },
  robots: { index: false, follow: true },
  openGraph: {
    title, description, url: "/lp/chatgpt-ads/", type: "website",
    images: [{ url: "/images/brand/hanyao-gear-512.png", width: 512, height: 512, alt: "焓耀空調工程齒輪標誌" }],
  },
};

const services = [
  ["01", "冷氣不冷、漏水或異音", "告訴我們故障何時出現；有錯誤燈號或滴水照片，可以一起傳。"],
  ["02", "冷氣安裝、換新與清洗", "提供室內機位置、空間照片與現有機型；尚未選機也可以先問。"],
  ["03", "商用空調規劃及保養", "提供使用場所、營業時間、現場平面圖或既有設備資料，方便安排評估。"],
] as const;

export default function ChatGptAdsLanding() {
  return (
    <main className="pt-24 pb-24">
      <section className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-16" aria-labelledby="landing-title">
        <div className="grid items-center gap-10 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="font-semibold tracking-wide text-sky-300">焓耀空調工程｜高雄・屏東</p>
            <h1 id="landing-title" className="mt-4 text-4xl font-extrabold leading-tight tracking-tight text-white sm:text-6xl">
              冷氣不冷、漏水？<br className="hidden sm:block" /> 先傳照片給我們
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-300">
              家用冷氣檢修、安裝與清洗，商用空調規劃與保養。先說明狀況，確認是否需要到府，再依現場條件報價。
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <CTAButton href={siteConfig.lineUrl} external trackEventName="line_click" trackParams={{ service_type: "general_ac", cta_position: "chatgpt_ads_hero" }} className="inline-flex min-h-12 items-center rounded-xl bg-emerald-400 px-5 font-bold text-slate-950 hover:bg-emerald-300">
                LINE 傳照片詢問
              </CTAButton>
              <CTAButton href={siteConfig.phone1Link} trackEventName="phone_click" trackParams={{ service_type: "general_ac", cta_position: "chatgpt_ads_hero" }} className="inline-flex min-h-12 items-center rounded-xl border border-slate-600 px-5 font-bold text-white hover:bg-slate-800">
                電話 {siteConfig.phone1}
              </CTAButton>
            </div>
            <p className="mt-4 text-slate-300">{siteConfig.businessHours}。到府時段及費用請先洽詢。</p>
          </div>
          <aside className="rounded-3xl border border-sky-800/60 bg-slate-900 p-6 sm:p-8">
            <p className="font-semibold tracking-wide text-sky-300">詢問前不用先選機型</p>
            <h2 className="mt-2 text-2xl font-bold text-white">傳這三樣，方便初步評估</h2>
            <ol className="mt-5 list-decimal space-y-3 pl-6 text-base leading-relaxed text-slate-200 marker:font-bold marker:text-sky-300">
              <li>所在縣市與行政區</li>
              <li>機型、故障狀況或要施工的空間</li>
              <li>設備、漏水位置或空間照片</li>
            </ol>
            <p className="mt-5 border-t border-slate-700 pt-4 text-slate-300">LINE 官方帳號 <strong className="text-white">@451vpomq</strong></p>
          </aside>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-12 sm:px-8" aria-labelledby="services-title">
        <h2 id="services-title" className="text-2xl font-bold text-white">我們可以協助什麼？</h2>
        <ul className="mt-5 grid gap-3 sm:grid-cols-3">
          {services.map(([number, label, detail]) => (
            <li key={number} className="rounded-2xl border border-slate-700 bg-slate-950/70 p-5">
              <span className="font-bold text-sky-300" aria-hidden="true">{number}</span>
              <h3 className="mt-2 text-lg font-bold text-white">{label}</h3>
              <p className="mt-2 leading-relaxed text-slate-300">{detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <section id="consultation" className="mx-auto grid max-w-6xl scroll-mt-24 gap-6 border-t border-slate-800 px-5 pt-10 sm:px-8 lg:grid-cols-[1fr_1.35fr]" aria-labelledby="consultation-title">
        <div>
          <h2 id="consultation-title" className="text-2xl font-bold text-white">想先整理需求？</h2>
          <p className="mt-3 text-base leading-relaxed text-slate-300">
            表單會整理成 LINE 詢問內容，不會直接送達焓耀。請在 LINE 確認並傳送；使用電腦可掃碼，再補上需求與照片。
          </p>
          <a className="mt-4 inline-block text-sky-300 underline underline-offset-4" href="/privacy/">隱私政策</a>
        </div>
        <ContactForm formLocation="chatgpt_ads_consultation_form" />
      </section>
    </main>
  );
}
