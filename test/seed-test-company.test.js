import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createMarker, seedTestCompany } from "../scripts/seed-test-company.mjs";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The invented data of the test server (scripts/seed-test-company.mjs): it
// goes in through the cockpit's API, and what it reports (the marker, the
// addresses to probe, the listings to read) is enough to show that one
// company sees nothing of the other. Two cockpits here, each with its own
// repository and files, as on the platform; the same check runs on the test
// server against real databases (docs/SERVEUR-DE-TEST.md).

async function cockpit(t, companyId) {
  const dir = await mkdtemp(join(tmpdir(), "seed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: dir });
  const api = await buildAuthenticatedApi({ repository, documentService, companyId });
  t.after(() => api.app.close());
  const request = async ({ method, url, payload }) => {
    const response = await api.inject({ method, url, payload });
    let body = response.body;
    try {
      body = JSON.parse(response.body);
    } catch {
      // A file, not JSON.
    }
    return { status: response.statusCode, body, text: response.body };
  };
  return { request };
}

test("a marker is the company's own and never the same twice", () => {
  assert.match(createMarker("a"), /^CANARI-A-[0-9A-F]{12}$/);
  assert.notEqual(createMarker("a"), createMarker("a"));
});

test("the seed fills one company; the other finds none of it by its listings or by its addresses", async (t) => {
  const a = await cockpit(t, "test-a");
  const b = await cockpit(t, "test-b");
  const seededA = await seedTestCompany({ request: a.request, label: "A" });
  const seededB = await seedTestCompany({ request: b.request, label: "B" });

  assert.ok(seededA.client.reference && seededA.quote.pdfId && seededA.cash.number, "a client, a quote and a cash entry were made");
  assert.equal(seededA.probes.length, 2);
  assert.notEqual(seededA.marker, seededB.marker);

  for (const [own, other, seeded, foreign] of [[a, b, seededA, seededB], [b, a, seededB, seededA]]) {
    for (const url of seeded.listings) {
      const mine = await own.request({ method: "GET", url });
      assert.equal(mine.status, 200, url);
      assert.equal(mine.text.includes(foreign.marker), false, `${seeded.label} reads none of the other's marker in ${url}`);
    }
    assert.ok((await own.request({ method: "GET", url: "/api/clients" })).text.includes(seeded.marker), "and reads its own");
    for (const url of seeded.probes) {
      assert.equal((await own.request({ method: "GET", url })).status, 200, `${seeded.label} opens its own ${url}`);
    }
    // The other's client reference may exist here too (both are C-001): what
    // it opens must then be this company's own sheet, never the other's.
    for (const url of foreign.probes) {
      const answer = await own.request({ method: "GET", url });
      assert.equal(answer.text.includes(foreign.marker), false, `${seeded.label} gets nothing of the other's at ${url}`);
    }
    void other;
  }
});
