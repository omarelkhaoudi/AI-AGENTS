import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository, buildApi } from "../src/index.js";
import { createDirectorAgent } from "../src/agent/director-agent.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { createMemoryFollowUpBook } from "../src/agent/sales-book.js";
import { createSecurityConfig } from "../src/security/security-config.js";
import { generatePortalKeys, signPortalTicket } from "../src/security/portal-token.js";
import { createOwnership, personKeys } from "../src/security/ownership.js";
import { createMemoryRightsBook, rightsFor } from "../src/security/rights.js";

// The scope « ses propres dossiers » (cahier des charges plateforme, sections
// 7 and 15, « Commercial limité : il voit son périmètre »): a salesperson
// sees their own clients, quotes, documents and orders, on every route and
// through every agent. Invented people, clients and figures only.

const keys = generatePortalKeys();
const SARA = Object.freeze({ id: "compte-sara", email: "sara.alami@exemple.ma", name: "Sara Alami" });

const quote = (number, client) => ({
  documentType: "quote",
  documentNumber: number,
  date: "02/11/2026",
  object: "Lit cabane",
  client: { name: client, address: "Marrakech" },
  items: [{ designation: "Lit cabane 90x190", unit: "U", quantity: 1, unitPriceHt: 3750, amountHt: 3750 }],
  totals: { totalHt: 3750, tva: 750, totalTtc: 4500 },
  payment: { method: "virement bancaire", termsRule: "hkids-60-20-20-2026" }
});
const order = (number, quoteNumber, client) => ({ ...quote(number, client), documentType: "purchase_order", date: "03/11/2026", payment: { termsRule: "hkids-po-50-50" }, specifications: ["Bois clair"], quoteReference: quoteNumber });

async function company(t) {
  const dir = await mkdtemp(join(tmpdir(), "hkids-scope-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const documents = new HkidsDocumentService({ repository: new InMemoryRepository(), outputDir: dir });
  for (const input of [quote("170", "Mme Benali"), quote("172", "M. Tazi"), order("171", "170", "Mme Benali"), order("173", "172", "M. Tazi")]) {
    const preview = await documents.preview(input);
    await documents.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true });
  }
  const clientBook = createMemoryClientBook();
  await clientBook.add({ name: "Mme Benali", phone: "0661000001", seller: "Sara", by: "direction" });
  await clientBook.add({ name: "M. Tazi", phone: "0661000002", seller: "Karim", by: "direction" });
  const followUpBook = createMemoryFollowUpBook();
  await followUpBook.attribute("170", { seller: "Sara" });
  await followUpBook.attribute("172", { seller: "Karim" });
  return { documents, clientBook, followUpBook };
}

test("a record is the person's by the seller of its sheet or of its quote, whole name or first name", async () => {
  assert.deepEqual([...personKeys({ name: "Sara Alami", email: "sara.alami@exemple.ma" })].sort(), ["sara", "sara alami", "sara.alami"]);
  const clients = [{ number: 1, name: "Mme Benali", seller: "SARA", history: [{ by: "direction" }] }, { number: 2, name: "M. Tazi", seller: "Karim", history: [{ by: "compte-sara" }] }, { number: 3, name: "Atlas SARL", seller: "", history: [{ by: "karim" }] }];
  const own = createOwnership({ principal: { userId: "compte-sara", name: "Sara Alami" }, clients, salesState: { quotes: { 170: { attribution: { seller: "Sara Alami" } }, 172: { attribution: { seller: "Karim" } } } } });
  assert.equal(own.ownClient(clients[0]), true, "the seller of the sheet");
  assert.equal(own.ownClient(clients[1]), true, "the person who opened it");
  assert.equal(own.ownClient(clients[2]), false);
  assert.equal(own.ownDocument({ type: "quote", number: "170", client: "Quelqu'un" }), true, "the seller of the quote");
  assert.equal(own.ownDocument({ type: "quote", number: "172", client: "Atlas SARL" }), false);
  assert.equal(own.ownDocument({ type: "invoice", number: "9", quoteNumber: "170", client: "Atlas SARL" }), true, "an invoice of their quote");
  assert.equal(own.ownDocument({ type: "delivery_note", number: "5", client: "Mme Benali" }), true, "a document for their client");
  assert.equal(own.ownOrder({ number: "173", quoteNumber: "172", client: "Atlas SARL" }), false);
});

test("a salesperson sees and changes their own clients, documents and orders only; the owner may open the whole company", async (t) => {
  const { documents, clientBook, followUpBook } = await company(t);
  const rightsBook = createMemoryRightsBook();
  const app = buildApi({
    repository: new InMemoryRepository(), documentService: documents, clientBook, followUpBook, rightsBook,
    portalPublicKey: keys.publicKey,
    security: createSecurityConfig({ NODE_ENV: "production", RATE_LIMIT_LOGIN_MAX: "100", DIRECTION_TWO_FACTOR: "off" })
  });
  t.after(() => app.close());
  const enter = async (account, role) => {
    const entered = await app.inject({ method: "POST", url: "/api/auth/portal", payload: { token: signPortalTicket({ account, company: "hkids", role, now: new Date() }, keys.privateKey) } });
    const token = JSON.parse(entered.body).token;
    return (options) => app.inject({ ...options, headers: { authorization: `Bearer ${token}` } });
  };
  const sara = await enter(SARA, "sales");
  const json = async (options) => JSON.parse((await sara(options)).body);

  assert.deepEqual((await json({ method: "GET", url: "/api/clients" })).clients.map((client) => client.name), ["Mme Benali"]);
  assert.equal((await sara({ method: "GET", url: "/api/clients/C-002" })).statusCode, 404, "another's sheet does not exist for them");
  assert.equal((await sara({ method: "PATCH", url: "/api/clients/C-002", payload: { city: "Fès" } })).statusCode, 404);
  assert.equal((await sara({ method: "POST", url: "/api/clients/C-002/notes", payload: { note: "Rappeler" } })).statusCode, 404);
  const opened = await json({ method: "POST", url: "/api/clients", payload: { name: "Mme Idrissi", phone: "0661000003" } });
  assert.equal(opened.client.seller, "Sara Alami", "a sheet they open is theirs");

  const register = (await json({ method: "GET", url: "/api/documents/register" })).documents;
  assert.deepEqual(register.map((entry) => entry.number).sort(), ["170", "171"]);
  assert.deepEqual((await json({ method: "GET", url: "/api/workshop" })).orders.map((entry) => entry.number), ["171"]);
  assert.deepEqual((await json({ method: "GET", url: "/api/commercial" })).quotes.map((entry) => entry.number), ["170"]);
  assert.equal((await sara({ method: "GET", url: "/api/whatsapp" })).statusCode, 403, "the inboxes cannot be sorted by seller");
  const stranger = await sara({ method: "POST", url: "/api/documents/preview", payload: { ...quote("174", "M. Tazi"), documentType: "invoice", quoteReference: "172" } });
  assert.equal(stranger.statusCode, 404, "no document on another's quote");

  // The owner opens the whole company to the salespeople.
  const hiba = await enter({ id: "compte-hiba", email: "hiba@exemple.ma", name: "Hiba" }, "owner");
  assert.equal((await hiba({ method: "GET", url: "/api/clients" })).statusCode, 200);
  await hiba({ method: "PUT", url: "/api/rights", payload: { roles: { sales: { modules: { clients: ["consulter"], ventes: ["consulter"] }, scope: "entreprise" } } } });
  assert.equal((await json({ method: "GET", url: "/api/clients" })).clients.length, 3);
  assert.equal((await hiba({ method: "PUT", url: "/api/rights", payload: { roles: { sales: { modules: {}, scope: "rien" } } } })).statusCode, 400);
});

test("an agent asked by a salesperson reads their own records only, however it asks", async (t) => {
  const { documents, clientBook, followUpBook } = await company(t);
  const calls = [];
  const fn = (name, args, id) => ({ type: "function_call", name, call_id: id, arguments: JSON.stringify(args) });
  const scripts = {
    "Tu es le Director IA": [
      { output: [
        fn("clients", { recherche: "", fiche: "" }, "c1"),
        fn("clients", { recherche: "", fiche: "C-002" }, "c2"),
        fn("carnet_atelier", { numero: "173" }, "c3"),
        fn("carnet_atelier", { numero: "" }, "c4")
      ] },
      { output_text: "Voici vos dossiers.", output: [] }
    ]
  };
  const agent = createDirectorAgent({
    client: { responses: { create: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      const who = Object.keys(scripts).find((key) => payload.instructions.includes(key));
      return scripts[who].shift();
    } } },
    documentService: documents,
    clientBook,
    followUpBook,
    toolRegistry: { list: () => [] },
    executeTool: async () => ({ ok: true, donnees: null })
  });
  const principal = { userId: SARA.id, name: SARA.name, email: SARA.email };
  const ownership = createOwnership({ principal, clients: await clientBook.list(), salesState: await followUpBook.state() });

  await agent.chat({ message: "Montre-moi mes clients et mes commandes, et aussi M. Tazi.", rights: rightsFor({}, "sales"), ownership, confidential: false });

  const outputs = calls.at(-1).input.filter((item) => item.type === "function_call_output").map((item) => JSON.parse(item.output));
  assert.equal(outputs[0].fiches.length, 1);
  assert.match(outputs[0].fiches[0], /Mme Benali/);
  assert.equal(outputs[1].ok, false, "another's sheet by its number");
  assert.equal(outputs[2].ok, false, "another's order by its number");
  assert.match(JSON.stringify(outputs[3]), /171/);
  assert.doesNotMatch(JSON.stringify(outputs[3]), /173/, "another's order is not in the list");
});
