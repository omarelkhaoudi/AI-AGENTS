import { HKIDS_DOCUMENT_TYPES } from "./document-schema.js";

// The words a document prints of its own, in the language the company chose
// for its documents (its sheet): French, or Arabic, written right to left.
// What the company and its clients wrote (names, designations, mentions, the
// sheet's lines) is printed as they wrote it.

const T = HKIDS_DOCUMENT_TYPES;

const FR = Object.freeze({
  titles: Object.freeze({ [T.QUOTE]: "DEVIS", [T.DELIVERY_NOTE]: "BON DE LIVRAISON", [T.INVOICE]: "FACTURE", [T.PURCHASE_ORDER]: "BON DE COMMANDE", [T.CREDIT_NOTE]: "AVOIR", [T.PAYMENT_RECEIPT]: "REÇU DE PAIEMENT" }),
  number: "N°",
  date: "Date",
  addressedTo: "Adressé à :",
  columns: Object.freeze({ designation: "Désignation", quantity: "Qté", unit: "Unité", unitPriceHt: "Prix unitaire HT", unitPriceHtShort: "PU HT", tva: "TVA", unitPriceTtc: "PU TTC", amountHt: "Montant HT", totalHt: "Total HT", totalTtc: "Total TTC", amount: "Montant" }),
  totalHt: "TOTAL HT",
  totalTva: (percent) => `TOTAL TVA ${percent} %`,
  totalTtc: "TOTAL TTC",
  totalBrutHt: "TOTAL BRUT HT",
  totalNetHt: "TOTAL NET HT",
  // A quote by lots, with options beside its price.
  option: "Option",
  subtotal: "Sous-total",
  inOption: "en option, hors total",
  optionsHt: "OPTIONS HT",
  totalTtcWithoutOptions: "TOTAL TTC SANS OPTION",
  totalTtcWithOptions: "TOTAL TTC AVEC OPTION",
  received: "MONTANT REÇU",
  specifications: "CARACTÉRISTIQUES ET FINITIONS",
  paymentTerms: "CONDITIONS DE RÈGLEMENT",
  paymentMethod: "Moyen de paiement",
  note: "Note",
  referenceImage: "VISUEL DE RÉFÉRENCE",
  name: "Nom :",
  closing: Object.freeze({
    [T.PURCHASE_ORDER]: { title: "BON POUR ACCORD", left: (company) => `Pour ${company}`, right: "Le client", leftSign: "Signature / Cachet :", rightSign: "Signature :" },
    [T.QUOTE]: { title: "BON POUR ACCORD", left: (company) => `Pour ${company}`, right: "Le client", leftSign: "Signature / Cachet :", rightSign: "Date et signature :" },
    [T.DELIVERY_NOTE]: { title: "RÉCEPTION DE LA LIVRAISON", left: (company) => `Livré par ${company}`, right: "Reçu par le client", leftSign: "Signature / Cachet :", rightSign: "Date et signature :" },
    [T.PAYMENT_RECEIPT]: { title: "POUR ACQUIT", left: (company) => `Reçu par ${company}`, right: "Versé par le client", leftSign: "Signature / Cachet :", rightSign: "Signature :" }
  }),
  settlement: Object.freeze({ [T.CREDIT_NOTE]: { title: "RÈGLEMENT DE L'AVOIR", method: "Règlement" }, [T.PAYMENT_RECEIPT]: { title: "MODE DE PAIEMENT", method: "Payé par" } }),
  references: Object.freeze({ "Référence devis": "Référence devis", "Référence facture": "Référence facture", "Référence BL": "Référence BL", "Référence abonnement": "Référence abonnement", "Référence": "Référence" }),
  due: (text) => text,
  method: (text) => text,
  discount: (label) => label
});

const AR = Object.freeze({
  titles: Object.freeze({ [T.QUOTE]: "عرض سعر", [T.DELIVERY_NOTE]: "وصل التسليم", [T.INVOICE]: "فاتورة", [T.PURCHASE_ORDER]: "سند الطلب", [T.CREDIT_NOTE]: "إشعار دائن", [T.PAYMENT_RECEIPT]: "وصل الأداء" }),
  number: "رقم",
  date: "التاريخ",
  addressedTo: "إلى :",
  columns: Object.freeze({ designation: "البيان", quantity: "الكمية", unit: "الوحدة", unitPriceHt: "ثمن الوحدة", unitPriceHtShort: "ثمن الوحدة", tva: "الضريبة", unitPriceTtc: "الثمن مع الرسوم", amountHt: "المبلغ دون الرسوم", totalHt: "المجموع دون الرسوم", totalTtc: "المجموع مع الرسوم", amount: "المبلغ" }),
  totalHt: "المجموع دون الرسوم",
  totalTva: (percent) => `ض.ق.م ${percent} %`,
  totalTtc: "المجموع مع الرسوم",
  totalBrutHt: "المجموع الخام دون الرسوم",
  totalNetHt: "المجموع الصافي دون الرسوم",
  option: "اختياري",
  subtotal: "المجموع الجزئي",
  inOption: "اختياري، خارج المجموع",
  optionsHt: "الاختيارات دون الرسوم",
  totalTtcWithoutOptions: "المجموع مع الرسوم بدون الاختيارات",
  totalTtcWithOptions: "المجموع مع الرسوم مع الاختيارات",
  received: "المبلغ المستلم",
  specifications: "المواصفات والتشطيبات",
  paymentTerms: "شروط الأداء",
  paymentMethod: "طريقة الأداء",
  note: "ملاحظة",
  referenceImage: "الصورة المرجعية",
  name: "الاسم :",
  closing: Object.freeze({
    [T.PURCHASE_ORDER]: { title: "موافقة", left: (company) => `عن ${company}`, right: "الزبون", leftSign: "التوقيع / الختم :", rightSign: "التوقيع :" },
    [T.QUOTE]: { title: "موافقة", left: (company) => `عن ${company}`, right: "الزبون", leftSign: "التوقيع / الختم :", rightSign: "التاريخ والتوقيع :" },
    [T.DELIVERY_NOTE]: { title: "استلام البضاعة", left: (company) => `سلمه ${company}`, right: "استلمه الزبون", leftSign: "التوقيع / الختم :", rightSign: "التاريخ والتوقيع :" },
    [T.PAYMENT_RECEIPT]: { title: "للإبراء", left: (company) => `استلمه ${company}`, right: "دفعه الزبون", leftSign: "التوقيع / الختم :", rightSign: "التوقيع :" }
  }),
  settlement: Object.freeze({ [T.CREDIT_NOTE]: { title: "تسوية الإشعار", method: "التسوية" }, [T.PAYMENT_RECEIPT]: { title: "طريقة الأداء", method: "أدي بواسطة" } }),
  references: Object.freeze({ "Référence devis": "مرجع عرض السعر", "Référence facture": "مرجع الفاتورة", "Référence BL": "مرجع وصل التسليم", "Référence abonnement": "مرجع الاشتراك", "Référence": "المرجع" }),
  // The moments of a payment plan and the usual ways of paying, told in
  // Arabic; anything else as written.
  due: (text) => ({ "à la commande": "عند الطلب", "avant livraison": "قبل التسليم", "à la livraison": "عند التسليم", "après installation": "بعد التركيب" })[String(text).trim()] ?? text,
  method: (text) => ({ "virement bancaire": "تحويل بنكي", virement: "تحويل بنكي", "espèces": "نقدا", "chèque": "شيك", "carte bancaire": "بطاقة بنكية", "effet": "كمبيالة" })[String(text).trim().toLowerCase()] ?? text,
  discount: (label) => String(label).replace(/^REMISE\b/, "خصم")
});

export function documentLabels(language = "fr") {
  return language === "ar" ? AR : FR;
}

// The designation of a line offered as an option, as printed: « Option : … »,
// unless the company already wrote it so.
export function optionDesignation(designation, t = FR) {
  const given = String(designation ?? "").trim();
  return /^option\b/i.test(given) || given.startsWith(t.option) ? given : `${t.option} : ${given}`;
}

// The title of a lot's sub-total row.
export function subtotalLabel(run, t = FR) {
  return `${t.subtotal} ${run.lot}${run.allOptions ? ` (${t.inOption})` : ""}`;
}

// The rate a document was counted with, as it is written: 20, or 5,5.
export function vatPercent(document) {
  return String(Math.round(Number(document.totals?.tvaRate ?? document.tvaRate ?? 0.2) * 10_000) / 100).replace(".", ",");
}
