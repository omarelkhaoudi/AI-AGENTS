import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// The test of the cahier des charges plateforme (section 13): a company set up
// on the platform, here the invented « Cabinet Atlas », sees nothing of H-KIDS.
// Its cockpit runs in a process of its own, as that company's instance: the
// pages it serves, the documents it issues (PDF and Word, their headers,
// footers and properties) and their file names are searched for the pilot.
// What the agents send to the model is searched in neutral-company.test.js.

const root = new URL("../", import.meta.url).href;
const TRACES = "h[\\s-]?kids|hiba|omar|marrakech|enfant|lit cabane|lit nuage|60/20/20|el khaoudi";

const ATLAS = {
  COMPANY_NAME: "Cabinet Atlas SARL",
  COMPANY_SHORT_NAME: "Atlas",
  COMPANY_CITY: "Fès",
  COMPANY_ADDRESS: "12 rue des Arts, Fès",
  COMPANY_EMAIL: "contact@atlas.example",
  COMPANY_PHONE: "0535000000",
  COMPANY_LEGAL: "ICE:001234567000089",
  COMPANY_ACTIVITY: "fabrication et pose de menuiserie aluminium",
  COMPANY_LEADERS: "Sara Benali",
  COMPANY_PAYMENT_PLANS: "50 % à la commande ; 50 % à la livraison",
  COMPANY_CURRENCY: "MAD",
  COMPANY_VAT_RATES: "20",
  COMPANY_SETTINGS_PATH: "C:/nonexistent/entreprise.json",
  PILOT_INSTANCE: ""
};

const SCRIPT = `
  const { mkdtemp, readdir, readFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = ${JSON.stringify(root)};
  const { HkidsDocumentService, InMemoryRepository } = await import(root + "src/index.js");
  const { brandPage } = await import(root + "src/company/company-profile.js");
  const { pdfText, docxText } = await import(root + "test-support/document-text.js");
  const traces = new RegExp(${JSON.stringify(TRACES)}, "gi");
  const found = [];
  const search = (where, text) => {
    for (const match of String(text).matchAll(traces)) found.push(where + " : …" + text.slice(Math.max(0, match.index - 40), match.index + 30).replace(/\\s+/g, " ") + "…");
  };

  // The pages the cockpit serves, as a person sees them: the comments of the
  // script and the names its code goes by (its functions, its stored session,
  // the settings of the installation) are no text of the page.
  // (Written without backslashes: this script is itself inside a template.)
  const technical = new RegExp("hkidsSession|HkidsDocument|HKIDS_[A-Z_]+|[/]opt[/]hkids", "g");
  const comment = new RegExp("^[ ]*[/][/].*$|[ ][/][/][ ].*$|<!--.*?-->", "g");
  const newline = String.fromCharCode(10);
  for (const file of ["index.html", "app.js"]) {
    const page = brandPage(await readFile(new URL("src/frontend/" + file, root), "utf8"))
      .split(newline).map((line) => line.replace(comment, "")).join(newline)
      .replace(technical, "");
    search("page " + file, page);
  }

  // The documents of a sale: quote, purchase order, invoice, delivery note.
  const outputDir = await mkdtemp(join(tmpdir(), "atlas-"));
  const service = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  const client = { name: "Client Exemple", address: "5 avenue Hassan II, Fès" };
  const items = [{ designation: "Fenêtre aluminium 120x100", unit: "U", quantity: 2, unitPriceHt: 2500, amountHt: 5000 }];
  const totals = { totalHt: 5000, tva: 1000, totalTtc: 6000 };
  const plan = "plan-1-50-50";
  const sale = [
    { documentType: "quote", documentNumber: "1", date: "02/12/2026", object: "Menuiseries aluminium", client, items, totals, payment: { method: "virement bancaire", termsRule: plan } },
    { documentType: "purchase_order", documentNumber: "1", date: "03/12/2026", object: "Menuiseries aluminium", client, items, totals, quoteReference: "1", payment: { termsRule: plan }, specifications: ["Aluminium anodisé"] },
    { documentType: "invoice", documentNumber: "1", date: "04/12/2026", object: "Acompte", client, quoteReference: "1", items: [{ designation: "Acompte de 50 % sur devis n° 1", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }], totals: { totalHt: 2500, tva: 500, totalTtc: 3000 }, payment: { method: "virement bancaire", termsRule: plan } },
    { documentType: "delivery_note", documentNumber: "1", date: "05/12/2026", object: "Menuiseries aluminium", reference: "Commande validée", client, quoteReference: "1", items, totals, payment: { method: "virement bancaire", termsRule: plan } }
  ];
  const issued = [];
  for (const input of sale) {
    try {
      const preview = await service.preview(input);
      await service.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
      issued.push(input.documentType);
    } catch (error) {
      found.push("émission " + input.documentType + " refusée : " + error.message + " " + JSON.stringify(error.details ?? error.errors ?? error.issues ?? ""));
    }
  }
  const files = await readdir(outputDir, { recursive: true });
  for (const file of files) {
    search("nom de fichier", file);
    if (file.endsWith(".pdf")) search("PDF " + file, await pdfText(await readFile(join(outputDir, file))));
    if (file.endsWith(".docx")) search("Word " + file, docxText(await readFile(join(outputDir, file))));
  }
  let atlas = 0;
  for (const file of files.filter((name) => name.endsWith(".pdf"))) {
    if ((await pdfText(await readFile(join(outputDir, file)))).includes("Atlas")) atlas += 1;
  }
  console.log(JSON.stringify({ issued, pdfs: files.filter((name) => name.endsWith(".pdf")).length, docx: files.filter((name) => name.endsWith(".docx")).length, atlas, found }));
`;

test("Cabinet Atlas, set up on the platform, sees nothing of H-KIDS in its pages and documents", () => {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", SCRIPT], { env: { ...process.env, ...ATLAS }, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const seen = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.deepEqual(seen.found, [], "no trace of the pilot");
  assert.deepEqual(seen.issued, ["quote", "purchase_order", "invoice", "delivery_note"], "the whole sale is issued");
  assert.ok(seen.pdfs >= 4 && seen.docx >= 4, "a PDF and a Word file for each document");
  assert.equal(seen.atlas, seen.pdfs, "every PDF names Atlas");
});
