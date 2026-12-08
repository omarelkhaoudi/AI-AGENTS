import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { bookNameOf, DATA_DIR, storeBooksInDatabase } from "../src/agent/json-book.js";
import { createFileTeamBook } from "../src/agent/team-book.js";
import { PLANS_BOOK_NAME, createDatabasePlanStore, createFilePlanStore } from "../src/agent/plan-store.js";
import { createDatabaseConversationStore } from "../src/agent/conversation-store.js";

// Every book of data/ kept in the database once the server process has a
// database (storeBooksInDatabase): the file is copied in at the first
// reading and left where it was; the plans (a list) and the conversations
// (one file each) the same way. Invented data only.

const clock = () => new Date("2026-12-08T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "books-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("a book is named after its file in data/", () => {
  assert.equal(bookNameOf(join(DATA_DIR, "equipe.json")), "equipe");
  assert.equal(bookNameOf(join(DATA_DIR, "dossier", "notes.json")), "dossier/notes");
  assert.equal(bookNameOf(join(tmpdir(), "ailleurs.json")), "ailleurs");
});

test("with a database, a book of data/ is copied in once and its file left as it was", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "equipe.json");
  const legacy = createFileTeamBook({ path, clock, agents: ["commercial"] });
  await legacy.log({ agent: "commercial", kind: "mission", text: "Relance du devis 1." });
  const file = await readFile(path, "utf8");

  const repository = new InMemoryRepository();
  storeBooksInDatabase(repository);
  t.after(() => storeBooksInDatabase(null));
  const team = createFileTeamBook({ path, clock, agents: ["commercial"] });
  assert.match(JSON.stringify(await team.activity({})), /Relance du devis 1/, "what the file held");
  await team.log({ agent: "commercial", kind: "mission", text: "Devis 2 envoyé." });
  assert.equal((await team.activity({})).length, 2);
  assert.equal(await readFile(path, "utf8"), file, "the file is left as it was");
  assert.equal((await repository.readBook("equipe")).importedFrom, path);
  assert.deepEqual((await repository.listBooks()).map((row) => row.name), ["equipe"], "the export finds it");

  storeBooksInDatabase(null);
  assert.equal((await createFileTeamBook({ path, clock, agents: ["commercial"] }).activity({})).length, 1, "without a database, the file as before");
});

test("the plans, a list, come into the database once", async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, "plans-director.json");
  const legacy = createFilePlanStore({ path, clock });
  const created = await legacy.create({ objective: "Objectif d'essai", steps: [{ agent: "commercial", action: "Relancer les devis" }] });
  const repository = new InMemoryRepository();
  const plans = createDatabasePlanStore({ repository, path, clock });
  const listed = await plans.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, created.id);
  assert.ok(Array.isArray((await repository.readBook(PLANS_BOOK_NAME)).state), "kept as a list");
  await plans.create({ objective: "Second objectif", steps: [{ agent: "finance", action: "Point de trésorerie" }] });
  assert.equal((await plans.list()).length, 2);
  assert.equal((await legacy.list()).length, 1, "the file is left as it was");
});

test("a conversation still in its file is copied in when read, then kept in the database", async (t) => {
  const dir = await tempDir(t);
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${id}.json`), JSON.stringify({ turns: [{ role: "user", text: "Bonjour" }] }));
  const repository = new InMemoryRepository();
  const store = createDatabaseConversationStore({ repository, dir });
  assert.deepEqual(await store.get(id), { turns: [{ role: "user", text: "Bonjour" }] });
  assert.equal((await repository.readBook(`conversations/${id}`)).importedFrom, join(dir, `${id}.json`));
  await store.save(id, { turns: [{ role: "user", text: "Bonjour" }, { role: "assistant", text: "Bonjour !" }] });
  assert.equal((await store.get(id)).turns.length, 2);
  assert.equal(await store.get("../../etc/passwd"), null, "only a conversation id is read");
  assert.equal(await store.get("1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed"), null);
});
