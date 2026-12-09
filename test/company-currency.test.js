import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { PILOT_COMPANY, applyCompanySettings, defaultVatRate, documentCurrency, loadCompanyProfile, missingForIssue, profileWithSettings } from "../src/company/company-profile.js";
import { readSettings } from "../src/company/company-settings.js";
import { readVatRates } from "../src/company/currency.js";
import { amountInWords, dirhamsInWords } from "../src/documents/amount-in-words.js";
import { formatMoney, renderHkidsPdf } from "../src/documents/pdf-renderer.js";
import { pdfText } from "../test-support/document-text.js";

// The currency and the VAT rates of a company's documents (cahier des charges
// plateforme, Lot 1): set in its sheet or its instance's settings, required
// before a document is issued; H-KIDS keeps the dirham and 20 %. Invented
// companies only.

const quote = {
  documentType: "quote",
  documentNumber: "180",
  date: "09/12/2026",
  object: "Aménagement",
  client: { name: "Client Exemple", address: "Fès" },
  items: [{ designation: "Meuble sur mesure", unit: "U", quantity: 1, unitPriceHt: 1000, amountHt: 1000 }],
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};

const at = (rate) => ({ ...quote, totals: { totalHt: 1000, tva: Math.round(1000 * rate * 100) / 100, totalTtc: Math.round(1000 * (1 + rate) * 100) / 100 } });

async function service(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-currency-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
}

test("the rates are percents of 0 to 100, each once, the first the default", () => {
  assert.deepEqual(readVatRates("20, 14 ; 10|7 0 20"), [20, 14, 10, 7, 0]);
  assert.deepEqual(readVatRates(["5,5", "20%"]), [5.5, 20]);
  assert.deepEqual(readVatRates(""), []);
  assert.throws(() => readVatRates("vingt"), /illisible/);
  assert.throws(() => readVatRates("120"), /illisible/);
  assert.throws(() => readVatRates("1 2 3 4 5 6 7"), /6 taux/);
  assert.deepEqual(readSettings({ currency: "eur", vatRates: "20, 5.5" }), { currency: "EUR", vatRates: [20, 5.5] });
  assert.throws(() => readSettings({ currency: "XYZ" }), (error) => error.code === "CURRENCY_INVALID");
  assert.throws(() => readSettings({ vatRates: "beaucoup" }), (error) => error.code === "VAT_RATES_INVALID" && error.field === "vatRates");
});

test("H-KIDS keeps the dirham and 20 %; another company issues nothing before saying its own", () => {
  assert.equal(PILOT_COMPANY.currency, "MAD");
  assert.deepEqual(PILOT_COMPANY.vatRates, [20]);
  assert.deepEqual(missingForIssue(PILOT_COMPANY), []);

  const env = { COMPANY_NAME: "Atelier Élan", COMPANY_ADDRESS: "12 rue des Arts", COMPANY_LEGAL: "ICE:001234567000089", COMPANY_PHONE: "0535000000", COMPANY_PAYMENT_PLANS: "100 % à la commande" };
  const bare = profileWithSettings(loadCompanyProfile(env), {});
  assert.deepEqual(missingForIssue(bare), ["devise", "taux de TVA"]);
  const fromSettings = profileWithSettings(loadCompanyProfile({ ...env, COMPANY_CURRENCY: "eur", COMPANY_VAT_RATES: "20|10" }), {});
  assert.equal(fromSettings.currency, "EUR");
  assert.deepEqual(fromSettings.vatRates, [20, 10]);
  assert.deepEqual(missingForIssue(fromSettings), []);
  const fromSheet = profileWithSettings(loadCompanyProfile(env), { fields: { currency: "USD", vatRates: [7] } });
  assert.deepEqual(missingForIssue(fromSheet), []);
  assert.equal(fromSheet.customized, false, "a currency is not a word of the agents' texts");
  assert.equal(defaultVatRate(fromSheet), 0.07);
  assert.equal(documentCurrency(fromSheet).symbol, "$");
});

test("an amount is written out in the company's currency", () => {
  assert.equal(dirhamsInWords(12500), "douze mille cinq cents dirhams");
  assert.equal(dirhamsInWords(2_000_000), "deux millions de dirhams");
  const euro = { one: "euro", many: "euros", cent: "centime", cents: "centimes" };
  assert.equal(amountInWords(1_000_000, euro), "un million d'euros");
  assert.equal(amountInWords(1.01, euro), "un euro et un centime");
  assert.equal(amountInWords(1250.5, { one: "dollar", many: "dollars", cent: "cent", cents: "cents" }), "mille deux cent cinquante dollars et cinquante cents");
});

test("a document takes the company's default rate, refuses one it does not accept, and prints its currency", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const documents = await service(t);

  // H-KIDS as it always was.
  assert.equal(formatMoney(1200), "1 200,00 DH");
  const pilot = await documents.preview(at(0.2));
  assert.equal(pilot.document.totals.tva, 200);

  applyCompanySettings({ fields: { currency: "EUR", vatRates: [10, 20] } });
  assert.equal(formatMoney(1200), "1 200,00 €");
  const preview = await documents.preview(at(0.1));
  assert.equal(preview.document.tvaRate, 0.1, "the first rate of the sheet");
  assert.equal(preview.document.totals.totalTtc, 1100);
  assert.equal((await documents.preview({ ...at(0.2), tvaRate: 0.2 })).document.totals.tva, 200, "another rate of the sheet");
  await assert.rejects(documents.preview(at(0.2)), (error) => JSON.stringify(error.errors ?? error).includes("TOTAL_MISMATCH"), "without a rate, the default one (10 %) is applied");
  await assert.rejects(documents.preview({ ...at(0.14), tvaRate: 0.14 }), (error) => JSON.stringify(error.errors ?? []).includes("TVA_RATE_NOT_ALLOWED"));

  const text = await pdfText(await renderHkidsPdf({ ...preview.document, documentTitle: "Devis" }));
  assert.match(text, /1 100,00 €/);
  assert.doesNotMatch(text, / DH\b/);
});

test("a company in euros reads euros everywhere: its agents, its pages, its exports and its feed", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const { brandPayload, currencyText } = await import("../src/company/company-profile.js");
  const { parseFigure, renderXlsx } = await import("../src/documents/xlsx-writer.js");
  const { createMemoryTeamBook } = await import("../src/agent/team-book.js");
  const { SPECIALIST_IDS } = await import("../src/agent/agent-team.js");
  const { buildAuthenticatedApi } = await import("../test-support/api-auth.js");

  const payload = {
    instructions: "Une dépense de plus de 5 000 DH attend la direction.",
    input: [{ type: "function_call_output", call_id: "1", output: "{\"total\":\"1 200,00 DH\"}" }, { role: "user", content: "100 000 DH ce mois" }]
  };
  assert.deepEqual(brandPayload(payload), payload, "H-KIDS: as written");
  assert.equal(currencyText("1 200 DH, 12 dirhams"), "1 200 DH, 12 dirhams");

  applyCompanySettings({ fields: { currency: "EUR", vatRates: [20] } });
  const told = brandPayload(payload);
  assert.equal(told.instructions, "Une dépense de plus de 5 000 € attend la direction.");
  assert.equal(told.input[0].output, "{\"total\":\"1 200,00 €\"}");
  assert.equal(told.input[1].content, "100 000 DH ce mois", "what the person wrote stays theirs");
  assert.equal(currencyText("DHL livre 3 dirhams"), "DHL livre 3 euros", "a word holding DH is not touched");

  // The spreadsheets read an amount in euros as a figure.
  assert.equal(parseFigure("1 200,00 €").value, 1200);
  assert.ok(Buffer.isBuffer(await renderXlsx({ columns: ["Montant"], rows: [["1 200,00 €"]] })));

  // The pages and the API.
  const team = createMemoryTeamBook({ agents: SPECIALIST_IDS });
  await team.log({ agent: "finance", kind: "caisse", text: "Dépense de 1 200 DH enregistrée.", by: "finance" });
  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, teamBook: team });
  t.after(() => app.close());
  const script = (await inject({ method: "GET", url: "/app/app.js" })).body;
  assert.doesNotMatch(script, /\d DH`/, "no amount formatted in dirhams");
  assert.match(script, /€/);
  const feed = JSON.parse((await inject({ method: "GET", url: "/api/team" })).body);
  assert.ok(feed.agents.find((agent) => agent.id === "finance").activity.some((entry) => entry.text === "Dépense de 1 200 € enregistrée."));
});
