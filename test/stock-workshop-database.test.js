import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { STOCK_BOOK_NAME, createDatabaseStockBook, createFileStockBook } from "../src/agent/stock-book.js";
import { WORKSHOP_BOOK_NAME, createDatabaseWorkshopStore, createFileWorkshopStore } from "../src/agent/workshop-book.js";

// The stock and the workshop book kept in the database (cockpit_books,
// « stock » and « atelier ») instead of data/stock.json and data/atelier.json:
// what is written comes in once, reads the same, the files are left as they
// were, and the workshop's photos and machine files stay files. Invented data.

const clock = () => new Date("2026-12-07T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "stock-atelier-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("the stock of data/stock.json comes into the database once and reads the same", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "stock.json");
  const legacy = createFileStockBook({ path, clock });
  await legacy.addItem({ name: "Panneau essai 18 mm", unit: "panneau", minimum: 5 });
  await legacy.record({ item: "Panneau essai 18 mm", kind: "entree", quantity: 12, date: "01/12/2026" });
  const before = await legacy.state();
  const file = await readFile(path, "utf8");

  const repository = new InMemoryRepository();
  const stock = createDatabaseStockBook({ repository, importFrom: path, clock });
  assert.deepEqual(await stock.state(), before);
  assert.equal((await repository.readBook(STOCK_BOOK_NAME)).importedFrom, path);
  await stock.record({ item: "Panneau essai 18 mm", kind: "sortie", quantity: 2, date: "02/12/2026" });
  assert.equal((await stock.state()).movements.length, 2);
  assert.equal(await readFile(path, "utf8"), file, "the file is left as it was");
});

test("the workshop book of data/atelier.json comes into the database once; its files stay files", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "atelier.json");
  const legacy = createFileWorkshopStore({ path, clock });
  await legacy.updateStep("12", "etude_technique", { status: "terminee", by: "Sara" });
  await legacy.updateStep("12", "approvisionnement", { status: "en_cours", by: "Sara" });
  const before = await legacy.all();
  const file = await readFile(path, "utf8");

  const repository = new InMemoryRepository();
  const told = [];
  const workshop = createDatabaseWorkshopStore({ repository, path, clock, onImport: (orders) => told.push(Object.keys(orders).length) });
  assert.deepEqual(await workshop.all(), before, "every order, as it was");
  assert.deepEqual(told, [1]);
  assert.equal((await repository.readBook(WORKSHOP_BOOK_NAME)).importedFrom, path);

  await workshop.updateStep("12", "approvisionnement", { status: "terminee", by: "Sara" });
  await workshop.updateStep("14", "etude_technique", { status: "en_cours", by: "Sara" });
  const after = await workshop.all();
  assert.deepEqual(Object.keys(after).sort(), ["12", "14"], "the changes go to the database");
  assert.equal(await readFile(path, "utf8"), file, "and not to the file");
});
