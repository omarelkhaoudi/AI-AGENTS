import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { readSettings } from "../src/company/company-settings.js";
import { hasArabic, joinArabic, visualRuns } from "../src/documents/arabic-text.js";
import { documentLabels } from "../src/documents/document-labels.js";
import { documentLanguage, documentModel } from "../src/documents/hkids-template.js";
import { renderHkidsPdf, resolveArabicFontPath } from "../src/documents/pdf-renderer.js";
import { pdfText } from "../test-support/document-text.js";

// The documents' models and their Arabic version (cahier des charges
// plateforme, Lot 1): the direction chooses a layout and a language in its
// sheet; an Arabic document is drawn right to left. Invented data only.

const quote = {
  documentType: "quote",
  documentTitle: "Devis",
  documentNumber: "7",
  date: "09/12/2026",
  object: "Chambre enfant",
  client: { name: "Client Exemple", address: "Fès" },
  items: [{ designation: "Bureau sur mesure", unit: "U", quantity: 1, unitPriceHt: 10000, amountHt: 10000 }],
  totals: { totalHt: 10000, tva: 2000, totalTtc: 12000 },
  tvaRate: 0.2,
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

const chars = (text) => [...text].map((char) => char.charCodeAt(0).toString(16));

test("the model and the language are chosen among those offered", (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  assert.deepEqual(readSettings({ documentModel: "sobre", documentLanguage: "ar" }), { documentModel: "sobre", documentLanguage: "ar" });
  assert.throws(() => readSettings({ documentModel: "fantaisie" }), (error) => error.code === "CHOICE_INVALID" && error.field === "documentModel");
  assert.throws(() => readSettings({ documentLanguage: "en" }), (error) => error.code === "CHOICE_INVALID");
  assert.equal(documentModel(), "classique", "the green bands they always had");
  assert.equal(documentLanguage(), "fr");
  applyCompanySettings({ fields: { documentModel: "bandeau", documentLanguage: "ar" } });
  assert.equal(documentModel(), "bandeau");
  assert.equal(documentLanguage(), "ar");
});

test("an Arabic word is joined letter by letter, lam-alef as one glyph", () => {
  // سلام: initial sin, final lam-alef, isolated mim (alef does not join on).
  assert.deepEqual(chars(joinArabic("سلام")), ["feb3", "fefc", "fee1"]);
  // بيت: initial, medial, final.
  assert.deepEqual(chars(joinArabic("بيت")), ["fe91", "fef4", "fe96"]);
  // دار: dal and alef join only a letter before them that joins on.
  assert.deepEqual(chars(joinArabic("دار")), ["fea9", "fe8d", "fead"], "dal and alef never join the letter after them: all three stand alone");
  assert.equal(joinArabic("Client"), "Client");
  assert.equal(hasArabic("Client Exemple"), false);
});

test("a line of an Arabic document is drawn from left to right, run by run, figures as they read", () => {
  const runs = visualRuns("التاريخ : 09/12/2026");
  assert.deepEqual(runs.map((run) => run.rtl), [false, true], "the date on the left, the word and its colon on the right");
  assert.equal(runs[0].text, "09/12/2026");
  assert.equal(runs[1].text, `${joinArabic("التاريخ")} :`, "the Arabic run in reading order: the font engine turns it");
  assert.deepEqual(visualRuns("Client Exemple"), [{ text: "Client Exemple", rtl: false }]);
  const total = visualRuns("المجموع مع الرسوم");
  assert.equal(total.length, 1);
  assert.equal(documentLabels("ar").titles.invoice, "فاتورة");
  assert.equal(documentLabels("ar").due("à la commande"), "عند الطلب");
  assert.equal(documentLabels("ar").method("virement bancaire"), "تحويل بنكي");
  assert.equal(documentLabels("ar").method("Traite à 30 jours"), "Traite à 30 jours", "anything else as written");
});

test("each model draws the same document on one page, each its own way", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const drawn = {};
  for (const model of ["classique", "bandeau", "sobre"]) {
    applyCompanySettings({ fields: { documentModel: model } });
    const pdf = await renderHkidsPdf(quote);
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1, model);
    const text = await pdfText(pdf);
    assert.match(text, /DEVIS N° 7/, model);
    assert.match(text, /TOTAL TTC/, model);
    drawn[model] = pdf.length;
  }
  assert.equal(new Set(Object.values(drawn)).size, 3, "three different drawings");
});

test("an Arabic document carries its words in Arabic and the client's as written", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  try {
    await resolveArabicFontPath("regular");
  } catch {
    t.skip("no Arabic font on this machine");
    return;
  }
  applyCompanySettings({ fields: { documentLanguage: "ar" } });
  const pdf = await renderHkidsPdf(quote);
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 1);
  const text = await pdfText(pdf);
  assert.ok(text.includes("Client Exemple"), "the client as written");
  assert.ok(text.includes("09/12/2026"), "the date as it reads");
  assert.ok(text.includes("12 000,00 DH"));
  assert.ok(text.includes(joinArabic("الرسوم")) || text.includes([...joinArabic("الرسوم")].reverse().join("")), "an Arabic word, joined");
  assert.doesNotMatch(text, /TOTAL TTC|Adressé à/, "no French label left");
});
