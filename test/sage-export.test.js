import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { DEFAULT_ACCOUNTS, buildJournal } from "../src/agent/accounting-export.js";
import { createMemoryCashBook } from "../src/agent/cash-book.js";
import { SAGE_FIELDS, sageExport, sageFormatNote, tiersCode, windows1252 } from "../src/agent/sage-export.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The accounting connector for Sage 100 (Lot 2): the cockpit's entries in the
// « format paramétrable » Sage imports. Invented client and figures.

const clock = () => new Date("2026-12-02T10:00:00Z");
const client = { name: "Société Éléphant SARL", address: "Fès" };
const quote = {
  documentType: "quote", documentNumber: "170", date: "02/11/2026", object: "Bureau en chêne", client,
  items: [{ designation: "Bureau en chêne", unit: "U", quantity: 1, unitPriceHt: 2250, amountHt: 2250 }],
  totals: { totalHt: 2250, tva: 450, totalTtc: 2700 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
};
const invoice = { ...quote, documentType: "invoice", documentNumber: "80", date: "10/11/2026", object: "Vente de mobilier", quoteReference: "170" };

async function books(t) {
  const outputDir = await mkdtemp(join(tmpdir(), "hkids-sage-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir });
  for (const input of [quote, invoice]) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  const cash = createMemoryCashBook({ clock });
  await cash.record({ kind: "entree", amount: 2700, category: "solde_client", method: "virement", party: "Société Éléphant SARL", day: "12/11/2026" });
  await cash.record({ kind: "sortie", amount: 150, category: "transport", method: "especes", label: "Livraison", day: "20/11/2026" });
  return { documents, cash };
}

test("the entries become Sage's lines: journal, JJMMAA, piece, account, client's third party, label, debit, credit", async (t) => {
  const { documents, cash } = await books(t);
  const journal = await buildJournal({ issued: await documents.listIssued(), readIssued: (type, number) => documents.readIssued(type, number), cashEntries: await cash.entries(), from: "2026-11-01", to: "2026-11-30" });
  const sage = sageExport(journal, { accounts: DEFAULT_ACCOUNTS });
  const lines = sage.bytes.toString("latin1").split("\r\n").filter(Boolean);
  assert.equal(sage.lines, 7);
  assert.equal(lines.length, 7);
  assert.equal(lines.every((line) => line.split(";").length === SAGE_FIELDS.length), true);

  const sales = lines.filter((line) => line.startsWith("VT;"));
  assert.deepEqual(sales.map((line) => line.split(";").filter((_, index) => [0, 1, 2, 3, 4, 6, 7].includes(index))), [
    ["VT", "101126", "FA 80", "3421", "CSOCIETEELEPHANTS", "2700,00", ""],
    ["VT", "101126", "FA 80", "7121", "", "", "2250,00"],
    ["VT", "101126", "FA 80", "4455", "", "", "450,00"]
  ]);
  const received = lines.filter((line) => line.startsWith("BQ;"));
  assert.deepEqual(received.map((line) => line.split(";")[4]), ["", "CSOCIETEELEPHANTS"], "the client's payment is on its third-party account");
  assert.ok(lines.some((line) => line.startsWith("CA;201126;") && line.endsWith(";150,00;")), "an expense paid in cash");
  assert.equal(lines.every((line) => line.split(";")[5].length <= 35), true, "Sage's label is 35 characters at most");
  assert.ok(sage.bytes.includes(0xe9), "« é » written in Windows-1252, as Sage reads it");
  assert.deepEqual(sage.tiers, [{ code: "CSOCIETEELEPHANTS", name: "Société Éléphant SARL" }]);
  assert.deepEqual(sage.skipped, []);
});

test("a piece Sage would refuse is left out and named; the code page and the third-party codes", () => {
  const line = (piece, account, debit, credit, party = "") => ({ day: "2026-11-14", journal: "VT", piece, account, label: `Facture ${piece}`, debit, credit, party });
  const sage = sageExport({ lines: [line("FA 1", "3421", 120, 0, "Client A"), line("FA 1", "7121", 0, 100), line("FA 1", "4455", 0, 20), line("FA 2", "3421", 500, 0, "Client B")] }, { accounts: DEFAULT_ACCOUNTS });
  assert.equal(sage.lines, 3);
  assert.deepEqual(sage.skipped, ["FA 2"], "debit and credit differ: to enter by hand");
  assert.equal(tiersCode("L'Atelier d'Ébène & Fils — Casablanca"), "CLATELIERDEBENEFI");
  assert.equal(tiersCode("   "), "");
  assert.deepEqual([...windows1252("é€—;Ω")], [0xe9, 0x80, 0x97, 0x3b, 0x3f]);
  assert.match(sageFormatNote(), /Import paramétrable/);
});

test("the direction downloads the Sage file of a month, and finds it in the accountant's pack; nobody else can", async (t) => {
  const { documents, cash } = await books(t);
  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents, cashBook: cash, clock });
  t.after(() => app.close());

  const response = await inject({ method: "GET", url: "/api/accounting/sage.txt?month=2026-11" });
  assert.equal(response.statusCode, 200, response.body);
  assert.match(response.headers["content-type"], /windows-1252/);
  assert.match(response.headers["content-disposition"], /ecritures-sage-2026-11\.txt/);
  assert.equal(response.headers["x-sage-lines"], "7");
  assert.equal(response.headers["x-sage-skipped"], "0");
  assert.match(response.rawPayload.toString("latin1"), /^VT;101126;FA 80;3421;CSOCIETEELEPHANTS;/);

  const empty = await inject({ method: "GET", url: "/api/accounting/sage.txt?month=2026-12" });
  assert.equal(empty.headers["x-sage-lines"], "0");

  const pack = await inject({ method: "GET", url: "/api/accounting/pack?month=2026-11" });
  for (const name of ["ecritures-sage.txt", "IMPORT-SAGE.txt"]) {
    assert.ok(pack.rawPayload.includes(Buffer.from(name)), `${name} is in the pack`);
  }

  const operator = await buildAuthenticatedApi({ repository: new InMemoryRepository(), documentService: documents, cashBook: cash, clock, role: "operator" });
  t.after(() => operator.app.close());
  const refused = await operator.inject({ method: "GET", url: "/api/accounting/sage.txt?month=2026-11" });
  assert.equal(refused.statusCode, 403);
});
