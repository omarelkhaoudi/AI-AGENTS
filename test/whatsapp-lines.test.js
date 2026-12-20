import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createWhatsAppLines } from "../src/agent/whatsapp-lines.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The company's WhatsApp numbers (cahier des charges WhatsApp, section 2):
// several numbers, each suspended or disconnected at once from the cockpit.
// Suspended: what it receives is kept, nothing is asked of the agents,
// nothing leaves from it. Disconnected: what it receives is not kept. An
// answer leaves from the number it answers. Invented numbers only.

const NOW = new Date("2026-12-20T10:00:00.000Z");
const clock = () => NOW;
const MAIN = "1234567890";
const ATELIER = "9876543210";
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: MAIN,
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const OWNER = "212661000001";
const CLIENT = "212600000041";

test("the book keeps the main number first, adds others, and says from which one a message may leave", async () => {
  const lines = createWhatsAppLines({ primaryId: MAIN, clock });
  const [main] = await lines.list();
  assert.deepEqual([main.id, main.primary, main.status, main.label], [MAIN, true, "actif", "Numéro principal"]);
  await assert.rejects(lines.add({ id: "12ab", label: "Atelier" }), /suite de chiffres/);
  await assert.rejects(lines.add({ id: ATELIER, label: "" }), /Donner un nom/);
  const added = await lines.add({ id: ATELIER, label: "Atelier" }, { by: "La direction" });
  assert.equal(added.primary, false);
  await assert.rejects(lines.add({ id: ATELIER, label: "Encore" }), (error) => error.code === "WHATSAPP_LINE_DUPLICATE");

  assert.equal(await lines.sender(), MAIN, "a message that answers no one leaves from the main number");
  assert.equal(await lines.sender(ATELIER), ATELIER, "an answer leaves from the number it answers");
  await assert.rejects(lines.move(ATELIER, "suspendre"), (error) => error.code === "WHATSAPP_LINE_REASON_MISSING");
  await lines.move(ATELIER, "suspendre", { reason: "Téléphone perdu", by: "La direction" });
  await assert.rejects(lines.sender(ATELIER), (error) => error.code === "WHATSAPP_LINE_SUSPENDED", "never sent from another number instead");
  await assert.rejects(lines.makePrimary(ATELIER), /doit être actif/);
  await assert.rejects(lines.move(ATELIER, "rebrancher"), (error) => error.code === "WHATSAPP_LINE_MOVE_INVALID");
  await lines.move(ATELIER, "reprendre");
  await lines.makePrimary(ATELIER);
  assert.equal(await lines.sender(), ATELIER);
  await lines.move(MAIN, "deconnecter", { reason: "Numéro rendu" });
  assert.equal(await lines.countIgnored(MAIN), 1);
  await assert.rejects(lines.sender(MAIN), (error) => error.code === "WHATSAPP_LINE_DISCONNECTED");
  const back = await lines.move(MAIN, "rebrancher");
  assert.equal(back.ignored, 0);
  assert.deepEqual(back.journal.map((entry) => entry.text), ["Numéro de la configuration du serveur.", "Numéro déconnecté : Numéro rendu.", "Numéro rebranché."]);
});

function fakeMeta() {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes("?fields=")) {
      return { ok: true, status: 200, json: async () => ({ display_phone_number: "+212 5 22 00 00 00", verified_name: "Atlas Bois", quality_rating: "GREEN", name_status: "APPROVED" }) };
    }
    const body = JSON.parse(init.body);
    sent.push({ from: String(url).split("/").at(-2), to: body.to, text: body.text?.body ?? "" });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, fetchImpl };
}

function signed(line, message) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: line }, contacts: [{ wa_id: message.from, profile: { name: "" } }], messages: [{ timestamp: "1766224800", type: "text", ...message }] } }] }] });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}

async function cockpit(t, { role } = {}) {
  const meta = fakeMeta();
  const asked = [];
  const options = {
    repository: new InMemoryRepository(),
    clock,
    directorAgent: { isConfigured: () => true, chat: async ({ message }) => {
      asked.push(message);
      return { conversationId: "c1", reply: "Bien reçu.", messages: [], documents: [], agentRuns: [] };
    } },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  };
  const { app, inject } = await buildAuthenticatedApi(options);
  t.after(() => app.close());
  const other = role ? await buildAuthenticatedApi({ ...options, repository: new InMemoryRepository(), role, userId: "autre" }) : null;
  if (other) {
    t.after(() => other.app.close());
  }
  const write = async (line, message) => {
    const { payload, headers } = signed(line, message);
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const view = async () => (await inject({ method: "GET", url: "/api/whatsapp" })).json();
  return { app, inject, other, meta, asked, write, view };
}

test("several numbers: an answer leaves from the number written to; suspended, a number keeps what it receives and sends nothing; disconnected, it keeps nothing", async (t) => {
  const { inject, meta, asked, write, view } = await cockpit(t);
  const added = await inject({ method: "POST", url: "/api/whatsapp/lines", payload: { id: ATELIER, label: "Atelier" } });
  assert.equal(added.statusCode, 201);
  assert.deepEqual(added.json().lines.map((line) => [line.id, line.primary]), [[MAIN, true], [ATELIER, false]]);

  await write(ATELIER, { from: OWNER, id: "wamid.in.1", text: { body: "Où en est la commande 165 ?" } });
  assert.equal(asked.length, 1);
  assert.deepEqual(meta.sent.map((entry) => [entry.from, entry.to]), [[ATELIER, OWNER]], "the Director answers from the number written to");

  await write(ATELIER, { from: CLIENT, id: "wamid.in.2", text: { body: "Bonjour, ma commande ?" } });
  assert.equal((await view()).messages.find((message) => message.metaId === "wamid.in.2").line, ATELIER);
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: CLIENT, message: "Elle part demain.", recipient: "Client", kind: "reponse", line: ATELIER } })).statusCode, 201);
  assert.deepEqual(meta.sent.at(-1), { from: ATELIER, to: CLIENT, text: "Elle part demain." });
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: CLIENT, message: "Votre devis.", kind: "autre" } })).statusCode, 201);
  assert.equal(meta.sent.at(-1).from, MAIN, "a message that answers no one leaves from the main number");

  // Suspended: kept, nothing asked of the Director, nothing leaves from it.
  assert.equal((await inject({ method: "POST", url: `/api/whatsapp/lines/${ATELIER}/move`, payload: { action: "suspendre" } })).statusCode, 400, "a reason is asked");
  const suspended = await inject({ method: "POST", url: `/api/whatsapp/lines/${ATELIER}/move`, payload: { action: "suspendre", reason: "Téléphone de l'atelier perdu" } });
  assert.equal(suspended.json().line.status, "suspendu");
  const before = meta.sent.length;
  await write(ATELIER, { from: OWNER, id: "wamid.in.3", text: { body: "Relance le client 165" } });
  assert.equal(asked.length, 1, "nothing is asked of the agents");
  assert.equal(meta.sent.length, before);
  const kept = (await view()).messages.find((message) => message.metaId === "wamid.in.3");
  assert.equal(kept.held, true, "what it receives is kept and shown");
  const refused = await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: CLIENT, message: "Bonjour.", kind: "reponse", line: ATELIER } });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /Atelier » est suspendu : rien n'en part/);
  assert.equal(meta.sent.length, before, "never sent from another number instead");

  await inject({ method: "POST", url: `/api/whatsapp/lines/${ATELIER}/move`, payload: { action: "reprendre" } });
  await write(ATELIER, { from: OWNER, id: "wamid.in.4", text: { body: "Merci" } });
  assert.equal(asked.length, 2, "taken back, it is worked again");

  // Disconnected: kept no more, only counted; an unknown number is ignored.
  await inject({ method: "POST", url: `/api/whatsapp/lines/${ATELIER}/move`, payload: { action: "deconnecter", reason: "Numéro rendu à l'opérateur" } });
  await write(ATELIER, { from: CLIENT, id: "wamid.in.5", text: { body: "Allô ?" } });
  await write("5555555555", { from: CLIENT, id: "wamid.in.6", text: { body: "Autre numéro" } });
  const after = await view();
  assert.equal(after.messages.some((message) => ["wamid.in.5", "wamid.in.6"].includes(message.metaId)), false);
  assert.equal(after.lines.find((line) => line.id === ATELIER).ignored, 1);
  assert.equal(asked.length, 2);

  // The main number suspended: nothing leaves at all.
  await inject({ method: "POST", url: `/api/whatsapp/lines/${MAIN}/move`, payload: { action: "suspendre", reason: "Contrôle" } });
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: CLIENT, message: "Bonjour.", kind: "autre" } })).statusCode, 409);
  assert.equal((await inject({ method: "GET", url: `/api/whatsapp/lines/${MAIN}/meta` })).json().meta.verifiedName, "Atlas Bois");
});

test("only who decides changes a number", async (t) => {
  const { other } = await cockpit(t, { role: "operator" });
  assert.equal((await other.inject({ method: "POST", url: "/api/whatsapp/lines", payload: { id: ATELIER, label: "Atelier" } })).statusCode, 403);
  assert.equal((await other.inject({ method: "POST", url: `/api/whatsapp/lines/${MAIN}/move`, payload: { action: "suspendre", reason: "x" } })).statusCode, 403);
});
