import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryImprovementBook } from "../src/agent/improvement-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig, parseWebhookStatuses } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// A message WhatsApp took, then could not deliver (cahier des charges
// WhatsApp, section 14: wrong numbers, failures told without a double send):
// its line says « non parti », a client's message waits again in
// « Validations », a task goes back to « à envoyer », and the direction is
// told once. Invented people and numbers.
const NOW = new Date("2026-12-18T10:00:00.000Z");
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const OWNER = "212661000001";
const CLIENT = "212600000077";
const KARIM = "212670000011";

function fakeMeta() {
  const sent = [];
  const fetchImpl = async (_url, init = {}) => {
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, text: body.text?.body ?? "" });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, fetchImpl, to: (number) => sent.filter((entry) => entry.to === number).map((entry) => entry.text) };
}

function signed(value) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}
const failure = (id, to) => ({ id, status: "failed", timestamp: "1766052100", recipient_id: to, errors: [{ code: 131026, title: "Message undeliverable" }] });

async function setUp(t) {
  const clock = () => NOW;
  const improvementBook = createMemoryImprovementBook({ clock });
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  const meta = fakeMeta();
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    clock,
    improvementBook,
    teamBook: team,
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Message préparé.", messages: [{ agent: "commercial", recipient: "Client Exemple", phone: CLIENT, kind: "autre", message: "Bonjour, votre commande 165 est prête." }], documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const receipts = async (statuses) => {
    const { payload, headers } = signed({ statuses });
    assert.equal((await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers })).statusCode, 200);
    await app.whatsApp.idle();
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const from = async (number, body, id) => {
    const { payload, headers } = signed({ contacts: [{ wa_id: number, profile: { name: "" } }], messages: [{ from: number, id, timestamp: "1766052000", type: "text", text: { body } }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const feed = async () => (await team.activity({ limit: 50 })).map((entry) => entry.text);
  return { app, inject, meta, improvementBook, receipts, feed, from };
}

test("Meta's failed receipt carries its reason in the cockpit's words", () => {
  const raw = { entry: [{ changes: [{ value: { statuses: [failure("wamid.x", CLIENT), { id: "wamid.y", status: "delivered", timestamp: "1766052100" }] } }] }] };
  const [failed, delivered] = parseWebhookStatuses(raw);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /ne peut pas recevoir de message WhatsApp/);
  assert.equal(delivered.error, undefined);
});

test("a client's message not delivered: its line says so, it waits again in « Validations », the direction is told once", async (t) => {
  const { inject, meta, receipts, feed, from } = await setUp(t);
  await from(CLIENT, "Bonjour, où en est ma commande ?", "wamid.c1");
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Prévenir le client de la 165" } });
  const [draft] = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting;
  const sentDraft = await inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} });
  assert.equal(sentDraft.statusCode, 201, sentDraft.body);
  const metaId = `wamid.out.${meta.sent.length}`;
  const toOwner = meta.to(OWNER).length;

  await receipts([failure(metaId, CLIENT)]);
  const line = (await inject({ method: "GET", url: "/api/whatsapp" })).json().messages.find((message) => message.metaId === metaId);
  assert.equal(line.status, "failed");
  assert.match(line.error, /ne peut pas recevoir/);
  const again = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json().waiting.find((entry) => entry.number === draft.number);
  assert.equal(again.status, "a_valider", "back in « Validations »");
  assert.match(again.lastError, /^WhatsApp n'a pas pu livrer le message : /);
  const told = meta.to(OWNER).slice(toOwner);
  assert.equal(told.length, 1);
  assert.match(told[0], new RegExp(`^Message non livré à Client Exemple \\(${CLIENT}\\) : .*« Validations »`));
  assert.ok((await feed()).some((text) => text.startsWith("Message non livré à Client Exemple")));
  assert.equal(meta.to(CLIENT).length, 1, "nothing sent again by itself");

  // The same receipt again (Meta repeats its calls): told once only.
  await receipts([failure(metaId, CLIENT)]);
  assert.equal(meta.to(OWNER).length, toOwner + 1);
});

test("a task's message not delivered goes back to « à envoyer », said in its history; delivered and read still follow", async (t) => {
  const { inject, meta, improvementBook, receipts } = await setUp(t);
  for (const fact of ["Porte de l'armoire 165 mal réglée", "Charnière à changer"]) {
    await improvementBook.report({ fact, agent: "after_sales", severity: "haute", by: "direction" });
  }
  const assign = async (number) => {
    await inject({ method: "POST", url: `/api/improvement/anomalies/${number}/assign`, payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "20/12/2026", instruction: "" } });
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const task = async (number) => (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === number);

  await assign(1);
  const first = (await task(1)).task;
  assert.equal(first.status, "envoyee", JSON.stringify((await task(1)).journal));
  assert.equal(first.status, "envoyee");
  await receipts([failure(first.messageId, KARIM)]);
  const failed = await task(1);
  assert.equal(failed.task.status, "a_envoyer");
  assert.ok(failed.journal.some((line) => /^Message non livré à Karim : .*Tâche à remettre autrement/s.test(line.text)), JSON.stringify(failed.journal.at(-1)));

  await assign(2);
  const second = (await task(2)).task;
  await receipts([{ id: second.messageId, status: "delivered", timestamp: "1766052100" }, { id: second.messageId, status: "read", timestamp: "1766052200" }]);
  assert.equal((await task(2)).task.status, "recue");
  const line = (await inject({ method: "GET", url: "/api/whatsapp" })).json().messages.find((message) => message.metaId === second.messageId);
  assert.ok(line.deliveredAt && line.readAt);
  assert.equal(meta.to(KARIM).length >= 2, true);
});
