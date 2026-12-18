import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { createMemoryAgentConfig } from "../src/agent/agent-config.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { createMessageDrafts } from "../src/agent/message-drafts.js";
import { createTotpSecret, currentStep, totpCode } from "../src/security/two-factor.js";
import { loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The validation centre (cahier des charges WhatsApp, section 7): each message
// an agent prepared waits for a person's « Valider », « Modifier »,
// « Refuser » or « Reporter », and leaves once. Invented clients and numbers.

const NOW = new Date("2026-12-18T10:00:00.000Z");
const clock = () => NOW;
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01=direction"
});
const OWNER = "212661000001";
const RELANCE = Object.freeze({ agent: "commercial", recipient: "Client Exemple", phone: "212600000009", kind: "relance_devis", message: "Bonjour Madame, votre devis 172 vous attend." });
const SAV = Object.freeze({ agent: "after_sales", recipient: "Atelier Exemple", phone: "212600000010", kind: "sav", message: "Bonjour, le technicien passe demain à 10 h." });

function fakeMeta() {
  const texts = [];
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    texts.push({ to: body.to, text: body.text?.body ?? "" });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: `wamid.out.${texts.length}` }] }) };
  };
  return { texts, fetchImpl, to: (number) => texts.filter((entry) => entry.to === number).map((entry) => entry.text) };
}

function signed(body) {
  const raw = JSON.stringify(body);
  return { payload: raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", ENV.WHATSAPP_APP_SECRET).update(raw).digest("hex")}` } };
}

function inbound(text, id) {
  return { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { contacts: [{ wa_id: OWNER, profile: { name: "" } }], messages: [{ from: OWNER, id, timestamp: "1766052000", type: "text", text: { body: text } }] } }] }] };
}

async function centre(t, { drafts = [RELANCE], whatsApp = true, role } = {}) {
  const repository = new InMemoryRepository();
  const secret = createTotpSecret();
  await repository.upsertUser({ id: "direction", name: "La direction", role: "leader", status: "active" });
  await repository.setUserPassword("direction", "hash");
  await repository.updateTwoFactor("direction", { secret, enabledAt: NOW.toISOString() });
  const meta = fakeMeta();
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const options = {
    repository,
    clock,
    agentConfigStore,
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Messages préparés.", messages: drafts, documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(whatsApp ? ENV : {}),
    whatsAppFetch: meta.fetchImpl,
    whatsAppTranscriber: null
  };
  const { app, inject } = await buildAuthenticatedApi(options);
  t.after(() => app.close());
  const other = role ? await buildAuthenticatedApi({ ...options, role, userId: "autre" }) : null;
  if (other) {
    t.after(() => other.app.close());
  }
  const list = async () => JSON.parse((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).body);
  const ask = async (message) => JSON.parse((await inject({ method: "POST", url: "/api/agent/chat", payload: { message } })).body);
  return { app, inject, other, meta, agentConfigStore, list, ask, code: () => totpCode(secret, currentStep(NOW)) };
}

test("the book keeps one waiting message per recipient and purpose, its changes, and gives each message once", async () => {
  let now = NOW;
  const drafts = createMessageDrafts({ clock: () => now });
  const [first] = await drafts.record([RELANCE], { objective: "Relancer les devis", by: "La direction" });
  const [again] = await drafts.record([{ ...RELANCE, message: "Bonjour Madame, petit rappel pour le devis 172." }]);
  assert.equal(again.number, first.number, "the newer text replaces the older");
  assert.equal((await drafts.list()).waiting.length, 1);

  const edited = await drafts.edit(first.number, { message: "Bonjour Madame, le devis 172 reste valable jusqu'au 31/12.", phone: "06 00 00 00 11" }, { by: "La direction" });
  assert.equal(edited.phone, "212600000011");
  assert.equal(edited.original, "Bonjour Madame, petit rappel pour le devis 172.");
  assert.deepEqual(edited.history.at(-1), { at: NOW.toISOString(), action: "modifie", by: "La direction", detail: "texte et numéro" });
  await assert.rejects(drafts.edit(first.number, { phone: "12" }), /ne se lit pas/);

  await drafts.postpone(first.number, { until: "2026-12-19T09:00:00.000Z" });
  assert.equal((await drafts.get(first.number)).status, "reporte");
  await assert.rejects(drafts.postpone(first.number, { until: "2026-12-01T09:00:00.000Z" }), /date à venir/);
  now = new Date("2026-12-19T09:30:00.000Z");
  assert.equal((await drafts.get(first.number)).status, "a_valider", "back on its day");

  await drafts.claim(first.number);
  await assert.rejects(drafts.claim(first.number), (error) => error.code === "DRAFT_DECIDED");
  await drafts.settle(first.number, { status: "echec", error: "Meta indisponible" });
  assert.equal((await drafts.get(first.number)).lastError, "Meta indisponible", "a failed send waits again");
  await drafts.claim(first.number);
  await drafts.settle(first.number, { status: "envoye", via: "numéro de l'entreprise" });
  const { waiting, settled } = await drafts.list();
  assert.deepEqual([waiting.length, settled[0].status], [0, "envoye"]);
  await assert.rejects(drafts.refuse(first.number), (error) => error.code === "DRAFT_DECIDED");
});

test("a message an agent prepares in the cockpit waits in the centre with what it is for, and leaves once, as validated", async (t) => {
  const { inject, meta, list, ask } = await centre(t, { drafts: [RELANCE, SAV] });
  const answer = await ask("Relance Client Exemple et préviens Atelier Exemple du passage du technicien");
  assert.deepEqual(answer.messages.map((draft) => draft.number), [1, 2], "the chat's cards carry their number");
  const { waiting, configured } = await list();
  assert.equal(configured, true);
  assert.deepEqual(waiting.map((draft) => [draft.number, draft.priority]), [[2, "haute"], [1, "normale"]], "the client waiting on the after-sales service first");
  assert.equal(waiting[1].objective, "Relance Client Exemple et préviens Atelier Exemple du passage du technicien");
  assert.equal(meta.texts.length, 0, "nothing left before a decision");

  const edited = await inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: { message: "Bonjour Madame, votre devis 172 reste valable jusqu'au 31/12." } });
  assert.equal(edited.statusCode, 201);
  assert.deepEqual(meta.to("212600000009"), ["Bonjour Madame, votre devis 172 reste valable jusqu'au 31/12."], "the text as modified leaves");
  const twice = await inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: {} });
  assert.equal(twice.statusCode, 409);
  assert.equal(meta.to("212600000009").length, 1, "once");

  const refused = await inject({ method: "PUT", url: "/api/whatsapp/drafts/2", payload: { action: "refuser", reason: "déjà appelé" } });
  assert.equal(JSON.parse(refused.body).draft.status, "refuse");
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/drafts/2/send", payload: {} })).statusCode, 409);
  assert.equal(meta.to("212600000010").length, 0, "a refused message never leaves");
  assert.deepEqual((await list()).settled.map((draft) => [draft.number, draft.status]), [[1, "envoye"], [2, "refuse"]]);
});

test("several messages are validated at once, each as if alone, and the rights are read again before each one leaves", async (t) => {
  const { inject, meta, ask, agentConfigStore } = await centre(t, { drafts: [RELANCE, SAV] });
  await ask("Prépare les deux messages");
  await agentConfigStore.save("after_sales", { forbiddenTools: ["preparer_message_whatsapp"] });

  const group = await inject({ method: "POST", url: "/api/whatsapp/drafts/send", payload: { numbers: [1, 2] } });
  const { results } = JSON.parse(group.body);
  assert.deepEqual(results.map((result) => [result.number, result.ok]), [[1, true], [2, false]]);
  assert.match(results[1].error, /n'a plus le droit de préparer des messages/);
  assert.deepEqual(meta.texts.map((entry) => entry.to), ["212600000009"], "the message of an agent no longer allowed stays");
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/drafts/send", payload: { numbers: [] } })).statusCode, 400);
});

test("a person without the right to send sees the messages but validates none", async (t) => {
  const { other, meta, ask } = await centre(t, { role: "viewer" });
  await ask("Relance Client Exemple");
  assert.equal((await other.inject({ method: "GET", url: "/api/whatsapp/drafts" })).statusCode, 200);
  assert.equal((await other.inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: {} })).statusCode, 403);
  assert.equal((await other.inject({ method: "PUT", url: "/api/whatsapp/drafts/1", payload: { action: "refuser" } })).statusCode, 403);
  assert.equal(meta.texts.length, 0);
});

test("without the company's number, « Valider » opens WhatsApp with the text as validated, and the group waits for the number", async (t) => {
  const { inject, ask } = await centre(t, { whatsApp: false });
  await ask("Relance Client Exemple");
  const opened = JSON.parse((await inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: {} })).body);
  assert.equal(opened.draft.status, "ouvert");
  assert.equal(opened.link, `https://wa.me/212600000009?text=${encodeURIComponent(RELANCE.message)}`);
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/drafts/send", payload: { numbers: [1] } })).statusCode, 503);
});

test("a message prepared on WhatsApp waits in the cockpit too: validated on one side, it does not leave again from the other", async (t) => {
  const { app, inject, meta, list, code } = await centre(t);
  const post = async (text, id) => {
    await app.inject({ method: "POST", url: "/webhooks/whatsapp", ...signed(inbound(text, id)) });
    await app.whatsApp.idle();
  };
  await post("Relance Client Exemple pour son devis", "wamid.in.1");
  const [kept] = (await list()).waiting;
  assert.deepEqual([kept.origin, kept.objective], ["whatsapp", "Relance Client Exemple pour son devis"]);

  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/drafts/1/send", payload: {} })).statusCode, 201);
  await post(`envoie ${code()}`, "wamid.in.2");
  assert.equal(meta.to("212600000009").length, 1, "sent once");
  assert.match(meta.to(OWNER).at(-1), /Message pour Client Exemple non envoyé : Le message n° 1 est déjà envoyé\./);

  // Dropped on WhatsApp: refused in the cockpit as well.
  await post("Relance encore Client Exemple", "wamid.in.3");
  await post("annule", "wamid.in.4");
  const refused = (await list()).settled.find((draft) => draft.number === 2);
  assert.deepEqual([refused.status, refused.reason], ["refuse", "annulé sur WhatsApp"]);
});

// The agents' held actions and the repository's validations take the same four
// buttons: « Modifier » keeps each value's kind and the agent's first values,
// « Reporter » takes it out of the count until its day, and the agent's rights
// are read again before it runs.
test("an agent's held action is modified, put off, and does not run once its tool is taken from the agent", async (t) => {
  const repository = new InMemoryRepository();
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const ran = [];
  const { app, inject } = await buildAuthenticatedApi({
    repository,
    clock,
    agentConfigStore,
    directorAgent: { isConfigured: () => true, runHeldAction: async (action) => (ran.push(action.args), { ok: true }) }
  });
  t.after(() => app.close());
  await agentConfigStore.holdAction("purchasing", { tool: "creer_commande_fournisseur", args: { fournisseur: "Fournisseur Exemple", quantite: 12, urgent: false, lignes: [{ article: "chêne" }] }, mission: "Commander le bois de la commande 165" });
  await agentConfigStore.holdAction("commercial", { tool: "envoyer_devis", args: { devis: "172" } });

  const edit = await inject({ method: "PUT", url: "/api/agents/held/1", payload: { action: "modifier", args: { quantite: "14,5", urgent: "true", fournisseur: "Fournisseur Exemple", lignes: "écrasé ?", inconnu: "non" } } });
  assert.equal(edit.statusCode, 200);
  const edited = JSON.parse(edit.body).action;
  assert.deepEqual(edited.args, { fournisseur: "Fournisseur Exemple", quantite: 14.5, urgent: true, lignes: [{ article: "chêne" }] });
  assert.equal(edited.original.quantite, 12);
  assert.equal(edited.edited, true);
  assert.equal((await inject({ method: "PUT", url: "/api/agents/held/1", payload: { action: "modifier", args: { quantite: "beaucoup" } } })).statusCode, 400);

  assert.equal((await inject({ method: "PUT", url: "/api/agents/held/2", payload: { action: "reporter", until: "2026-12-17T09:00:00.000Z" } })).statusCode, 400);
  assert.equal((await inject({ method: "PUT", url: "/api/agents/held/2", payload: { action: "reporter", until: "2026-12-19T09:00:00.000Z" } })).statusCode, 200);
  const held = JSON.parse((await inject({ method: "GET", url: "/api/agents/held" })).body).held;
  assert.deepEqual(held.map((entry) => [entry.number, entry.postponed]), [[2, true], [1, false]]);

  await agentConfigStore.save("purchasing", { forbiddenTools: ["creer_commande_fournisseur"] });
  const refused = await inject({ method: "POST", url: "/api/agents/held/1/decision", payload: { decision: "valider" } });
  assert.equal(refused.statusCode, 409);
  assert.match(JSON.parse(refused.body).error, /retiré à l'agent/);
  assert.equal(ran.length, 0);
  assert.equal((await agentConfigStore.heldAction(1)).status, "en_attente");

  await agentConfigStore.save("purchasing", { forbiddenTools: [] });
  const validated = await inject({ method: "POST", url: "/api/agents/held/1/decision", payload: { decision: "valider" } });
  assert.equal(JSON.parse(validated.body).action.status, "executee");
  assert.deepEqual(ran, [{ fournisseur: "Fournisseur Exemple", quantite: 14.5, urgent: true, lignes: [{ article: "chêne" }] }]);
  assert.equal((await inject({ method: "PUT", url: "/api/agents/held/1", payload: { action: "modifier", args: { quantite: "1" } } })).statusCode, 409);
});

test("a document's validation is put off until its day, then counts again, and stays to decide", async (t) => {
  let now = NOW;
  const repository = new InMemoryRepository();
  const { app, inject } = await buildAuthenticatedApi({ repository, clock: () => now });
  t.after(() => app.close());
  const approval = await repository.createApproval({ requestingAgent: "commercial", requestedAction: "Envoyer le devis 172", reason: "Remise de 10 %", affectedResource: "devis 172", risk: "medium" });
  const pending = async () => JSON.parse((await inject({ method: "GET", url: "/api/approvals" })).body).approvals;

  assert.equal((await inject({ method: "POST", url: `/api/approvals/${approval.id}/decision`, payload: { decision: "reporter", until: "2027-06-01T09:00:00.000Z" } })).statusCode, 400);
  assert.equal((await inject({ method: "POST", url: `/api/approvals/${approval.id}/decision`, payload: { decision: "valider" } })).statusCode, 400);
  const later = await inject({ method: "POST", url: `/api/approvals/${approval.id}/decision`, payload: { decision: "reporter", until: "2026-12-19T08:00:00.000Z" } });
  assert.equal(later.statusCode, 200);
  assert.equal((await pending())[0].postponedUntil, "2026-12-19T08:00:00.000Z");
  assert.equal((await repository.getApproval(approval.id)).status, "pending");

  now = new Date("2026-12-19T08:30:00.000Z");
  assert.equal((await pending())[0].postponedUntil, undefined);

  await inject({ method: "POST", url: `/api/approvals/${approval.id}/reject`, payload: { decisionReason: "À modifier : la remise est de 5 %." } });
  assert.equal((await inject({ method: "POST", url: `/api/approvals/${approval.id}/decision`, payload: { decision: "reporter", until: "2026-12-20T08:00:00.000Z" } })).statusCode, 409);
});
