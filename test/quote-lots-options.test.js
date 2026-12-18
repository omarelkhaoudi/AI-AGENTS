import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { calculateDocumentTotals, lotRuns } from "../src/documents/document-calculations.js";
import { DocumentValidationError, validateAndPrepareDocument } from "../src/documents/document-validation.js";
import { createQuotePresentation } from "../src/documents/quote-presentation.js";
import { orderFromQuote } from "../src/documents/sale-documents.js";
import { renderHkidsPdf } from "../src/documents/pdf-renderer.js";
import { renderHkidsDocx } from "../src/documents/docx-renderer.js";

// A quote by lots (« LOT 1 – TRAVAUX… »), each line with its unit (m², ml,
// forfait), and a lot offered as an option: printed, not in the total, the
// quote giving its price without and with it. Hiba's 70 m² office quote asked
// for all three.

const LOT1 = "LOT 1 – TRAVAUX ET INSTALLATIONS";
const LOT2 = "LOT 2 – MOBILIER PROFESSIONNEL";
const LOT4 = "LOT 4 – OPTION SÉCURITÉ ÉLECTRONIQUE";

const lines = [
  { designation: "Ragréage et mise à niveau du sol", unit: "m²", quantity: 70, unitPriceHt: 50, lot: LOT1 },
  { designation: "Plinthes", unit: "ml", quantity: 40, unitPriceHt: 50, lot: LOT1 },
  { designation: "Bureau de direction 160 × 80 cm", unit: "U", quantity: 2, unitPriceHt: 3500, lot: LOT2 },
  { designation: "Contrôle d'accès, alarme et caméras", unit: "forfait", quantity: 1, unitPriceHt: 3500, lot: LOT4, option: true }
];

function quoteInput(items = lines, discount = null) {
  const calculated = calculateDocumentTotals(items, 0.2, discount ? { discount } : {});
  return {
    documentType: "quote",
    documentNumber: "170",
    date: "18/12/2026",
    object: "Aménagement d'un bureau de 70 m²",
    client: { name: "Cliente Exemple", address: "Casablanca" },
    items: calculated.items.map(({ designation, unit, quantity, unitPriceHt, amountHt, lot, option }) => ({ designation, unit, quantity, unitPriceHt, amountHt, ...(lot ? { lot } : {}), ...(option ? { option } : {}) })),
    totals: { totalHt: calculated.totals.totalHt, tva: calculated.totals.tva, totalTtc: calculated.totals.totalTtc },
    tvaRate: 0.2,
    ...(discount ? { discount } : {}),
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
  };
}

test("an option is priced and kept out of the total; the quote gives its price without and with it", () => {
  const { items, totals } = calculateDocumentTotals(lines, 0.2);

  assert.equal(items[3].amountHt, 3500, "the option's line is priced as any other");
  assert.equal(totals.totalHt, 12500, "3 500 + 2 000 + 7 000, without the option");
  assert.equal(totals.tva, 2500);
  assert.equal(totals.totalTtc, 15000);
  assert.equal(totals.optionsHt, 3500);
  assert.equal(totals.optionsTtc, 4200);
  assert.equal(totals.totalTtcWithOptions, 19200);

  const without = calculateDocumentTotals(lines.slice(0, 3), 0.2).totals;
  assert.deepEqual(Object.keys(without), ["totalBrutHt", "totalDiscount", "totalNetHt", "totalHt", "tva", "totalTtc", "tvaRate"], "a document without options keeps its totals as they were");

  assert.deepEqual(lotRuns(items).map(({ lot, ht, optionsHt, allOptions }) => ({ lot, ht, optionsHt, allOptions })), [
    { lot: LOT1, ht: 5500, optionsHt: 0, allOptions: false },
    { lot: LOT2, ht: 7000, optionsHt: 0, allOptions: false },
    { lot: LOT4, ht: 0, optionsHt: 3500, allOptions: true }
  ]);
});

test("a quote keeps its lots, units and options; only a quote offers an option, and not only options", () => {
  const quote = validateAndPrepareDocument(quoteInput());
  assert.equal(quote.items[0].lot, LOT1);
  assert.equal(quote.items[1].unit, "ml");
  assert.equal(quote.items[3].option, true);
  assert.equal(quote.totals.totalTtc, 15000);
  assert.equal(quote.totals.totalTtcWithOptions, 19200);

  const order = { ...quoteInput(), documentType: "purchase_order", payment: { termsRule: "hkids-60-20-20-2026" } };
  assert.throws(() => validateAndPrepareDocument(order), (error) => error instanceof DocumentValidationError
    && error.errors.some((entry) => entry.code === "OPTION_NOT_ALLOWED"));

  const onlyOptions = quoteInput(lines.map((line) => ({ ...line, option: true })));
  assert.throws(() => validateAndPrepareDocument(onlyOptions), (error) => error.errors.some((entry) => entry.code === "QUOTE_ONLY_OPTIONS"));
});

test("the order of an accepted quote takes its lines and lots, not its options", () => {
  // As kept at its issue: the input, the rebate stated once.
  const kept = quoteInput(lines, { percent: 10, appliesToIndexes: [2, 3] });
  const quote = validateAndPrepareDocument(kept);
  const order = orderFromQuote(kept, { documentNumber: "BC-1", date: "19/12/2026", termsRule: "hkids-60-20-20-2026", defaultRate: 0.2 });

  assert.deepEqual(order.items.map((item) => item.designation), ["Ragréage et mise à niveau du sol", "Plinthes", "Bureau de direction 160 × 80 cm"]);
  assert.equal(order.items[0].lot, LOT1);
  assert.equal(order.items[1].unit, "ml");
  assert.ok(order.items.every((item) => item.option === undefined));
  assert.deepEqual(order.discount.appliesToIndexes, [2], "the rebate stays on the desk, now third of the order's lines");
  assert.equal(order.totals.totalHt, quote.totals.totalHt, "the order comes to what the quote does without its option");
});

test("the PDF and the Word copy print the lots, their sub-totals, the units and the option", async () => {
  const quote = validateAndPrepareDocument(quoteInput());
  const view = createQuotePresentation({ ...quote, payment: { method: "virement bancaire", terms: "60/20/20" } });

  assert.deepEqual(view.rows.map((row) => row.kind), ["lot", "line", "line", "subtotal", "lot", "line", "subtotal", "lot", "line", "subtotal"]);
  assert.equal(view.rows[3].cells[0], `Sous-total ${LOT1}`);
  assert.match(view.rows[3].cells.at(-1), /^5\s500,00/);
  assert.equal(view.rows[9].cells[0], `Sous-total ${LOT4} (en option, hors total)`);
  assert.match(view.rows[8].cells[0], /^Option : Contrôle d'accès/);
  assert.equal(view.rows[1].cells[2], "m²");
  assert.deepEqual(view.totalRows.map((row) => row[0]), ["TOTAL HT", "TVA 20 %", "TOTAL TTC SANS OPTION", "OPTIONS HT", "TOTAL TTC AVEC OPTION"]);

  const pdf = await renderHkidsPdf(quote);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const docx = await renderHkidsDocx({ ...quote, payment: { method: "virement bancaire", terms: "60/20/20" } });
  assert.ok(docx.length > 0);
});

test("the Commercial agent prepares a quote by lots with an option, and is told its sub-totals and both prices", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-lots-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const call = (name, args, id) => ({ output: [{ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) }] });
  const say = (text) => ({ output_text: text, output: [] });
  const line = (designation, quantite, unite, prix, lot, option = false) => ({ designation, quantite, unite, lot, option, prix_unitaire: prix, prix_ttc: false });
  const director = [call("deleguer_a_un_agent", { agent: "commercial", mission: "Devis bureau 70 m² par lots, lot 4 en option, prix HT." }, "d1"), say("Devis prêt.")];
  const commercial = [call("preparer_document", {
    type: "devis", client_nom: "Cliente Exemple", client_adresse: "Casablanca", objet: "Aménagement d'un bureau de 70 m²",
    lignes: [
      line("Ragréage et mise à niveau du sol", 70, "m²", 50, LOT1),
      line("Plinthes", 40, "ml", 50, LOT1),
      line("Bureau de direction 160 × 80 cm", 2, "", 3500, LOT2),
      line("Contrôle d'accès, alarme et caméras", 1, "forfait", 3500, LOT4, true)
    ],
    caracteristiques: [], conditions_paiement: "60/20/20", reference_devis: "", reference_bl: "", reference_facture: "", facture_nature: "",
    acompte_pourcentage: 0, acompte_montant: 0, mode_paiement: "", numero: "", photo: 0, date: "", taux_tva: "", remplace: false
  }, "c1"), say("Devis préparé.")];
  const told = [];
  const calls = [];
  const agent = createDirectorAgent({
    client: { responses: { create: async (payload) => {
      calls.push(payload);
      const last = payload.input?.at?.(-1);
      if (last?.type === "function_call_output") told.push(JSON.parse(last.output));
      return payload.instructions.startsWith("Tu es Le Gérant") ? director.shift() : commercial.shift();
    } } },
    documentService: new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir }),
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null }),
    clock: () => new Date("2026-12-18T10:00:00Z")
  });

  const result = await agent.chat({ message: "Devis du bureau de 70 m²" });
  const document = result.documents[0].preview.document;

  assert.deepEqual(document.items.map((item) => item.unit), ["m²", "ml", "U", "forfait"], "an empty unit is U");
  assert.equal(document.items[3].option, true);
  assert.equal(document.totals.totalTtc, 15000);
  assert.equal(told[0].total_ttc_sans_options, 15000);
  assert.equal(told[0].total_ttc_avec_options, 19200);
  assert.deepEqual(told[0].lots, [`${LOT1} : 5500 DH HT`, `${LOT2} : 7000 DH HT`, `${LOT4} : 3500 DH HT en option`]);
  const commercialCall = calls.find((payload) => payload.instructions.includes("Tu es l'agent Commercial"));
  assert.match(commercialCall.instructions, /option = true/);
  const tool = commercialCall.tools.find((entry) => entry.name === "preparer_document");
  assert.deepEqual(tool.parameters.properties.lignes.items.required, ["designation", "quantite", "unite", "lot", "option", "prix_unitaire", "prix_ttc"]);
});
