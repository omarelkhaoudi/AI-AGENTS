import assert from "node:assert/strict";
import test from "node:test";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { CURRENCIES } from "../src/company/currency.js";
import { amountInArabicWords, integerInArabicWords } from "../src/documents/amount-in-words.js";
import { renderHkidsDocx } from "../src/documents/docx-renderer.js";
import { amountInWordsSentenceArabic } from "../src/documents/pdf-renderer.js";
import { docxDocumentXml } from "../test-support/document-text.js";

// The Arabic documents complete (cahier des charges plateforme, Lot 1): the
// amount written out in Arabic words, and the Word copy in Arabic, right to
// left, as its PDF. Invented client and figures.

const client = { name: "Client Exemple", address: "Fès" };
const invoice = {
  documentType: "invoice", documentNumber: "80", date: "10/11/2026", object: "Vente de mobilier", client, quoteReference: "170",
  items: [{ designation: "Bureau sur mesure", unit: "U", quantity: 1, unitPriceHt: 1000, tva: 200, unitPriceTtc: 1200, netAmountHt: 1000, amountHt: 1000, totalTtc: 1200 }],
  totals: { totalHt: 1000, tva: 200, totalTtc: 1200 },
  payment: { method: "virement bancaire", terms: "À réception" }
};
const receipt = {
  documentType: "payment_receipt", documentNumber: "12", date: "12/11/2026", client,
  items: [{ designation: "Acompte de 60 % sur devis n° 170", amountHt: 4500 }],
  totals: { totalHt: 4500, tva: 0, totalTtc: 4500 },
  payment: { method: "espèces" }
};

const documentXml = async (bytes) => docxDocumentXml(bytes);

const words = (xml) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((match) => match[1]).join(" | ");

test("an amount is written out in Arabic, the noun agreeing with its number", () => {
  const cases = [
    [1, "درهم واحد"], [2, "درهمان"], [3, "ثلاثة دراهم"], [11, "أحد عشر درهما"], [25, "خمسة وعشرون درهما"],
    [100, "مائة درهم"], [200, "مائتا درهم"], [1200, "ألف ومائتا درهم"], [2000, "ألفا درهم"], [4500, "أربعة آلاف وخمسمائة درهم"],
    [15000, "خمسة عشر ألف درهم"], [15500, "خمسة عشر ألفا وخمسمائة درهم"], [200000, "مائتا ألف درهم"], [1000000, "مليون درهم"],
    [1798.8, "ألف وسبعمائة وثمانية وتسعون درهما وثمانون سنتيما"], [0.5, "صفر درهم وخمسون سنتيما"]
  ];
  for (const [value, expected] of cases) {
    assert.equal(amountInArabicWords(value), expected, String(value));
  }
  assert.equal(amountInArabicWords(3, CURRENCIES.USD.ar), "ثلاثة دولارات");
  assert.equal(amountInArabicWords(1200, CURRENCIES.EUR.ar), "ألف ومائتا يورو");
  assert.equal(integerInArabicWords(0), "صفر");
  assert.equal(amountInWordsSentenceArabic(receipt), "حُدد هذا الوصل في مبلغ : أربعة آلاف وخمسمائة درهم");
  assert.equal(amountInWordsSentenceArabic({ ...receipt, documentType: "credit_note", totals: { totalTtc: 1200 } }), "حُدد هذا الإشعار في مبلغ : ألف ومائتا درهم مع احتساب الرسوم");
});

test("a Word copy in Arabic says its words in Arabic, right to left, and the client's as written", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  applyCompanySettings({ fields: { documentLanguage: "ar" } });
  const xml = await documentXml(await renderHkidsDocx(invoice));
  const text = words(xml);
  assert.match(xml, /<w:bidi\/>/, "paragraphs right to left");
  assert.match(xml, /<w:rtl\/>/, "runs right to left");
  assert.match(xml, /<w:bidiVisual\/>/, "tables mirrored");
  for (const arabic of ["فاتورة رقم 80", "التاريخ : 10/11/2026", "إلى :", "البيان", "المجموع مع الرسوم", "طريقة الأداء : تحويل بنكي", "الموضوع : Vente de mobilier", "مرجع عرض السعر"]) {
    assert.ok(text.includes(arabic), `${arabic} in ${text}`);
  }
  assert.ok(text.includes("Client Exemple") && text.includes("Bureau sur mesure"), "the client and the designation as written");
  assert.doesNotMatch(text, /FACTURE|Adressé à|TOTAL TTC|Désignation|Moyen de paiement/, "no French label left");

  const receiptText = words(await documentXml(await renderHkidsDocx(receipt)));
  assert.ok(receiptText.includes("حُدد هذا الوصل في مبلغ : أربعة آلاف وخمسمائة درهم."), "the sum in Arabic words");
  assert.ok(receiptText.includes("وصل الأداء رقم 12") && receiptText.includes("للإبراء") && receiptText.includes("أدي بواسطة : نقدا"));
  assert.doesNotMatch(receiptText, /POUR ACQUIT|Arrêté|Payé par/);
});

test("in French the Word copy is unchanged", async () => {
  applyCompanySettings({ fields: {} });
  const xml = await documentXml(await renderHkidsDocx(invoice));
  const text = words(xml);
  assert.doesNotMatch(xml, /<w:bidi\/>|<w:rtl\/>|bidiVisual/);
  for (const french of ["FACTURE N° 80", "Date : 10/11/2026", "Adressé à :", "TOTAL TTC", "Moyen de paiement : virement bancaire"]) {
    assert.ok(text.includes(french), french);
  }
});
