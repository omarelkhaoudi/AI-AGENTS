import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { assignTask } from "../src/agent/company-tools.js";
import { createFileImprovementBook, createMemoryImprovementBook, taskStatus } from "../src/agent/improvement-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// A task's ten statuses (cahier des charges WhatsApp, section 8): à valider,
// à envoyer, envoyée, reçue, acceptée, en cours, bloquée, en retard,
// terminée, vérifiée. Reading a message proves nothing; « terminée » needs
// what was done, or a photo or a document. Invented people and numbers.

const NOW = new Date("2026-12-18T10:00:00.000Z");
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const OWNER = "212661000001";
const KARIM = "212670000011";
const OTHER = "212670000012";
const PHOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

function fakeMeta() {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).endsWith("/media-photo-1")) {
      return { ok: true, status: 200, json: async () => ({ url: "https://media.example/photo-1", mime_type: "image/jpeg", file_size: PHOTO.length }) };
    }
    if (String(url) === "https://media.example/photo-1") {
      return { ok: true, status: 200, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => PHOTO.buffer.slice(PHOTO.byteOffset, PHOTO.byteOffset + PHOTO.length) };
    }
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

async function setUp(t, { drafted = [] } = {}) {
  const clock = () => NOW;
  const improvementBook = createMemoryImprovementBook({ clock });
  const meta = fakeMeta();
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    clock,
    improvementBook,
    teamBook: createMemoryTeamBook({ clock, agents: SPECIALIST_IDS }),
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Tâche préparée.", messages: drafted, documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const from = async (number, message, id) => {
    const { payload, headers } = signed({ contacts: [{ wa_id: number, profile: { name: "" } }], messages: [{ from: number, id, timestamp: "1766052000", ...message }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const receipt = async (metaId, status) => {
    const { payload, headers } = signed({ statuses: [{ id: metaId, status, timestamp: "1766052100", recipient_id: KARIM }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
  };
  const task = async (number = 1) => (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === number).task;
  return { app, inject, meta, improvementBook, from, receipt, task };
}

test("the book upgrades the four statuses of before, tells a late task, and asks a proof to finish", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "taches-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "amelioration.json");
  await writeFile(path, JSON.stringify({
    anomalies: [
      { number: 1, status: "analysee", fact: "Porte mal réglée", journal: [], task: { agent: "after_sales", person: "Karim", phone: KARIM, dueDate: "2026-12-20", status: "ouverte" } },
      { number: 2, status: "analysee", fact: "Facture à relancer", journal: [], task: { agent: "finance", person: "", phone: "", dueDate: "2026-12-10", status: "ouverte" } },
      { number: 3, status: "analysee", fact: "Vis épuisées", journal: [], task: { agent: "production", phone: "", dueDate: "2026-12-20", status: "prise_en_charge" } },
      { number: 4, status: "analysee", fact: "Chant décollé", journal: [], task: { agent: "production", phone: "", dueDate: "2026-12-20", status: "resolue" } },
      { number: 5, status: "levee", fact: "Rayure", journal: [], task: { agent: "production", phone: "", dueDate: "2026-12-20", status: "cloturee" } }
    ],
    rules: [],
    notified: {}
  }));
  const before = createFileImprovementBook({ path, clock: () => NOW });
  assert.deepEqual((await before.state()).anomalies.map((anomaly) => anomaly.task.status), ["envoyee", "a_envoyer", "acceptee", "terminee", "verifiee"]);
  // The second one, open before, is late; its move goes on from its new status.
  assert.equal(taskStatus((await before.state()).anomalies[1].task, NOW), "en_retard");
  assert.equal((await before.updateTask(4, "cloturer", { by: "direction" })).task.status, "verifiee");

  const improvement = createMemoryImprovementBook({ clock: () => NOW });
  const late = await improvement.report({ fact: "Facture à relancer", agent: "finance", severity: "moyenne", by: "direction" });
  const assigned = await improvement.assign(late.number, { agent: "finance", person: "Nadia", dueDate: "10/12/2026" });
  assert.equal(assigned.task.status, "a_envoyer", "no number to write to: to hand over");
  assert.equal(taskStatus(assigned.task, NOW), "en_retard");
  await assert.rejects(improvement.updateTask(late.number, "verifiee"), /est à envoyer/);
  await assert.rejects(improvement.updateTask(late.number, "bloquee", { note: "" }), /Dire ce qui bloque/);
  await assert.rejects(improvement.updateTask(late.number, "terminee", { note: "" }), /Une preuve est demandée/);
  const handed = await improvement.updateTask(late.number, "envoyee", { note: "remise à l'atelier", by: "La direction" });
  assert.equal(handed.task.status, "envoyee");
  const finished = await improvement.updateTask(late.number, "terminee", { note: "Client relancé par téléphone, paiement promis vendredi", by: "Nadia" });
  assert.equal(finished.task.status, "terminee");
  assert.equal(taskStatus(finished.task, NOW), "terminee", "finished is not late");
  assert.deepEqual(finished.task.proofs.map((proof) => proof.text), ["Client relancé par téléphone, paiement promis vendredi"]);
});

test("a task given in the cockpit is sent, received, read without proof, accepted, blocked, finished with a photo and verified", async (t) => {
  const { inject, meta, improvementBook, from, receipt, task } = await setUp(t);
  await improvementBook.report({ fact: "Porte de l'armoire 165 mal réglée", agent: "after_sales", severity: "haute", by: "direction" });

  const assigned = await inject({ method: "POST", url: "/api/improvement/anomalies/1/assign", payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "20/12/2026", instruction: "Passer régler la porte" } });
  assert.equal(assigned.statusCode, 200, assigned.body);
  assert.match(meta.to(KARIM).at(-1), /tâche n° 1 .*« tâche 1 terminée : ce qui a été fait »/s);
  let current = await task();
  assert.equal(current.status, "envoyee");
  assert.equal(current.messageId, "wamid.out.1");

  // Meta's receipts: delivered makes it received; read is only noted.
  await receipt("wamid.out.1", "delivered");
  await receipt("wamid.out.1", "read");
  current = await task();
  assert.equal(current.status, "recue");
  assert.ok(current.readAt);

  await from(KARIM, { type: "text", text: { body: "Tâche 1 acceptée" } }, "wamid.k1");
  assert.equal((await task()).status, "acceptee");
  assert.match(meta.to(KARIM).at(-1), /Tâche n° 1 acceptée\./);

  // Someone else cannot move it.
  await from(OTHER, { type: "text", text: { body: "tâche 1 terminée : fait" } }, "wamid.x1");
  assert.equal((await task()).status, "acceptee");

  await from(KARIM, { type: "text", text: { body: "tâche 1 bloquée : il manque une charnière" } }, "wamid.k2");
  current = await task();
  assert.equal(current.status, "bloquee");
  assert.equal(current.blockedReason, "il manque une charnière");
  assert.match(meta.to(OWNER).at(-1), /^Tâche n° 1 bloquée par Karim : il manque une charnière/);

  // « terminée » alone proves nothing.
  await from(KARIM, { type: "text", text: { body: "tâche 1 terminée" } }, "wamid.k3");
  assert.equal((await task()).status, "bloquee");
  assert.match(meta.to(KARIM).at(-1), /dites ce qui a été fait/);

  await from(KARIM, { type: "image", image: { id: "media-photo-1", mime_type: "image/jpeg", caption: "tâche 1 terminée" } }, "wamid.k4");
  current = await task();
  assert.equal(current.status, "terminee");
  assert.equal(current.proofs.length, 1);
  assert.equal(current.proofs[0].file.mimeType, "image/jpeg");
  assert.match(meta.to(KARIM).at(-1), /notée terminée, avec la pièce jointe/);
  assert.match(meta.to(OWNER).at(-1), /^Tâche n° 1 terminée par Karim .*Une pièce jointe à voir dans le cockpit/);
  const photo = await inject({ method: "GET", url: `/api/improvement/anomalies/1/proofs/${current.proofs[0].file.id}` });
  assert.equal(photo.statusCode, 200);
  assert.deepEqual(photo.rawPayload, PHOTO);
  assert.equal((await inject({ method: "GET", url: "/api/improvement/anomalies/1/proofs/00000000-0000-0000-0000-000000000000.jpg" })).statusCode, 404);

  await from(OWNER, { type: "text", text: { body: "Clôture tâche 1" } }, "wamid.o1");
  current = await task();
  assert.equal(current.status, "verifiee");
  const journal = (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === 1).journal.map((entry) => entry.text);
  assert.ok(journal.includes("Message lu (la lecture n'est pas une preuve d'exécution)."), journal.join(" | "));
  assert.ok(journal.includes("Tâche bloquée : il manque une charnière."));
});

test("a task an agent gives waits in the validation centre, leaves when validated, and is given to nobody when refused", async (t) => {
  // The agent's tool: in an answer, the message waits for validation.
  const clock = () => NOW;
  const improvement = createMemoryImprovementBook({ clock });
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  const reported = await improvement.report({ fact: "Livraison 165 à confirmer", agent: "production", severity: "moyenne", by: "direction" });
  const outcome = { messages: [] };
  const given = await assignTask({ anomalie: String(reported.number), agent: "production", personne: "Karim", telephone: "06 70 00 00 11", echeance: "20/12/2026", gravite: "", consigne: "" }, { books: { improvement, team }, outcome }, "direction");
  assert.equal(given.ok, true);
  assert.match(given.prevenu, /attend dans le centre de validation/);
  assert.equal((await improvement.state()).anomalies[0].task.status, "a_valider");
  assert.equal(outcome.messages.length, 1);
  assert.equal(outcome.messages[0].task, reported.number);
  assert.equal(outcome.messages[0].kind, "tache_equipe");

  // In the cockpit: the answer's message is kept with its task, validated, sent.
  const drafted = outcome.messages.map((draft) => ({ ...draft, task: 1 }));
  const { inject, meta, improvementBook, task } = await setUp(t, { drafted });
  await improvementBook.report({ fact: "Livraison 165 à confirmer", agent: "production", severity: "moyenne", by: "direction" });
  await improvementBook.report({ fact: "Facture 170 à relancer", agent: "finance", severity: "moyenne", by: "direction" });
  await improvementBook.assign(1, { agent: "production", person: "Karim", phone: KARIM, dueDate: "20/12/2026", validated: false });
  assert.equal((await task()).status, "a_valider");
  const chat = (await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Confie la livraison 165 à Karim" } })).json();
  const number = chat.messages[0].number;
  assert.equal(meta.to(KARIM).length, 0, "nothing leaves before the validation");
  const validated = await inject({ method: "POST", url: `/api/whatsapp/drafts/${number}/send`, payload: {} });
  assert.equal(validated.statusCode, 201, validated.body);
  const sent = await task();
  assert.equal(sent.status, "envoyee");
  assert.equal(sent.messageId, "wamid.out.1");
  assert.equal(meta.to(KARIM).length, 1);

  // Another attribution, refused in the centre: the anomaly is given to
  // nobody, and nothing left.
  await improvementBook.assign(2, { agent: "finance", person: "Karim", phone: KARIM, dueDate: "21/12/2026", validated: false });
  drafted.splice(0, drafted.length, { ...drafted[0], message: "Bonjour Karim, la direction vous confie la tâche n° 2.", task: 2 });
  const refusedNumber = (await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Confie la facture 170 à Karim" } })).json().messages[0].number;
  assert.notEqual(refusedNumber, number, "a second task to the same person is a second message");
  const refused = await inject({ method: "PUT", url: `/api/whatsapp/drafts/${refusedNumber}`, payload: { action: "refuser", reason: "Nadia s'en occupe" } });
  assert.equal(refused.statusCode, 200, refused.body);
  const anomaly = (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === 2);
  assert.equal(anomaly.task, undefined);
  assert.equal(anomaly.journal.at(-1).text, "Attribution refusée : Nadia s'en occupe.");
  assert.equal(meta.to(KARIM).length, 1);
});
