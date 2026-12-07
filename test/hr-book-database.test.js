import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { HR_BOOK_NAME, createDatabaseHrBook, createFileHrBook } from "../src/agent/hr-book.js";

// The team's book kept in the database (cockpit_books, « rh ») instead of
// data/rh.json: everything already written (employees, absences, leave) comes
// in once, reads the same, and the file is left as it was. Invented people.

const clock = () => new Date("2026-12-07T10:00:00Z");

test("the team's book of data/rh.json comes into the database once and reads the same", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rh-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "rh.json");
  const legacy = createFileHrBook({ path, clock });
  await legacy.addEmployee({ name: "Samir Exemple", role: "menuisier", startDate: "01/03/2025" });
  await legacy.addEmployee({ name: "Karim Exemple", role: "poseur", startDate: "15/06/2025" });
  await legacy.record({ who: "Samir Exemple", kind: "absence", date: "02/12/2026", reason: "malade", justified: true });
  await legacy.requestLeave({ who: "Karim Exemple", kind: "annuel", from: "21/12/2026", to: "24/12/2026" });
  const beforeFile = await readFile(path, "utf8");
  const beforeState = await legacy.state();

  const repository = new InMemoryRepository();
  const told = [];
  const hr = createDatabaseHrBook({ repository, importFrom: path, clock, onImport: (state) => told.push([state.employees.length, state.events.length, state.leaves.length]) });
  assert.deepEqual(await hr.state(), beforeState, "everything, as it was");
  assert.deepEqual(told, [[2, 1, 1]]);
  assert.equal((await repository.readBook(HR_BOOK_NAME)).importedFrom, path);

  await hr.addEmployee({ name: "Nadia Exemple", role: "commerciale", startDate: "01/12/2026" });
  assert.equal((await hr.state()).employees.length, 3, "a change goes to the database");
  assert.equal((await legacy.state()).employees.length, 2, "and not to the file");
  assert.equal(await readFile(path, "utf8"), beforeFile, "the file is left as it was");
});
