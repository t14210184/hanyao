/** Owner-confirmed scope only. Do not add prices, availability or service promises without confirmation. */
export const serviceOpeningHours = {
  dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  opens: "08:00",
  closes: "17:00",
};
export const serviceHoursText = `週一至週五 ${serviceOpeningHours.opens}–${serviceOpeningHours.closes}`;
export const freeAssessment = "安裝、清洗、商用空調到府場勘與估價免費";
export const remoteTravelNotice = "偏遠地區如有車馬費，會事先告知。";
export const repairInspectionFee = "到府檢測費為 300–500 元，委託維修可折抵，不施作則需支付檢測費。";
export const mixedFeePolicy = `${freeAssessment}；${remoteTravelNotice}冷氣維修、緊急水電${repairInspectionFee}`;
export const offHoursContact = `營業時間為${serviceHoursText}，沒有 24 小時或夜間到府服務。非營業時間可先用 LINE 留下地址、狀況與照片，我們將在營業時間回覆。`;
export const commercialSchedule = `請先提供營業時段及施工需求，我們依營業時間內可安排的工程時間與您確認，不承諾夜間、週末或假日施工。${offHoursContact}`;
export const commercialCleaningAnswer = `營業場所因為長時間運轉且空氣流通量大，極易累積灰塵油煙。我們提供商用空調定期清洗保養服務。${commercialSchedule}`;
export const emergencyContactAnswer = `${offHoursContact}如有漏電或大量漏水，請在安全可及、無觸電風險時先關總電源或自來水總閥；切勿接觸帶電或濕水的設備。有立即危險請撥 119。`;
