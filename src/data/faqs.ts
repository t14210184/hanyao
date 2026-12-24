import { mixedFeePolicy, commercialSchedule } from "@/data/service-policy";
export interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

export const faqsData: FAQItem[] = [
  {
    id: "faq-schedule",
    question: "冷氣故障（不冷、漏水、噪音），最快多久可以到府檢修？",
    answer: "我們提供高雄與屏東地區快速檢修服務。家用冷氣到府時間依當日排程與地區安排，商用大系統則會指派專責工程組配合。建議您先行透過 LINE 傳送主機面板燈號、故障狀況或漏水照片，由師傅在線上為您免費進行初步判定，提升現場修復效率。"
  },
  {
    id: "faq-quote-fee",
    question: "到府估價要收費嗎？估價之後如果沒有要做可以嗎？",
    answer: `${mixedFeePolicy}我們堅持「先場勘、確認工法、詳細報價，客戶同意後才施工」，現場決不強迫推銷，即使估價後決定暫不施作也完全沒有問題。`
  },
  {
    id: "faq-cleaning-method",
    question: "冷氣清洗保養需要多久？需要拆回公司清洗嗎？",
    answer: "一般家用壁掛式冷氣清洗保養約 1.5 ~ 2 小時，吊隱式或天花板嵌入型約 2 ~ 3 小時。我們全部採用現場專業高壓水罩清洗，施工前會針對您的家具、地板與裝潢進行全面且嚴密的防水防塵包覆，清洗完畢後當場裝回，不需拆回公司。"
  },
  {
    id: "faq-warranty",
    question: "找焓耀安裝新冷氣或維修，有提供保固嗎？",
    answer: "有的。新機安裝除原廠提供的壓縮機與全機保固外，焓耀額外提供施工安裝保固；針對維修服務，更換的原廠專屬零件亦享有保固。保固條款皆會明列於報價單與售後服務憑證上，售後服務安心有保障。"
  },
  {
    id: "faq-commercial-night",
    question: "公司行號或餐飲店家的空調工程，可以配合非營業時間施工嗎？",
    answer: commercialSchedule
  }
];

export const lineFormDeliveryAnswer = "網站表單不會直接送到公司。手機會整理成 LINE 訊息，請在 LINE 按「傳送」；電腦可用手機掃描 QR，再在 LINE 傳送並補充需求。公司收到訊息後才能和您確認安排。";
