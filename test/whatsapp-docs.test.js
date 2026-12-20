import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { rightsMatrix } from "../scripts/rights-matrix.mjs";

// The WhatsApp documentation (docs/whatsapp) says what the code does: the
// rights matrix is the script's output, and every test the test plan names
// exists with that name.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the rights matrix of the documentation is the one the server applies", () => {
  assert.equal(read("docs/whatsapp/MATRICE-DES-DROITS.md"), rightsMatrix(), "run: node scripts/rights-matrix.mjs > docs/whatsapp/MATRICE-DES-DROITS.md");
});

test("every test file and test name the test plan gives exists", () => {
  const plan = read("docs/whatsapp/PLAN-DE-TESTS.md");
  const rows = plan.split("\n").filter((line) => line.startsWith("| ") && line.includes("`test/"));
  assert.ok(rows.length >= 12);
  for (const row of rows) {
    // « `test/x.test.js` : « name » ; « other name » ; `test/y.test.js` (5 tests) »
    for (const part of row.split(/(?=`test\/)/).filter((piece) => piece.startsWith("`test/"))) {
      const file = /^`(test\/[\w.-]+\.test\.js)`/.exec(part)[1];
      assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
      const source = read(file);
      const cell = part.split(" | ")[0];
      for (const [, name] of cell.matchAll(/« ([^«»]*(?:«[^«»]*»[^«»]*)*) »/g)) {
        assert.ok(source.includes(name.replace(/ …$|…$/, "").trim()), `${file}: ${name}`);
      }
      const count = /\((\d+) tests\)/.exec(cell)?.[1];
      if (count) {
        assert.equal(source.match(/^test\(/gm).length, Number(count), `${file} has ${count} tests`);
      }
    }
  }
});
