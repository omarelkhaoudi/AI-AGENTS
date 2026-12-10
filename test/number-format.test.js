import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { readWordText } from "../src/agent/chat-attachments.js";
import { applyCompanySettings, printedDocumentNumber } from "../src/company/company-profile.js";
import { CompanySettingsError, createCompanySettingsBook } from "../src/company/company-settings.js";
import { NumberingError, firstNumber, parseNumbering, printedNumber, writeNumbering } from "../src/documents/number-format.js";

// « Chaque entreprise doit pouvoir paramétrer […] sa numérotation » (CDC
// section 7 ; cahier des charges plateforme, section 4). The number of a
// series stays a plain integer inside the cockpit; the company sets how it is
// printed and where each series starts. Invented figures only.

const QUOTE = {
  documentType: "quote", documentNumber: "", date: "10/12/2026", object: "Chambre enfant", client: { name: "Client Exemple", address: "1 rue Exemple" },
  items: [{ designation: "Lit cabane", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
  totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

test("the sheet's lines are read, checked and written back one way", () => {
  const series = parseNumbering("Facture : FA-{annee}-{numero:4}, à partir de 120\nbon de commande: BC/{numero}\nreçu : a partir de 10");
  assert.deepEqual(series.invoice, { format: "FA-{annee}-{numero:4}", first: 120 });
  assert.deepEqual(series.purchase_order, { format: "BC/{numero}", first: null });
  assert.deepEqual(series.payment_receipt, { format: "", first: 10 });
  assert.equal(writeNumbering(series), "bon de commande : BC/{numero}\nfacture : FA-{annee}-{numero:4}, à partir de 120\nreçu : à partir de 10");
  assert.equal(parseNumbering(""), null);
  assert.equal(firstNumber(series, "invoice"), 120);
  assert.equal(firstNumber(series, "quote"), null);

  for (const wrong of ["FA-{numero}", "ticket : T-{numero}", "facture : FA-{annee}", "facture : {numero}-{numero}", "facture : FA-{mois}-{numero}", "facture : FA<{numero}>", "facture : FA-{numero}\nfacture : F{numero}", "facture : à partir de 0", "facture :"]) {
    assert.throws(() => parseNumbering(wrong), NumberingError, wrong);
  }
});

test("a number is printed in the company's format, and bare without one", () => {
  const series = parseNumbering("facture : FA-{annee}-{numero:4}\ndevis : DEV {numero}");
  assert.equal(printedNumber(series, "invoice", "172", "10/12/2026"), "FA-2026-0172");
  assert.equal(printedNumber(series, "invoice", "12345", "10/12/2026"), "FA-2026-12345", "never cut");
  assert.equal(printedNumber(series, "invoice", "7", ""), "FA-0007", "no date, no year");
  assert.equal(printedNumber(series, "quote", "8", "10/12/2026"), "DEV 8");
  assert.equal(printedNumber(series, "credit_note", "3", "10/12/2026"), "3");
  assert.equal(printedNumber(null, "invoice", "3", "10/12/2026"), "3");
  assert.equal(printedNumber(series, "invoice", "", "10/12/2026"), "");
});

test("a company's series start where its sheet says, and its documents print its format", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "number-format-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  t.after(() => applyCompanySettings({ fields: {} }));
  const book = createCompanySettingsBook({ path: join(dir, "entreprise.json"), apply: applyCompanySettings });
  await assert.rejects(() => book.update({ numbering: "facture : FA-{annee}" }), CompanySettingsError);
  await book.update({ numbering: "devis : DEV-{annee}-{numero:4}, à partir de 500\nfacture : FA-{numero:5}, à partir de 120" });

  const outputDir = join(dir, "documents");
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const issue = async (input) => {
    const preview = await documents.preview(input);
    return documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  };
  // H-KIDS wrote quotes up to 163 by hand: the sheet's 500 is above them.
  assert.equal(await documents.nextDocumentNumber("quote"), "500");
  assert.equal(await documents.nextDocumentNumber("invoice"), "120");
  assert.equal(await documents.nextDocumentNumber("credit_note"), null, "a series the sheet says nothing of still asks");

  const quote = await issue({ ...QUOTE, documentNumber: "500" });
  assert.equal(quote.document.documentNumber, "500", "inside the cockpit the number stays the series'");
  assert.equal(printedDocumentNumber(quote.document), "DEV-2026-0500");
  assert.equal(await documents.nextDocumentNumber("quote"), "501");

  const invoice = await documents.fromQuote("500", "deposit_invoice", { date: "11/12/2026", percent: 50 });
  assert.equal(invoice.documentNumber, "120");
  await issue(invoice);
  const names = await readdir(outputDir);
  const word = (prefix) => readFile(join(outputDir, names.find((name) => name.startsWith(prefix) && name.endsWith(".docx")))).then(readWordText);
  assert.match(await word("facture_"), /FACTURE N° FA-00120/i);
  assert.match(await word("devis_"), /DEV-2026-0500/);
  // The files and the sale's chain still go by the plain number.
  assert.ok(names.some((name) => /^facture_.*_120_/.test(name)));
  assert.equal((await documents.dossier("quote", "500")).invoices[0].number, "120");
});
