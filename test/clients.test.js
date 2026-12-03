import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { clientView, createFileClientBook, createMemoryClientBook, searchClients } from "../src/agent/client-book.js";
import { CLIENT_TOOL_NAMES, clientTools, runClientTool } from "../src/agent/client-tools.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// CDC section 3: the Commercial « gère le CRM, les prospects Instagram et
// WhatsApp, les demandes clients ». Invented people and figures only.

const TODAY = new Date("2026-11-20T10:00:00.000Z");
const clock = () => TODAY;

function quote(number, client, overrides = {}) {
  return {
    documentType: "quote", documentNumber: number, date: "02/11/2026", object: "Lit cabane", client: { name: client, address: "Marrakech" },
    items: [{ designation: "Lit cabane", unit: "U", quantity: 1, unitPriceHt: 2500, amountHt: 2500 }],
    totals: { totalHt: 2500, tva: 500, totalTtc: 3000 },
    payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" },
    ...overrides
  };
}

async function documentsWith(t, inputs) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-clients-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
  for (const input of inputs) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  return documents;
}

test("a sheet is opened with what is said, and a telephone or an e-mail never makes two", async () => {
  const book = createMemoryClientBook({ clock });
  const alami = await book.add({ name: "  Mme   Alami ", phone: "06 61 00 00 07", email: "Alami@Exemple.ma", city: "Marrakech", source: "Instagram", by: "commercial" });
  assert.deepEqual([alami.number, alami.name, alami.phone, alami.email, alami.source, alami.status, alami.address], [1, "Mme Alami", "212661000007", "alami@exemple.ma", "instagram", "prospect", ""]);
  await assert.rejects(book.add({ name: "Autre", phone: "+212 661-000007" }), { code: "CLIENT_EXISTS" });
  await assert.rejects(book.add({ name: "Autre", email: "alami@exemple.ma" }), { code: "CLIENT_EXISTS" });
  await assert.rejects(book.add({ phone: "0661000008" }), { code: "CLIENT_NAME_MISSING" });
  for (const [field, value, code] of [["phone", "12", "CLIENT_PHONE_INVALID"], ["email", "pas-une-adresse", "CLIENT_EMAIL_INVALID"], ["ice", "123", "CLIENT_ICE_INVALID"], ["source", "pigeon", "CLIENT_SOURCE_UNKNOWN"], ["status", "vip", "CLIENT_STATUS_UNKNOWN"]]) {
    await assert.rejects(book.add({ name: "Essai", [field]: value }), { code }, field);
  }
  // Homonyms are kept apart: a name alone is not a person.
  assert.equal((await book.add({ name: "Mme Alami", city: "Fès" })).number, 2);
});

test("a sheet changes only what is given, « - » clears a field, and every change is in its history", async () => {
  const book = createMemoryClientBook({ clock });
  await book.add({ name: "Mme Alami", phone: "0661000007", city: "Marrakech" });
  const other = await book.add({ name: "M. Bennani", phone: "0661000009" });
  const updated = await book.update("C-001", { city: "Rabat", email: "alami@exemple.ma", phone: "", by: "sara" });
  assert.deepEqual([updated.city, updated.email, updated.phone], ["Rabat", "alami@exemple.ma", "212661000007"]);
  assert.equal((await book.update("1", { city: "-" })).city, "");
  await assert.rejects(book.update("C-001", { phone: "0661000009" }), { code: "CLIENT_EXISTS" }, "the other sheet's telephone");
  await assert.rejects(book.update("C-001", { name: "-" }), { code: "CLIENT_NAME_MISSING" });
  await assert.rejects(book.update("C-099", { city: "Fès" }), { code: "CLIENT_NOT_FOUND" });
  const noted = await book.note("C-001", "Rappeler lundi", { by: "sara" });
  assert.deepEqual(noted.history.map((entry) => entry.text), ["Fiche ouverte.", "Modifié : e-mail, ville.", "Modifié : ville.", "Rappeler lundi"]);
  await assert.rejects(book.note("C-001", " "), { code: "CLIENT_NOTE_EMPTY" });
  assert.equal((await book.get(other.id)).name, "M. Bennani");
});

test("a removed sheet keeps no way to reach the person, and leaves the list", async () => {
  const book = createMemoryClientBook({ clock });
  await book.add({ name: "Mme Alami", phone: "0661000007", email: "alami@exemple.ma", address: "Gueliz", note: "Préfère le soir" });
  const removed = await book.remove("C-001", { by: "hiba", reason: "demande de la cliente" });
  assert.deepEqual([removed.phone, removed.email, removed.address, removed.note, removed.history.length], ["", "", "", "", 1]);
  assert.deepEqual(await book.list(), []);
  await assert.rejects(book.get("C-001"), { code: "CLIENT_NOT_FOUND" });
  assert.equal((await book.add({ name: "Mme Alami", phone: "0661000007" })).number, 2, "the number is free again for a new sheet, never reused");
});

test("an unknown WhatsApp number and a prospect of the networks get their sheet once", async () => {
  const book = createMemoryClientBook({ clock });
  const first = await book.fromWhatsApp("212661000007", "Salma");
  assert.deepEqual([first.created, first.client.name, first.client.source, first.client.status], [true, "Salma", "whatsapp", "prospect"]);
  assert.equal((await book.fromWhatsApp("0661000007", "Autre nom")).created, false);
  assert.equal((await book.fromWhatsApp("12")), null);
  assert.equal((await book.fromWhatsApp("212661000008")).client.name, "Contact WhatsApp 212661000008");

  const handed = await book.fromProspect({ id: "p-001", nom: "Mme Idrissi", telephone: "0661000010", ville: "Fès", reseau: "instagram", besoin: "Lit cabane" });
  assert.deepEqual([handed.created, handed.client.prospect, handed.client.source, handed.client.city], [true, "P-001", "instagram", "Fès"]);
  assert.equal((await book.fromProspect({ id: "P-001", nom: "Mme Idrissi" })).created, false);
  // A prospect who already wrote on WhatsApp: the same person, the sheet linked.
  const linked = await book.fromProspect({ id: "P-002", compte: "@salma", telephone: "+212661000007" });
  assert.deepEqual([linked.created, linked.client.number, linked.client.prospect], [false, 1, "P-002"]);
});

test("a sheet reads what the client bought from the documents issued under their name", async (t) => {
  const documents = await documentsWith(t, [
    quote("170", "Mme Alami"),
    quote("171", "ALAMI"),
    quote("172", "M. Bennani"),
    { ...quote("175", "Madame Alami"), documentType: "purchase_order", quoteReference: "170", specifications: ["Bois clair"], payment: { method: "virement bancaire", termsRule: "hkids-po-50-50" } }
  ]);
  const book = createMemoryClientBook({ clock });
  const alami = await book.add({ name: "Mme Alami" });
  const view = clientView(alami, await documents.listIssued(), {}, { today: TODAY });
  assert.deepEqual(view.quotes.map((entry) => [entry.number, entry.stage]), [["171", "emis"], ["170", "accepte"]]);
  assert.deepEqual(view.orders.map((entry) => entry.number), ["175"]);
  assert.deepEqual([view.status, view.reference, view.totals.ordered, view.totals.openQuotes, view.lastDocument], ["client", "C-001", 3000, 1, "2026-11-02"]);
  assert.equal(clientView({ ...alami, status: "inactif" }, await documents.listIssued()).status, "inactif", "the direction's « inactif » is kept");
  const bennani = clientView(await book.add({ name: "Bennani" }), await documents.listIssued());
  assert.deepEqual([bennani.status, bennani.quotes.length], ["prospect", 1]);
});

test("the search reads the name, the telephone, the e-mail, the city and the sheet number", async () => {
  const book = createMemoryClientBook({ clock });
  await book.add({ name: "Mme Alami", phone: "0661000007", city: "Marrakech" });
  await book.add({ name: "Société Atlas", email: "contact@atlas.ma", city: "Fès" });
  const all = await book.list();
  const find = (query) => searchClients(all, query).map((client) => client.name);
  assert.deepEqual(find("alami"), ["Mme Alami"]);
  assert.deepEqual(find("societe atlas"), ["Société Atlas"]);
  assert.deepEqual(find("0661000007"), ["Mme Alami"]);
  assert.deepEqual(find("atlas.ma"), ["Société Atlas"]);
  assert.deepEqual(find("C-002"), ["Société Atlas"]);
  assert.deepEqual(find("fès"), ["Société Atlas"]);
  assert.equal(find("").length, 2);
  assert.deepEqual(find("inconnu"), []);
});

test("the sheets survive a restart", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hkids-clients-file-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "clients.json");
  await createFileClientBook({ path, clock }).add({ name: "Mme Alami", phone: "0661000007" });
  assert.equal((await createFileClientBook({ path, clock }).get("C-001")).phone, "212661000007");
});

test("the Commercial and the Director keep the sheets; Finance and the SAV read them; nobody makes up a sheet", async (t) => {
  const documents = await documentsWith(t, [quote("170", "Mme Alami")]);
  const books = { clients: createMemoryClientBook({ clock }), team: { log: async () => {} } };
  const context = { books, documentService: documents, clock };
  assert.deepEqual(clientTools(context, "commercial").map((entry) => entry.tool.name), CLIENT_TOOL_NAMES);
  assert.deepEqual(clientTools(context, "finance").map((entry) => entry.tool.name), ["clients"]);
  assert.deepEqual(clientTools(context, "after_sales").map((entry) => entry.tool.name), ["clients"]);
  assert.deepEqual(clientTools(context, "marketing"), []);

  const empty = { action: "ouvrir", fiche: "", nom: "", telephone: "", email: "", adresse: "", ville: "", ice: "", source: "", vendeur: "", statut: "", note: "" };
  assert.match((await runClientTool("clients", { recherche: "Alami", fiche: "" }, context, "commercial")).info, /Aucune fiche ne correspond à « Alami » : je n'ai pas l'information/);
  assert.match((await runClientTool("fiche_client", empty, context, "commercial")).erreur, /nom du client est obligatoire/);
  const opened = await runClientTool("fiche_client", { ...empty, nom: "Mme Alami", telephone: "0661000007", source: "instagram" }, context, "commercial");
  assert.match(opened.fiche, /^C-001 Mme Alami · prospect · 0661000007 · venu par Instagram · 1 devis ouvert\(s\)$/);
  assert.match((await runClientTool("fiche_client", { ...empty, nom: "Autre", telephone: "0661000007" }, context, "commercial")).erreur, /déjà sur la fiche C-001/);
  await runClientTool("fiche_client", { ...empty, action: "noter", fiche: "C-001", note: "Veut le lit en blanc" }, context, "commercial");
  await runClientTool("fiche_client", { ...empty, nom: "Mme Alami", ville: "Fès" }, context, "commercial");

  const full = await runClientTool("clients", { recherche: "", fiche: "C-001" }, context, "finance");
  assert.deepEqual(full.fiche.devis, ["n° 170 du 02/11/2026 : 3 000,00 DH, approuvé"]);
  assert.ok(full.fiche.historique.some((line) => line.endsWith("commercial : Veut le lit en blanc")));
  const homonyms = await runClientTool("clients", { recherche: "Alami", fiche: "" }, context, "commercial");
  assert.equal(homonyms.fiches.length, 2);
  assert.match(homonyms.a_preciser, /demander laquelle/);
  assert.match((await runClientTool("clients", { recherche: "", fiche: "C-009" }, context, "commercial")).erreur, /Aucune fiche client C-009/);
  assert.match((await runClientTool("clients", { recherche: "", fiche: "" }, { ...context, books: {} }, "commercial")).erreur, /je n'ai pas l'information/);
});

// --- the cockpit -----------------------------------------------------------------

test("the cockpit lists, opens, completes and notes the sheets; removing one is the direction's", async (t) => {
  const documents = await documentsWith(t, [quote("170", "Mme Alami")]);
  const clientBook = createMemoryClientBook({ clock });
  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, documentService: documents, clientBook, clock });
  t.after(() => app.close());
  const call = async (method, url, payload) => {
    const response = await inject({ method, url, ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: JSON.parse(response.body) };
  };

  assert.deepEqual((await call("GET", "/api/clients")).body.clients, []);
  const created = await call("POST", "/api/clients", { name: "Mme Alami", phone: "0661000007", source: "whatsapp" });
  assert.equal(created.status, 201);
  assert.deepEqual([created.body.client.reference, created.body.client.quotes.length, created.body.client.sourceLabel], ["C-001", 1, "WhatsApp"]);
  assert.equal((await call("POST", "/api/clients", { name: "Autre", phone: "0661000007" })).status, 409);
  assert.equal((await call("POST", "/api/clients", { name: "Autre", email: "faux" })).status, 400);
  assert.equal((await call("PATCH", "/api/clients/C-001", { city: "Fès" })).body.client.city, "Fès");
  assert.equal((await call("POST", "/api/clients/C-001/notes", { note: "Rappeler lundi" })).status, 201);
  assert.equal((await call("GET", "/api/clients/C-009")).status, 404);
  const [listed] = (await call("GET", "/api/clients?q=0661000007")).body.clients;
  assert.deepEqual([listed.reference, listed.documents, listed.history], ["C-001", 1, undefined], "the list carries no history");
  assert.equal((await call("GET", "/api/clients/C-001")).body.client.history.length, 3);
  assert.equal((await app.inject({ method: "GET", url: "/api/clients" })).statusCode, 401);

  const operator = await buildAuthenticatedApi({ repository, documentService: documents, clientBook, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());
  assert.equal((await operator.inject({ method: "DELETE", url: "/api/clients/C-001" })).statusCode, 403);
  assert.deepEqual((await call("DELETE", "/api/clients/C-001", { reason: "demande de la cliente" })).body, { removed: "C-001" });
  assert.deepEqual((await call("GET", "/api/clients")).body.clients, []);
  assert.ok((await repository.listAuditEvents({})).some((event) => event.type === "client_removed"));
});

test("a number nobody knows that writes on WhatsApp gets its prospect sheet, and the Commercial is told", async (t) => {
  const SECRET = "test-secret";
  const clientBook = createMemoryClientBook({ clock });
  const { app } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    clock,
    clientBook,
    whatsAppConfig: loadWhatsAppCloudConfig({ WHATSAPP_ACCESS_TOKEN: "a", WHATSAPP_PHONE_NUMBER_ID: "1", WHATSAPP_VERIFY_TOKEN: "v", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_OWNER_NUMBERS: "0661000001" }),
    whatsAppFetch: async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "out" }] }) }),
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  let count = 0;
  const post = async (from, name, body) => {
    count += 1;
    const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id: `wamid.${count}`, timestamp: "1763114400", type: "text", text: { body } }] } }] }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}` } });
    await app.whatsApp.idle();
  };
  await post("212661000007", "Salma", "Bonjour, combien coûte le lit château ?");
  await post("212661000007", "Salma", "Et en blanc ?");
  const sheets = await clientBook.list();
  assert.deepEqual(sheets.map((client) => [client.name, client.phone, client.source]), [["Salma", "212661000007", "whatsapp"]], "one sheet for two messages");
  await post("212661000001", "", "Bonjour DG");
  assert.equal((await clientBook.list()).length, 1, "the direction's number is not a client");
});
