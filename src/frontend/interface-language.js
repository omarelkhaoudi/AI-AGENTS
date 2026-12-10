// The language of the cockpit's menu (the start questionnaire, « Langue de
// travail de l'équipe »). The menu and the title of each view are told in
// Arabic or in English; the screens themselves are written in French and stay
// so for now, which is why the page keeps its direction and its « lang ».
// French is what the page carries: nothing is replaced for it.
//
// [label of the menu, title of the view]

export const INTERFACE_LANGUAGES = Object.freeze(["fr", "ar", "en"]);

export const VIEW_NAMES = Object.freeze({
  en: Object.freeze({
    director: ["Briefing", "Daily briefing"],
    approvals: ["Approvals", "Approvals"],
    plans: ["Plans", "Action plans"],
    cash: ["Cash", "Cash book"],
    saas: ["Subscriptions", "Subscriptions"],
    whatsapp: ["WhatsApp", "WhatsApp Business"],
    orders: ["Orders", "Workshop book"],
    improvement: ["Improvement", "Continuous improvement"],
    stock: ["Stock", "Materials in stock"],
    hr: ["HR team", "HR team"],
    clients: ["Clients", "Clients and prospects"],
    admin: ["Administration", "Administration"],
    team: ["AI team", "AI team"],
    company: ["Company", "Company settings"],
    documents: ["Documents", "Documents"],
    quotes: ["Quotes", "Quote preparation"],
    file: ["File", "Sales file"],
    more: ["More", "More"]
  }),
  ar: Object.freeze({
    director: ["الملخص", "ملخص اليوم"],
    approvals: ["الموافقات", "الموافقات"],
    plans: ["الخطط", "خطط العمل"],
    cash: ["الصندوق", "دفتر الصندوق"],
    saas: ["الاشتراكات", "الاشتراكات"],
    whatsapp: ["واتساب", "واتساب للأعمال"],
    orders: ["الطلبيات", "دفتر الورشة"],
    improvement: ["التحسين", "التحسين المستمر"],
    stock: ["المخزون", "مخزون المواد"],
    hr: ["الموارد البشرية", "فريق الموارد البشرية"],
    clients: ["الزبناء", "الزبناء والمحتملون"],
    admin: ["الإدارة", "الشؤون الإدارية"],
    team: ["فريق الذكاء الاصطناعي", "فريق الذكاء الاصطناعي"],
    company: ["الشركة", "إعدادات الشركة"],
    documents: ["الوثائق", "الوثائق"],
    quotes: ["عروض الأسعار", "إعداد عرض سعر"],
    file: ["الملف", "الملف التجاري"],
    more: ["المزيد", "المزيد"]
  })
});

export const interfaceLanguage = (value) => (INTERFACE_LANGUAGES.includes(value) ? value : "fr");

// The title of a view in the language, or the French one given.
export function viewTitle(language, view, french) {
  return VIEW_NAMES[interfaceLanguage(language)]?.[view]?.[1] ?? french;
}

// The label of a view in the menu, or the French one given.
export function viewLabel(language, view, french) {
  return VIEW_NAMES[interfaceLanguage(language)]?.[view]?.[0] ?? french;
}
