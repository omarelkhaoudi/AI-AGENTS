import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository, PrismaRepository, createPrismaClient } from "../src/index.js";
import { CLIENT_BOOK_NAME, createDatabaseClientBook } from "../src/agent/client-book.js";
import { buildDataExport } from "../src/company/data-export.js";
import { hasValidDatabaseUrl } from "../src/persistence/repository-factory.js";

// The clients' sheets kept in the database (cockpit_books) instead of
// data/clients.json: the file is copied in once, at the first start, and left
// where it was; from then on every change goes to the database, and the export
// takes the clients from there, never from the old file. Invented clients only.

const clock = () => new Date("2026-12-07T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "clients-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const LEGACY = {
  clients: [
    { number: 1, name: "Mme Exemple", phone: "0661000000", email: "exemple@exemple.ma", address: "", city: "Fès", ice: "", source: "instagram", seller: "", status: "client", note: "", prospect: "", history: [{ at: "2026-11-01T09:00:00.000Z", by: "direction", text: "Fiche ouverte." }], createdAt: "2026-11-01T09:00:00.000Z" },
    { number: 2, name: "Société Atlas Exemple", phone: "0522000000", email: "", address: "", city: "Casablanca", ice: "", source: "", seller: "", status: "prospect", note: "", prospect: "", history: [], createdAt: "2026-11-02T09:00:00.000Z" }
  ]
};

test("at its first start the database takes the clients of the JSON file, once, and leaves the file as it was", async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, "clients.json");
  await writeFile(file, JSON.stringify(LEGACY, null, 2));
  const before = await readFile(file, "utf8");
  const repository = new InMemoryRepository();
  const imported = [];
  const book = createDatabaseClientBook({ repository, importFrom: file, clock, onImport: (state) => imported.push(state.clients.length) });

  assert.deepEqual((await book.list()).map((client) => client.name), ["Mme Exemple", "Société Atlas Exemple"]);
  assert.deepEqual(imported, [2], "told how many sheets came in");
  assert.equal((await repository.readBook(CLIENT_BOOK_NAME)).importedFrom, file);
  assert.equal(await readFile(file, "utf8"), before, "the file is left as it was: a way back");

  // From now on the database holds every change, and the file does not.
  const added = await book.add({ name: "M. Nouveau", phone: "0670000000", by: "direction" });
  assert.equal(added.number, 3, "the numbers go on from the file's");
  assert.equal(await readFile(file, "utf8"), before);

  // A restart reads the database; a changed file is not taken again.
  await writeFile(file, JSON.stringify({ clients: [] }));
  const again = createDatabaseClientBook({ repository, importFrom: file, clock, onImport: (state) => imported.push(state.clients.length) });
  assert.equal((await again.list()).length, 3);
  assert.deepEqual(imported, [2], "imported once only");
});

test("without a JSON file the database starts empty, and changes made together are all kept", async (t) => {
  const dir = await tempDir(t);
  const repository = new InMemoryRepository();
  const book = createDatabaseClientBook({ repository, importFrom: join(dir, "absent.json"), clock });
  assert.deepEqual(await book.list(), []);
  assert.equal((await repository.readBook(CLIENT_BOOK_NAME)).importedFrom, null);
  await Promise.all(["Un", "Deux", "Trois"].map((name, index) => book.add({ name: `Client ${name}`, phone: `066100000${index}`, by: "direction" })));
  assert.deepEqual((await book.list()).map((client) => client.number).sort(), [1, 2, 3], "none overwrites another");
});

test("the export takes the clients from the database, never the old file left in data/", async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, "clients.json"), JSON.stringify(LEGACY));
  await writeFile(join(dir, "caisse.json"), "{}");
  const { files, stream } = await buildDataExport({
    roots: [{ dir, as: "donnees", skip: ["clients.json"] }],
    extras: [{ name: "donnees/clients.json", content: JSON.stringify({ clients: [] }) }]
  });
  stream.resume();
  assert.deepEqual(files.sort(), ["donnees/caisse.json", "donnees/clients.json"], "one clients.json, the database's");
});

const postgresEnabled = process.env.RUN_POSTGRES_INTEGRATION === "true" && hasValidDatabaseUrl(process.env.DATABASE_URL);

test("PostgreSQL keeps a book whole in cockpit_books", { skip: postgresEnabled ? false : "Set RUN_POSTGRES_INTEGRATION=true and DATABASE_URL to run the PostgreSQL book test." }, async () => {
  const prisma = await createPrismaClient();
  const repository = new PrismaRepository({ prisma });
  const name = `test-${Date.now()}`;
  try {
    assert.equal(await repository.readBook(name), null);
    await repository.writeBook(name, { clients: [{ number: 1, name: "Essai é" }] }, { importedFrom: "/app/data/clients.json" });
    await repository.writeBook(name, { clients: [{ number: 1, name: "Essai é" }, { number: 2, name: "Deux" }] });
    const row = await repository.readBook(name);
    assert.equal(row.state.clients.length, 2);
    assert.equal(row.state.clients[0].name, "Essai é");
    assert.equal(row.importedFrom, "/app/data/clients.json", "kept from the first write");
  } finally {
    await prisma.$executeRaw`DELETE FROM "cockpit_books" WHERE "name" = ${name}`;
    await repository.disconnect();
  }
});
