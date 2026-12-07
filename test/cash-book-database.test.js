import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { CASH_BOOK_NAME, createDatabaseCashBook, createFileCashBook } from "../src/agent/cash-book.js";

// The cash book kept in the database (cockpit_books, « caisse ») instead of
// data/caisse.json: the movements already written are copied in once, the
// balances read the same as before, the file is left as it was, and the
// receipts stay files beside it. Invented movements only.

const clock = () => new Date("2026-12-07T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "caisse-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("the movements of data/caisse.json come into the database once; the balances and the receipts are the same", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "caisse.json");
  const receiptsDir = join(dir, "caisse-justificatifs");
  const legacy = createFileCashBook({ path, receiptsDir, clock });
  await legacy.record({ kind: "entree", amount: 5000, category: "solde_depart", label: "Solde de départ", day: "01/12/2026" });
  await legacy.record({ kind: "entree", amount: 3000, category: "acompte", label: "Acompte devis 1", method: "especes", quoteNumber: "1", day: "02/12/2026" });
  const expense = await legacy.record({ kind: "sortie", amount: 1200, category: "fournitures", label: "Fournitures atelier", method: "cheque", day: "03/12/2026" });
  await legacy.attachReceipt(expense.entry?.number ?? expense.number, { bytes: Buffer.from("%PDF-1.4 reçu"), mimeType: "application/pdf", name: "recu.pdf" });
  const beforeFile = await readFile(path, "utf8");
  const beforeMonth = await legacy.month("2026-12");
  const beforeEntries = await legacy.entries();

  const repository = new InMemoryRepository();
  const told = [];
  const cash = createDatabaseCashBook({ repository, importFrom: path, receiptsDir, clock, onImport: (state) => told.push(state.entries.length) });
  assert.deepEqual(await cash.entries(), beforeEntries, "every movement, as it was");
  assert.deepEqual(await cash.month("2026-12"), beforeMonth, "the month reads the same");
  assert.deepEqual(told, [3]);
  assert.equal((await repository.readBook(CASH_BOOK_NAME)).importedFrom, path);

  const withReceipt = (await cash.entries()).find((entry) => entry.receipts?.length);
  const receipt = await cash.receipt(withReceipt.number, withReceipt.receipts[0].id);
  assert.equal(Buffer.from(receipt.bytes ?? receipt).toString().includes("reçu"), true, "the receipt is still read from its file");

  const next = await cash.record({ kind: "sortie", amount: 300, category: "transport", label: "Livraison", method: "especes", day: "04/12/2026" });
  assert.equal(next.entry?.number ?? next.number, 4, "the numbers go on");
  assert.equal(await readFile(path, "utf8"), beforeFile, "the file is left as it was");
  assert.equal((await legacy.entries()).length, 3, "the new movement is in the database only");
});
