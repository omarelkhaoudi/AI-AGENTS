import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMemoryImprovementBook } from "../src/agent/improvement-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";
import { readClientReply, readingActions } from "../src/agent/reply-reading.js";
import { taskIntent } from "../src/agent/languages.js";

// The analysis of answers (cahier des charges WhatsApp, P1): a team member's
// free answer goes to their task when the cockpit is sure which one; a
// client's message is read — agreement, refusal, payment announced… — and
// only proposed, to confirm. Invented people and numbers.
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


test("a client's message is read in French, Darija and Arabic, a negation counts, and nothing is read without words", () => {
  const read = (text) => readClientReply(text)?.intent ?? null;
  assert.equal(read("Bonjour, d'accord pour le devis 172, vous pouvez commencer"), "accord");
  assert.equal(read("pas d'accord, c'est trop cher"), "refus");
  assert.equal(read("J'ai fait le virement ce matin"), "paiement");
  assert.equal(read("On réfléchit, je vous rappelle la semaine prochaine"), "delai");
  assert.equal(read("La porte est arrivée rayée"), "reclamation");
  assert.equal(read("Quand est-ce que vous livrez ?"), "question");
  assert.equal(read("wakha, sift lflous"), "paiement");
  assert.equal(read("ma bghitch, ghali bzaf"), "refus");
  assert.equal(read("pas de problème, c'est bon"), "accord");
  assert.equal(read("بلا مشكل، واخا"), "accord");
  assert.equal(read("واش وجد؟"), "question");
  assert.equal(read("Bonjour"), null);
  assert.equal(read(""), null);
  const both = readClientReply("ok mais quand livrez-vous ?");
  assert.equal(both.intent, "accord");
  assert.deepEqual(both.also, ["question"]);
  assert.equal(both.toConfirm, true);
  // What may be done is offered by the document: nothing for a question.
  assert.deepEqual(readingActions(readClientReply("d'accord"), { type: "quote", number: "172" }).map((action) => action.id), ["bon_de_commande"]);
  assert.deepEqual(readingActions(readClientReply("d'accord"), null), []);
  assert.deepEqual(readingActions(readClientReply("j'ai fait le virement"), null).map((action) => action.id), ["verifier_caisse"]);
});

test("a team member's free words say a status, a negation or a question says none", () => {
  assert.deepEqual(taskIntent("c'est fini, livraison le 22/12"), { action: "terminee", note: "livraison le 22/12" });
  assert.deepEqual(taskIntent("bloqué : la pièce n'est pas arrivée"), { action: "bloquee", note: "la pièce n'est pas arrivée" });
  assert.deepEqual(taskIntent("je m'en occupe"), { action: "acceptee", note: "" });
  assert.equal(taskIntent("pas encore fini"), null);
  assert.equal(taskIntent("mazal ma kmeltch"), null);
  assert.equal(taskIntent("c'est quelle couleur ?"), null);
});

test("a free answer goes to the person's only task, to the task answered with « Répondre », or asks which one", async (t) => {
  const { inject, meta, improvementBook, from, task } = await setUp(t);
  await improvementBook.report({ fact: "Porte de l'armoire 165 mal réglée", agent: "after_sales", severity: "haute", by: "direction" });
  await inject({ method: "POST", url: "/api/improvement/anomalies/1/assign", payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "20/12/2026", instruction: "Passer régler la porte" } });

  // One task: « je m'en occupe » moves it; a question goes to the direction.
  await from(KARIM, { type: "text", text: { body: "Je m'en occupe" } }, "wamid.k1");
  assert.equal((await task(1)).status, "acceptee");
  await from(KARIM, { type: "text", text: { body: "La charnière, je prends laquelle ?" } }, "wamid.k2");
  assert.equal((await task(1)).status, "acceptee");
  assert.match(meta.to(KARIM).at(-1), /question sur la tâche n° 1 est transmise/);
  assert.match(meta.to(OWNER).at(-1), /^Karim pose une question sur la tâche n° 1/);
  const journal = (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.find((entry) => entry.number === 1).journal.map((entry) => entry.text);
  assert.ok(journal.some((line) => /^Question de Karim par WhatsApp/.test(line)), journal.join(" | "));
  // « fini » alone proves nothing: it asks what was done.
  await from(KARIM, { type: "text", text: { body: "c'est fini" } }, "wamid.k3");
  assert.equal((await task(1)).status, "acceptee");
  assert.match(meta.to(KARIM).at(-1), /dites ce qui a été fait/);

  // Words about another document are a report: the task does not move.
  await from(KARIM, { type: "text", text: { body: "commande 165 terminée : posée chez le client" } }, "wamid.k3b");
  assert.equal((await task(1)).status, "acceptee");

  // Two tasks: a status word without a number asks which; nothing moves.
  const n = (await improvementBook.report({ fact: "Tiroir du meuble 170 qui frotte", agent: "after_sales", severity: "moyenne", by: "direction" })).number;
  await inject({ method: "POST", url: `/api/improvement/anomalies/${n}/assign`, payload: { agent: "after_sales", person: "Karim", phone: "06 70 00 00 11", dueDate: "21/12/2026", instruction: "Raboter le tiroir" } });
  const second = (await task(n)).messageId;
  await from(KARIM, { type: "text", text: { body: "c'est bloqué : pas de rabot" } }, "wamid.k4");
  assert.match(meta.to(KARIM).at(-1), new RegExp(`^C'est pour quelle tâche : n° 1 \\(Porte.* ou n° ${n} \\(Tiroir`, "m"));
  assert.equal((await task(1)).status, "acceptee");
  assert.notEqual((await task(n)).status, "bloquee");
  // Answered with « Répondre » on the second task's message: it is that one.
  await from(KARIM, { type: "text", text: { body: "c'est bloqué : pas de rabot" }, context: { id: second } }, "wamid.k5");
  assert.equal((await task(n)).status, "bloquee");
  assert.equal((await task(n)).blockedReason, "pas de rabot");
  assert.equal((await task(1)).status, "acceptee");
});

test("a client's message is read in the WhatsApp view and, when it calls for a decision, in the day's brief", async (t) => {
  const { inject, from } = await setUp(t);
  await from("212600000077", { type: "text", text: { body: "Bonjour, j'ai fait le virement hier" } }, "wamid.c1");
  const view = (await inject({ method: "GET", url: "/api/whatsapp" })).json();
  const message = view.messages.find((entry) => entry.metaId === "wamid.c1" || entry.text === "Bonjour, j'ai fait le virement hier");
  assert.equal(message.reading.intent, "paiement");
  assert.equal(message.reading.toConfirm, true);
  assert.deepEqual(message.reading.actions.map((action) => action.id), ["verifier_caisse"]);
  const brief = (await inject({ method: "GET", url: "/api/director/brief" })).json();
  const text = JSON.stringify(brief);
  assert.match(text, /paiement annoncé, à confirmer/);
  assert.match(text, /rien n'est enregistré/);
  // A question waits like any message, without a decision line.
  await from("212600000078", { type: "text", text: { body: "Vous ouvrez samedi ?" } }, "wamid.c2");
  const again = JSON.stringify((await inject({ method: "GET", url: "/api/director/brief" })).json());
  assert.doesNotMatch(again, /question, à confirmer/);
});
