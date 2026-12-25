import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createLinkedTasks, describeAnomaly } from "../src/agent/company-tools.js";
import { createMemoryImprovementBook } from "../src/agent/improvement-book.js";
import { pilotIndicators } from "../src/agent/pilot-indicators.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// An instruction with several actions (cahier des charges WhatsApp, section
// 3): « demande à la production où en est la commande 165, vérifie le
// règlement avec la comptabilité et informe le client après ma validation ».
// One task per action; the client's message waits for both answers, is
// written from them only, and leaves after the direction validates it.
// Invented people, numbers and client.

const NOW = new Date("2026-12-18T10:00:00.000Z");
const clock = () => NOW;
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01"
});
const ATELIER = "212670000021";
const COMPTA = "212670000022";
const CLIENT = "212600000031";
const INSTRUCTION = "Demande à la production où en est la commande 165, vérifie le règlement avec la comptabilité et informe le client après ma validation.";

const TASKS = Object.freeze([
  { etiquette: "T1", agent: "production", destinataire: "equipe", personne: "Samir", telephone: "06 70 00 00 21", demande: "Dire où en est la commande 165 et sa date de livraison", depend_de: [], echeance: "19/12/2026", priorite: "moyenne" },
  { etiquette: "T2", agent: "finance", destinataire: "equipe", personne: "Nadia", telephone: "06 70 00 00 22", demande: "Vérifier le règlement de la commande 165", depend_de: [], echeance: "19/12/2026", priorite: "moyenne" },
  { etiquette: "T3", agent: "commercial", destinataire: "client", personne: "Client Exemple", telephone: "06 00 00 00 31", demande: "Informer le client de l'avancement de la commande 165", depend_de: ["T1", "T2"], echeance: "20/12/2026", priorite: "moyenne" }
]);

function books() {
  const improvement = createMemoryImprovementBook({ clock });
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  return { improvement, team };
}

test("the book keeps an instruction's tasks linked, and frees a task once every task it waits for is finished, with their answers", async () => {
  const { improvement } = books();
  const t1 = await improvement.createTask({ fact: "Dire où en est la commande 165", agent: "production", person: "Samir", phone: ATELIER, dueDate: "19/12/2026", group: { id: "", instruction: INSTRUCTION } });
  const t2 = await improvement.createTask({ fact: "Vérifier le règlement de la commande 165", agent: "finance", person: "Nadia", phone: COMPTA, dueDate: "19/12/2026", group: { id: "1", instruction: INSTRUCTION } });
  const t3 = await improvement.createTask({ fact: "Informer le client", agent: "commercial", person: "Client Exemple", phone: CLIENT, dueDate: "20/12/2026", group: { id: "1", instruction: INSTRUCTION }, dependsOn: [1, 2], client: true });
  assert.deepEqual([t1.task.status, t2.task.status, t3.task.status], ["a_envoyer", "a_envoyer", "a_valider"]);
  assert.deepEqual(t3.task.waitingFor, [1, 2]);
  assert.equal(t3.source, "instruction");
  await assert.rejects(improvement.createTask({ fact: "X", agent: "commercial", dueDate: "20/12/2026", dependsOn: [9] }), (error) => error.code === "IMPROVEMENT_TASK_DEPENDENCY_UNKNOWN");

  await improvement.updateTask(1, "terminee", { note: "Commande 165 en finition, livraison le 22/12", by: "Samir" });
  assert.deepEqual(await improvement.releaseLinked(1), [], "still waiting for the payment");
  assert.deepEqual((await improvement.state()).anomalies[2].task.waitingFor, [2]);
  assert.deepEqual(await improvement.releaseLinked(3), [], "a task not finished frees nothing");

  await improvement.updateTask(2, "terminee", { note: "Acompte de 40 % reçu, solde à la livraison", by: "Nadia" });
  const [ready] = await improvement.releaseLinked(2);
  assert.equal(ready.number, 3);
  assert.deepEqual(ready.answers.map((answer) => [answer.number, answer.result]), [[1, "Commande 165 en finition, livraison le 22/12"], [2, "Acompte de 40 % reçu, solde à la livraison"]]);
  assert.match(ready.journal.at(-1).text, /tâche peut être préparée/);
  assert.deepEqual(describeAnomaly(ready).tache.depend_de, [1, 2]);
  assert.equal(describeAnomaly(ready).instruction, INSTRUCTION);

  // No anomaly behind them: the pilot's figures leave them out; refused, a task is gone.
  const figures = pilotIndicators({ anomalies: (await improvement.state()).anomalies, from: "2026-12-01", to: "2026-12-31", today: NOW });
  assert.equal(figures.anomalies.detected, 0);
  const refused = await improvement.refuseTask(3, { reason: "je l'appelle moi-même", by: "direction" });
  assert.equal(refused.task, undefined);
  assert.equal(refused.status, "levee");
});

test("the Director's tool cuts an instruction into linked tasks: those waiting for nothing go to validation, the client's message waits for the answers", async () => {
  const { improvement, team } = books();
  const outcome = { messages: [] };
  const made = await createLinkedTasks({ instruction: INSTRUCTION, commande: "165", taches: TASKS }, { books: { improvement, team }, outcome }, "direction");
  assert.equal(made.ok, true);
  assert.deepEqual(made.taches.map((entry) => [entry.etiquette, entry.numero]), [["T1", 1], ["T2", 2], ["T3", 3]]);
  assert.match(made.taches[2].etat, /attend les tâches n° 1, 2/);
  assert.match(made.taches[0].etat, /centre de validation/);
  assert.deepEqual(outcome.messages.map((draft) => [draft.task, draft.phone, draft.kind]), [[1, ATELIER, "tache_equipe"], [2, COMPTA, "tache_equipe"]], "nothing is written to the client yet");
  const { anomalies } = await improvement.state();
  assert.deepEqual(anomalies.map((anomaly) => anomaly.task.status), ["a_valider", "a_valider", "a_valider"]);
  assert.deepEqual(anomalies.map((anomaly) => anomaly.group.id), ["1", "1", "1"], "one instruction, one group");
  assert.deepEqual(anomalies.map((anomaly) => anomaly.orderNumber), ["165", "165", "165"]);

  const ahead = await createLinkedTasks({ instruction: "x", commande: "", taches: [{ ...TASKS[2], depend_de: ["T2"] }, TASKS[1]] }, { books: { improvement, team }, outcome }, "direction");
  assert.match(ahead.erreur, /doit venir avant elle/);
  const alone = await createLinkedTasks({ instruction: "x", commande: "", taches: [{ ...TASKS[2], etiquette: "T1", depend_de: [] }] }, { books: { improvement, team }, outcome }, "direction");
  assert.match(alone.erreur, /preparer_message_whatsapp/);
  const twice = await createLinkedTasks({ instruction: "x", commande: "", taches: [TASKS[0], TASKS[0]] }, { books: { improvement, team }, outcome }, "direction");
  assert.match(twice.erreur, /sa propre étiquette/);
  assert.equal((await improvement.state()).anomalies.length, 3, "a refused cut creates nothing");
});

function fakeMeta() {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    sent.push({ to: body.to, text: body.text?.body ?? "" });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${sent.length}` }] }) };
  };
  return { sent, to: (number) => sent.filter((entry) => entry.to === number).map((entry) => entry.text), fetchImpl };
}

function signed(value) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value }] }] });
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}

// The client's message is written by a stand-in agent; rewrite changes what it writes.
async function cockpit(t, { write: given = null } = {}) {
  let write = given ?? ((mission) => ({ answer: "Message préparé.", messages: [{ agent: "commercial", recipient: "Client Exemple", phone: CLIENT, kind: "autre", message: `Bonjour, votre commande 165 est en finition, livraison le 22/12. (${mission.length})` }] }));
  const rewrite = (next) => {
    write = next;
  };
  const { improvement, team } = books();
  const meta = fakeMeta();
  const missions = [];
  const { app, inject } = await buildAuthenticatedApi({
    repository: new InMemoryRepository(),
    clock,
    improvementBook: improvement,
    teamBook: team,
    directorAgent: {
      isConfigured: () => true,
      chat: async () => {
        const outcome = { messages: [] };
        await createLinkedTasks({ instruction: INSTRUCTION, commande: "165", taches: TASKS }, { books: { improvement, team }, outcome }, "direction");
        return { conversationId: "c1", reply: "Trois tâches liées.", messages: outcome.messages, documents: [], agentRuns: [] };
      },
      runMission: async (agentId, mission, options) => {
        missions.push({ agentId, mission, options });
        return write(mission);
      }
    },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  const from = async (number, body, id) => {
    const { payload, headers } = signed({ contacts: [{ wa_id: number, profile: { name: "" } }], messages: [{ from: number, id, timestamp: "1766052000", type: "text", text: { body } }] });
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers });
    await app.whatsApp.idle();
    await app.linkedTasksIdle();
  };
  const finish = async (number, note) => {
    const done = await inject({ method: "POST", url: `/api/improvement/anomalies/${number}/task`, payload: { action: "terminee", note } });
    await app.linkedTasksIdle();
    return done;
  };
  const drafts = async () => (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json();
  const tasks = async () => (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.sort((a, b) => a.number - b.number);
  return { app, inject, meta, missions, from, finish, drafts, tasks, rewrite };
}

test("from the instruction to the client: the team's messages are validated, their answers come back, the client's message is written from them and leaves after validation", async (t) => {
  const { inject, meta, missions, from, finish, drafts, tasks } = await cockpit(t);
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  assert.deepEqual((await drafts()).waiting.map((draft) => draft.task).sort(), [1, 2]);
  assert.equal(meta.sent.length, 0, "nothing leaves before validation");

  for (const number of [1, 2]) {
    assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${number}/send`, payload: {} })).statusCode, 201);
  }
  assert.equal(meta.to(ATELIER).length, 1);
  assert.equal(meta.to(COMPTA).length, 1);

  await from(ATELIER, "tâche 1 terminée : commande 165 en finition, livraison le 22/12", "wamid.a1");
  let listed = await tasks();
  assert.equal(listed[0].task.status, "terminee");
  assert.deepEqual(listed[2].task.waitingFor, [2]);
  assert.equal(missions.length, 0, "the client's message waits for the payment's answer");

  await finish(2, "Acompte de 40 % reçu, solde à la livraison");
  assert.equal(missions.length, 1);
  assert.equal(missions[0].agentId, "commercial");
  assert.match(missions[0].mission, /commande 165 en finition, livraison le 22\/12/);
  assert.match(missions[0].mission, /Acompte de 40 % reçu/);
  assert.match(missions[0].mission, /ne prépare aucun message/);
  assert.equal(missions[0].options.withMessages, true);

  const client = (await drafts()).waiting.find((draft) => draft.task === 3);
  assert.ok(client, "the client's message waits in the validation centre");
  assert.equal(client.phone, CLIENT);
  assert.equal(client.objective, INSTRUCTION);
  assert.equal(meta.to(CLIENT).length, 0, "not sent before the direction validates it");
  listed = await tasks();
  assert.match(listed[2].journal.at(-1).text, /message au client rédigé avec leurs réponses/);

  assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${client.number}/send`, payload: {} })).statusCode, 201);
  assert.equal(meta.to(CLIENT).length, 1);
  listed = await tasks();
  assert.equal(listed[2].task.status, "terminee", "informing the client is done once the message left");
});

test("a client message waiting for answers is not written when its agent finds the answers short or contradictory", async (t) => {
  const { inject, missions, finish, drafts, tasks, rewrite } = await cockpit(t, { write: () => ({ answer: "Les réponses se contredisent : livraison le 22/12 mais solde non réglé avant la livraison.", messages: [] }) });
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  for (const number of [1, 2]) {
    await inject({ method: "POST", url: `/api/whatsapp/drafts/${number}/send`, payload: {} });
  }
  await finish(1, "Commande 165 en finition, livraison le 22/12");
  await finish(2, "Solde non réglé, livraison bloquée");
  assert.equal(missions.length, 1);
  assert.equal((await drafts()).waiting.some((draft) => draft.task === 3), false, "nothing written to the client");
  const [, , third] = await tasks();
  assert.match(third.journal.at(-1).text, /le message au client n'est pas rédigé : Les réponses se contredisent/);
  assert.equal(third.task.status, "a_valider");
  assert.equal(third.task.prepared, false);
  assert.equal((await inject({ method: "POST", url: "/api/improvement/anomalies/1/prepare", payload: {} })).statusCode, 409, "only a linked task waiting for nothing");

  // The direction cleared it up; prepared again, the message waits for validation.
  rewrite(() => ({ answer: "Préparé.", messages: [{ agent: "commercial", recipient: "Client Exemple", phone: CLIENT, kind: "autre", message: "Bonjour, votre commande 165 sera livrée le 22/12." }] }));
  const again = await inject({ method: "POST", url: "/api/improvement/anomalies/3/prepare", payload: {} });
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().prepared, true);
  assert.equal(missions.length, 2);
  assert.equal((await drafts()).waiting.find((draft) => draft.task === 3).message, "Bonjour, votre commande 165 sera livrée le 22/12.");
});

test("a team task waiting for another gets its message, with the answer, once the other is finished", async (t) => {
  const { improvement } = books();
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  const meta = fakeMeta();
  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), clock, improvementBook: improvement, teamBook: team, directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "", messages: [], documents: [], agentRuns: [] }) }, whatsAppConfig: loadWhatsAppCloudConfig(ENV), whatsAppStore: createMemoryWhatsAppInbox({ clock }), whatsAppFetch: meta.fetchImpl, whatsAppTranscriber: null });
  t.after(() => app.close());
  await improvement.createTask({ fact: "Mesurer la cuisine du client", agent: "production", person: "Samir", phone: "", dueDate: "19/12/2026" });
  await improvement.createTask({ fact: "Commander le plan de travail", agent: "production", person: "Nadia", phone: COMPTA, dueDate: "21/12/2026", dependsOn: [1], validated: false });
  await inject({ method: "POST", url: "/api/improvement/anomalies/1/task", payload: { action: "terminee", note: "Plan de travail de 3,20 m sur 0,65 m" } });
  await app.linkedTasksIdle();
  const { waiting } = (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json();
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0].task, 2);
  assert.match(waiting[0].message, /Ce qu'on sait déjà : tâche n° 1 \(Mesurer la cuisine du client\) : Plan de travail de 3,20 m sur 0,65 m/);
  assert.match(waiting[0].message, /priorité moyenne/);
  assert.equal(meta.to(COMPTA).length, 0, "not before validation");
});

test("a task reopened then finished again answers with its new words only, and the direction is told on WhatsApp what was not written", async (t) => {
  const { inject, meta, missions, finish, drafts, rewrite } = await cockpit(t, { write: () => ({ answer: "Les réponses se contredisent.", messages: [] }) });
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  for (const number of [1, 2]) {
    await inject({ method: "POST", url: `/api/whatsapp/drafts/${number}/send`, payload: {} });
  }
  await finish(1, "Commande 165 en fabrication");
  await finish(2, "Acompte reçu");
  assert.ok(meta.sent.some((entry) => /^Tâche n° 3 : le message au client n'est pas rédigé : Les réponses se contredisent\. La tâche attend votre décision/.test(entry.text)));

  rewrite(() => ({ answer: "Préparé.", messages: [{ agent: "commercial", recipient: "Client Exemple", phone: CLIENT, kind: "autre", message: "Bonjour, la fabrication commencera après l'acompte." }] }));
  const reopened = await inject({ method: "POST", url: "/api/improvement/anomalies/1/closure", payload: { decision: "rouvrir", note: "réponse à corriger" } });
  assert.equal(reopened.statusCode, 200);
  await finish(1, "Fabrication pas commencée");
  const { mission } = missions.at(-1);
  assert.match(mission, /Fabrication pas commencée/);
  assert.doesNotMatch(mission, /en fabrication/, "the replaced answer is gone");
  assert.match(mission, /Réponse corrigée par l'équipe : tâche n° 1\./);
  assert.ok((await drafts()).waiting.some((draft) => draft.task === 3));
});

test("the day's summary tells the direction's own tasks apart from the anomalies", async (t) => {
  const { app, inject, meta } = await cockpit(t);
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  const open = (await inject({ method: "GET", url: "/api/improvement" })).json().anomalies.filter((entry) => entry.source === "instruction");
  await app.whatsApp.anomalySummary({ open, severe: [], unassigned: [], late: [], blocked: [], toConfirm: [] }, NOW);
  assert.match(meta.sent.at(-1).text, /: 0 ouverte\(s\)\. Tâches de vos instructions en cours : 3\./);
});
