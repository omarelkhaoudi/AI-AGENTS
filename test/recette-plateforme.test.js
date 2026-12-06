import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository, buildApi } from "../src/index.js";
import { applyCompanySettings } from "../src/company/company-profile.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalNotice, signPortalTicket } from "../src/security/portal-token.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";
import { pdfText } from "../test-support/document-text.js";

// The acceptance criteria of the cahier des charges plateforme (section 15)
// that no other test showed on its own: two companies that see nothing of
// each other's clients and documents, two documents issued at the same time,
// a change of brand that leaves the documents issued as they were, and a
// person suspended who loses the files too. The others are listed, with their
// tests, in docs/RECETTE-PLATEFORME.md. Invented companies only.

const clock = () => new Date("2026-12-06T10:00:00Z");

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), "recette-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const quote = (number, overrides = {}) => ({
  documentType: "quote", documentNumber: String(number), date: "06/12/2026", object: "Aménagement de bureau",
  client: { name: "Client Exemple", address: "5 avenue Hassan II, Fès" },
  items: [{ designation: "Bureau sur mesure", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" },
  ...overrides
});

async function issue(service, input) {
  const preview = await service.preview(input);
  return service.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
}

// One cockpit per company, each with its own database and its own files, as on
// the platform.
async function cockpit(t, companyId) {
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  const api = await buildAuthenticatedApi({ repository, documentService, companyId, clock });
  t.after(() => api.app.close());
  return { ...api, repository, documentService };
}

test("recette 1 — two companies: nothing of A reaches B, by the API, the search, a document's address or its register", async (t) => {
  const atlas = await cockpit(t, "atlas");
  const ouarzazate = await cockpit(t, "ouarzazate");

  const opened = await atlas.inject({ method: "POST", url: "/api/clients", payload: { name: "Cliente Atlas Exemple", phone: "0661000000", city: "Fès" } });
  assert.equal(opened.statusCode, 201, opened.body);
  const issued = await issue(atlas.documentService, quote(1));

  const listed = JSON.parse((await ouarzazate.inject({ method: "GET", url: "/api/clients" })).body).clients;
  assert.equal(listed.length, 0, "B lists none of A's clients");
  const searched = JSON.parse((await ouarzazate.inject({ method: "GET", url: "/api/clients?q=Atlas" })).body).clients;
  assert.equal(searched.length, 0, "nor finds them by searching");
  const reference = JSON.parse(opened.body).client.reference;
  assert.notEqual((await ouarzazate.inject({ method: "GET", url: `/api/clients/${encodeURIComponent(reference)}` })).statusCode, 200, "nor opens A's sheet by its address");
  assert.equal((await ouarzazate.inject({ method: "GET", url: `/api/documents/${issued.files.pdf.id}/download` })).statusCode, 404, "nor downloads A's document by its address");
  const register = JSON.parse((await ouarzazate.inject({ method: "GET", url: "/api/documents/register" })).body);
  assert.equal(JSON.stringify(register).includes("Client Exemple"), false, "nor sees it in its register");

  // A's own person still sees all of it.
  assert.equal(JSON.parse((await atlas.inject({ method: "GET", url: "/api/clients" })).body).clients.length, 1);
  assert.equal((await atlas.inject({ method: "GET", url: `/api/documents/${issued.files.pdf.id}/download` })).statusCode, 200);
});

test("recette 7 — two documents issued at the same time never share a reference", async (t) => {
  const service = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: await tempDir(t) });
  const [first, second] = await Promise.all([service.preview(quote(5)), service.preview(quote(5, { object: "Autre aménagement" }))]);
  const results = await Promise.allSettled([
    service.generate({ ...quote(5), previewToken: first.previewToken, userConfirmation: true }),
    service.generate({ ...quote(5, { object: "Autre aménagement" }), previewToken: second.previewToken, userConfirmation: true })
  ]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1, "one takes the number");
  const refused = results.find((result) => result.status === "rejected").reason;
  assert.match(JSON.stringify(refused.details ?? refused.message), /6|documentNumber/, "the other is told the number is taken and the next one");
  const numbers = await Promise.all([6, 7].map((number) => issue(service, quote(number))));
  assert.deepEqual(numbers.map((entry) => entry.document.documentNumber), ["6", "7"]);
  assert.equal((await service.listIssued()).filter((entry) => entry.type === "quote").length, 3);
});

test("recette 6 — a change of brand changes the next documents; those issued stay byte for byte", async (t) => {
  t.after(() => applyCompanySettings({ fields: {} }));
  const service = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: await tempDir(t) });
  await issue(service, quote(10));
  const before = await service.readIssuedPdf("quote", "10");

  applyCompanySettings({ fields: { name: "Nouvelle Marque Exemple SARL", shortName: "Nouvelle Marque" } });
  await issue(service, quote(11));
  const after = await service.readIssuedPdf("quote", "10");
  assert.deepEqual(Buffer.from(after.bytes ?? after), Buffer.from(before.bytes ?? before), "the document issued before is the same file");
  const next = await service.readIssuedPdf("quote", "11");
  assert.match(await pdfText(next.bytes ?? next), /Nouvelle Marque Exemple SARL/, "the next one prints the new name");
  assert.doesNotMatch(await pdfText(before.bytes ?? before), /Nouvelle Marque/);
});

test("recette 11 — a person suspended in the portal loses the cockpit and its files at once", async (t) => {
  const keys = generatePortalKeys();
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: await tempDir(t) });
  const app = buildApi({
    repository,
    documentService,
    portalPublicKey: keys.publicKey,
    portalUrl: "https://portail.exemple.ma",
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const issued = await issue(documentService, quote(20));
  const karim = { id: "compte-karim", email: "karim@exemple.ma", name: "Karim" };
  const now = new Date();
  const entered = JSON.parse((await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account: karim, company: "hkids", role: "viewer", now }, keys.privateKey) } })).body);
  const download = () => app.inject({ method: "GET", url: `/api/documents/${issued.files.pdf.id}/download`, headers: { authorization: `Bearer ${entered.token}` } });
  assert.equal((await download()).statusCode, 200, "while active, the file opens");

  const closed = await app.inject({ method: "POST", url: "/api/auth/portal/revoke", payload: { token: signPortalNotice({ accountId: karim.id, company: "hkids", use: "revoke", now }, keys.privateKey) } });
  assert.equal(closed.statusCode, 200);
  assert.equal((await download()).statusCode, 401, "once suspended, the file is refused too");
});
