import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createLinkedTasks, listAnomalies } from "../src/agent/company-tools.js";
import { composeDayBrief } from "../src/agent/day-brief.js";
import { createMemoryImprovementBook, instructionGroups, linkedTroubles } from "../src/agent/improvement-book.js";
import { createMemoryTeamBook } from "../src/agent/team-book.js";
import { createMemoryWhatsAppInbox } from "../src/agent/whatsapp-inbox.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The agents' coordination when a task waited for goes wrong (cahier des
// charges WhatsApp, P1 « coordination des agents », sections 3 and 9): the
// commande 165 instruction gives T1 (the workshop), T2 (the accounts) and T3
// (the client's message, waiting for both). A T1 or T2 blocked, refused or
// late holds T3 back: the direction is told once, and chooses to wait, to go
// on without it, or to cancel. A T1 reopened takes back what was prepared
// with its old answer. Invented people, numbers and client.

const NOW = new Date("2026-12-18T10:00:00.000Z");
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

// A book holding the commande 165 instruction, its clock movable; its tasks
// sent at once, or waiting for validation as when an agent prepared them.
async function instruction({ validated = true } = {}) {
  let now = NOW;
  const clock = () => now;
  const improvement = createMemoryImprovementBook({ clock });
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  await createLinkedTasks({ instruction: INSTRUCTION, commande: "165", taches: TASKS }, { books: { improvement, team }, ...(validated ? {} : { outcome: { messages: [] } }) }, "direction");
  const anomalies = async () => (await improvement.state()).anomalies;
  return { improvement, team, anomalies, at: (iso) => { now = new Date(iso); }, clock };
}

test("a task waiting for one blocked, late, refused or itself held back knows which and why; the direction's « attendre » stops the alert until another cause comes", async () => {
  const { improvement, anomalies, at } = await instruction();
  assert.deepEqual(linkedTroubles(await anomalies(), 3, NOW), [], "both tasks follow their course");

  await improvement.updateTask(1, "bloquee", { note: "machine de finition en panne", by: "Samir" });
  let [trouble] = linkedTroubles(await anomalies(), 3, NOW);
  assert.deepEqual([trouble.number, trouble.trouble, trouble.reason], [1, "bloquee", "bloquée : machine de finition en panne"]);

  const late = new Date("2026-12-21T10:00:00.000Z");
  assert.deepEqual(linkedTroubles(await anomalies(), 3, late).map((entry) => [entry.number, entry.trouble]), [[1, "bloquee"], [2, "en_retard"]]);
  assert.match(linkedTroubles(await anomalies(), 3, late)[1].reason, /en retard, échéance le 19\/12\/2026/);

  // Waiting is the direction's choice: the alert goes, the history says it.
  const waited = await improvement.decideLinked(3, "attendre", { by: "Direction" });
  assert.equal(waited.ready, false);
  assert.match(waited.anomaly.journal.at(-1).text, /La direction attend : n° 1 bloquée : machine de finition en panne/);
  assert.deepEqual(linkedTroubles(await anomalies(), 3, NOW), []);
  assert.equal(linkedTroubles(await anomalies(), 3, NOW, { all: true })[0].acknowledged, true);
  // A new cause comes back: the payment's task went late.
  at("2026-12-21T10:00:00.000Z");
  [trouble] = linkedTroubles(await anomalies(), 3, new Date("2026-12-21T10:00:00.000Z"));
  assert.deepEqual([trouble.number, trouble.trouble], [2, "en_retard"]);

  // Refused, and held back through another task.
  const { improvement: other, anomalies: otherAnomalies } = await instruction({ validated: false });
  await other.refuseTask(1, { reason: "je vais voir l'atelier moi-même", by: "Direction" });
  [trouble] = linkedTroubles(await otherAnomalies(), 3, NOW);
  assert.deepEqual([trouble.number, trouble.trouble, trouble.reason], [1, "refusee", "refusée : je vais voir l'atelier moi-même"]);
  await other.createTask({ fact: "Livrer la commande 165", agent: "production", dueDate: "22/12/2026", group: { id: "1", instruction: INSTRUCTION }, dependsOn: [3] });
  [trouble] = linkedTroubles(await otherAnomalies(), 4, NOW);
  assert.deepEqual([trouble.number, trouble.trouble], [3, "en_suspens"]);
  assert.match(trouble.reason, /elle attend la tâche n° 1, refusée/);
});

test("the direction goes on without the task in trouble — the client's message is written from the answers it has — or cancels; a client's message never goes without one answer", async () => {
  const { improvement, anomalies } = await instruction();
  await assert.rejects(improvement.decideLinked(3, "sans"), (error) => error.code === "IMPROVEMENT_LINKED_NO_TROUBLE");
  await assert.rejects(improvement.decideLinked(1, "attendre"), (error) => error.code === "IMPROVEMENT_LINKED_NOT_WAITING");
  await assert.rejects(improvement.decideLinked(3, "oublier"), (error) => error.code === "IMPROVEMENT_LINKED_CHOICE_UNKNOWN");

  await improvement.updateTask(1, "bloquee", { note: "machine en panne", by: "Samir" });
  await improvement.updateTask(2, "bloquee", { note: "relevé bancaire pas arrivé", by: "Nadia" });
  await assert.rejects(improvement.decideLinked(3, "sans"), (error) => error.code === "IMPROVEMENT_LINKED_CLIENT_NEEDS_ANSWER");

  await improvement.updateTask(2, "en_cours", { by: "Nadia" });
  await improvement.updateTask(2, "terminee", { note: "Acompte de 40 % reçu", by: "Nadia" });
  await improvement.releaseLinked(2);
  const { anomaly, ready } = await improvement.decideLinked(3, "sans", { by: "Direction", note: "le client attend" });
  assert.equal(ready, true);
  assert.deepEqual(anomaly.answers.map((answer) => [answer.number, answer.result]), [[2, "Acompte de 40 % reçu"]]);
  assert.deepEqual(anomaly.without.map((entry) => entry.number), [1]);
  assert.deepEqual(anomaly.task.waitingFor, []);
  assert.match(anomaly.journal.at(-1).text, /Préparée sans la tâche n° 1 bloquée : machine en panne \(le client attend\)/);
  // Finished later, the task done without changes nothing for it.
  await improvement.updateTask(1, "en_cours", { by: "Samir" });
  await improvement.updateTask(1, "terminee", { note: "livraison le 22/12", by: "Samir" });
  assert.deepEqual(await improvement.releaseLinked(1), []);

  const { improvement: second, anomalies: secondAnomalies } = await instruction({ validated: false });
  await second.refuseTask(2, { reason: "déjà vérifié", by: "Direction" });
  const cancelled = await second.decideLinked(3, "annuler", { by: "Direction" });
  assert.equal(cancelled.anomaly.task, undefined);
  assert.equal(cancelled.anomaly.status, "levee");
  assert.match(cancelled.anomaly.journal.at(-1).text, /Tâche annulée par la direction, les tâches attendues n'ayant pas abouti : n° 2 refusée : déjà vérifié/);
  const [group] = instructionGroups(await secondAnomalies(), NOW);
  assert.deepEqual(group.tasks.map((task) => [task.label, task.status]), [["T1", "a_valider"], ["T2", "annulee"], ["T3", "annulee"]]);
  assert.equal(anomalies.length, 0, "the book of the first instruction is apart");
});

test("an instruction reads as one block, T1 to T3, with what holds a task back; Le Gérant's tool and the day's brief give it", async () => {
  const { improvement, team, anomalies } = await instruction();
  await improvement.updateTask(1, "bloquee", { note: "machine en panne", by: "Samir" });
  const [group] = instructionGroups(await anomalies(), NOW);
  assert.equal(group.instruction, INSTRUCTION);
  assert.equal(group.orderNumber, "165");
  assert.equal(group.open, true);
  assert.deepEqual(group.held, [3]);
  assert.deepEqual(group.tasks.map((task) => [task.label, task.number, task.status, task.waitingFor.join(",")]), [["T1", 1, "bloquee", ""], ["T2", 2, "a_envoyer", ""], ["T3", 3, "a_valider", "T1,T2"]]);
  assert.deepEqual(group.tasks[2].troubles.map((entry) => [entry.label, entry.reason]), [["T1", "bloquée : machine en panne"]]);

  const listed = await listAnomalies({ statut: "ouvertes" }, { books: { improvement, team } });
  const [told] = listed.instructions;
  assert.equal(told.bc, "165");
  assert.deepEqual(told.taches[2].attend, ["T1", "T2"]);
  assert.equal(told.taches[2].retenue_par[0], "T1 bloquée : machine en panne", "and T2 once its deadline passed, read on the real day");
  assert.match(told.taches[2].decision, /attendre, préparer sans elle ou annuler/);
  assert.match(told.taches[2].pour, /message au client/);

  const brief = composeDayBrief({ anomalies: await anomalies() }, { today: NOW });
  const decision = brief.decisions.find((entry) => entry.id === "lien:3");
  assert.ok(decision, "the held task is a decision of the day");
  assert.match(decision.title, /Tâche n°\u00a03 retenue : elle attend la tâche n°\u00a01, bloquée : machine en panne/);
  assert.equal(decision.tone, "danger", "a client waits behind it");
  assert.equal(decision.view, "improvement");
  assert.ok(brief.priorities.some((entry) => entry.id === "p:liens"));
  await improvement.decideLinked(3, "attendre", { by: "Direction" });
  const after = composeDayBrief({ anomalies: await anomalies() }, { today: NOW });
  assert.equal(after.decisions.some((entry) => entry.id === "lien:3"), false, "waiting was decided: no more alert");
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

// The cockpit with the instruction given, its first two messages sent.
async function cockpit(t) {
  const clock = () => NOW;
  const improvement = createMemoryImprovementBook({ clock });
  const team = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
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
        return { answer: "Préparé.", messages: [{ agent: "commercial", recipient: "Client Exemple", phone: CLIENT, kind: "autre", message: `Bonjour, message n° ${missions.length} sur votre commande 165.` }] };
      }
    },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  });
  t.after(() => app.close());
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  const drafts = async () => (await inject({ method: "GET", url: "/api/whatsapp/drafts" })).json();
  const move = async (number, action, note = "") => {
    const done = await inject({ method: "POST", url: `/api/improvement/anomalies/${number}/task`, payload: { action, note } });
    await app.linkedTasksIdle();
    return done;
  };
  const feed = async () => (await team.activity({ limit: 100 })).map((entry) => entry.text);
  const improvementView = async () => (await inject({ method: "GET", url: "/api/improvement" })).json();
  return { app, inject, meta, missions, drafts, move, feed, improvementView, improvement };
}

test("in the cockpit: a task blocked is told once on the team feed, the register shows what holds the client's message back, and the direction goes on without it", async (t) => {
  const { app, inject, meta, missions, drafts, move, feed, improvementView } = await cockpit(t);
  for (const number of [1, 2]) {
    assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${number}/send`, payload: {} })).statusCode, 201);
  }
  assert.equal((await move(1, "bloquee", "machine de finition en panne")).statusCode, 200);
  const told = (await feed()).filter((line) => /Tâche n° 3 \(message au client\) : elle attend la tâche n° 1, bloquée : machine de finition en panne/.test(line));
  assert.equal(told.length, 1);
  await app.checkLinkedTasks();
  await app.sweepTasks();
  assert.equal((await feed()).filter((line) => /elle attend la tâche n° 1, bloquée/.test(line)).length, 1, "told once");

  let view = await improvementView();
  const third = view.anomalies.find((anomaly) => anomaly.number === 3);
  assert.deepEqual(third.task.troubles.map((entry) => [entry.number, entry.trouble]), [[1, "bloquee"]]);
  assert.deepEqual(view.groups[0].held, [3]);
  assert.deepEqual(view.groups[0].tasks.map((task) => task.label), ["T1", "T2", "T3"]);

  assert.equal((await inject({ method: "POST", url: "/api/improvement/anomalies/3/linked", payload: { choice: "plus tard" } })).statusCode, 400);
  // Without the workshop's task: it still waits for the payment's answer.
  const without = await inject({ method: "POST", url: "/api/improvement/anomalies/3/linked", payload: { choice: "sans" } });
  assert.equal(without.statusCode, 200);
  assert.deepEqual([without.json().ready, without.json().prepared], [false, false]);
  assert.match(without.json().note, /elle attend encore les tâches n° 2/);
  assert.equal(missions.length, 0);

  await move(2, "terminee", "Acompte de 40 % reçu, solde à la livraison");
  assert.equal(missions.length, 1);
  assert.match(missions[0].mission, /Acompte de 40 % reçu/);
  assert.match(missions[0].mission, /sans la tâche n° 1 \(Dire où en est la commande 165 et sa date de livraison\), qui n'a pas abouti : n'écris rien de ce qu'elle devait vérifier/);
  assert.ok((await drafts()).waiting.some((draft) => draft.task === 3), "the client's message waits for validation");
  assert.equal(meta.to(CLIENT).length, 0, "nothing to the client before validation");
  view = await improvementView();
  assert.match(view.anomalies.find((anomaly) => anomaly.number === 3).journal.at(-1).text, /tâche n° 2 terminée, sans la tâche n° 1 \(choix de la direction\) : message au client rédigé/);
  assert.deepEqual(view.groups[0].tasks[2].dropped, ["T1"]);
});

test("in the cockpit: a task refused holds the next one back until the direction cancels it; a task reopened takes back the client's message prepared with its old answer", async (t) => {
  const { inject, meta, missions, drafts, move, feed, improvementView } = await cockpit(t);
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: {} })).statusCode, 201);
  const refused = await inject({ method: "PUT", url: "/api/whatsapp/drafts/2", payload: { action: "refuser", reason: "je l'appelle moi-même" } });
  assert.equal(refused.statusCode, 200, refused.body);
  assert.ok((await feed()).some((line) => /Tâche n° 3 \(message au client\) : elle attend la tâche n° 2, refusée : je l'appelle moi-même/.test(line)));
  const cancelled = await inject({ method: "POST", url: "/api/improvement/anomalies/3/linked", payload: { choice: "annuler" } });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.json().status, "annulee");
  let view = await improvementView();
  assert.deepEqual(view.groups[0].tasks.map((task) => task.status), ["envoyee", "annulee", "annulee"]);
  assert.equal(view.groups[0].open, true, "T1 still runs");
  assert.equal((await inject({ method: "POST", url: "/api/improvement/anomalies/3/linked", payload: { choice: "annuler" } })).statusCode, 400);

  // A second instruction: both answered, the client's message prepared, then
  // the payment's task reopened.
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: INSTRUCTION } });
  const sent = (await drafts()).waiting.filter((draft) => draft.task > 3).sort((a, b) => a.task - b.task);
  const [workshop, payment] = sent.map((draft) => draft.task);
  const client = (await improvementView()).anomalies.find((anomaly) => anomaly.task?.dependsOn?.includes(payment)).number;
  for (const draft of sent) {
    assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} })).statusCode, 201);
  }
  await move(workshop, "terminee", "Commande 165 en finition, livraison le 22/12");
  await move(payment, "terminee", "Acompte de 40 % reçu");
  assert.equal(missions.length, 1);
  assert.ok((await drafts()).waiting.find((draft) => draft.task === client));
  assert.equal((await inject({ method: "POST", url: `/api/improvement/anomalies/${payment}/closure`, payload: { decision: "rouvrir", note: "l'acompte n'est pas sur le relevé" } })).statusCode, 200);
  assert.equal((await drafts()).waiting.find((draft) => draft.task === client), undefined, "the message written with the old answer left « Validations »");
  view = await improvementView();
  const held = view.anomalies.find((anomaly) => anomaly.number === client);
  assert.ok(held.task, "the task is not refused: it waits again");
  assert.deepEqual(held.task.waitingFor, [payment]);
  assert.match(held.journal.at(-1).text, new RegExp(`tâche n° ${payment} est rouverte : ce qui avait été préparé avec son ancienne réponse est retiré`));

  await move(payment, "terminee", "Acompte de 40 % reçu le 19/12, vu sur le relevé");
  assert.equal(missions.length, 2, "prepared again with the new answer");
  assert.match(missions[1].mission, /vu sur le relevé/);
  const again = (await drafts()).waiting.find((draft) => draft.task === client);
  assert.equal((await inject({ method: "POST", url: `/api/whatsapp/drafts/${again.number}/send`, payload: {} })).statusCode, 201);
  assert.equal(meta.to(CLIENT).length, 1);

  // Reopened after the client's message left: the direction is told to check it.
  assert.equal((await inject({ method: "POST", url: `/api/improvement/anomalies/${workshop}/closure`, payload: { decision: "rouvrir", note: "la livraison glisse" } })).statusCode, 200);
  assert.ok((await feed()).some((line) => line === `Tâche n° ${workshop} rouverte : la tâche n° ${client}, le message au client, est déjà partie avec son ancienne réponse. À vérifier.`));
  assert.equal(meta.to(CLIENT).length, 1, "nothing more leaves on its own");
});
