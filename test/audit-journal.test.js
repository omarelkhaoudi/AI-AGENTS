import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { neverSent, retryingFetch } from "../src/integrations/retry.js";
import { createWhatsAppCloudClient, loadWhatsAppCloudConfig } from "../src/integrations/whatsapp-cloud.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The journal (cahier des charges WhatsApp, section 11) and failures without
// duplicates (section 16): each message sent, failed or refused is written
// with the instruction, the message prepared and the one sent, the person it
// goes to, the permission used, who validated it and the result; the
// direction exports it with the filters it sees; a message whose send was
// cut on the way is never sent again on its own. Invented clients and numbers.

const NOW = new Date("2026-12-20T10:00:00.000Z");
const clock = () => NOW;
const ENV = Object.freeze({
  WHATSAPP_ACCESS_TOKEN: "test-access",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_VERIFY_TOKEN: "test-verify",
  WHATSAPP_APP_SECRET: "test-secret",
  WHATSAPP_OWNER_NUMBERS: "06 61 00 00 01=direction"
});
const RELANCE = Object.freeze({ agent: "commercial", recipient: "Client Exemple", phone: "212600000009", kind: "relance_devis", message: "Bonjour Madame, votre devis 172 vous attend." });
const SAV = Object.freeze({ agent: "after_sales", recipient: "=Atelier Exemple", phone: "212600000010", kind: "sav", message: "Bonjour, le technicien passe demain à 10 h." });
const cut = (code) => Object.assign(new TypeError("fetch failed"), { cause: code ? { code } : undefined });

test("a message is tried again only when it surely did not reach Meta", async () => {
  const sleep = async () => {};
  const once = () => true;
  let calls = 0;
  const reset = retryingFetch(async () => { calls += 1; throw cut("ECONNRESET"); }, { delays: [1, 1], sleep, once });
  await assert.rejects(reset("https://graph.example/1/messages", { method: "POST" }));
  assert.equal(calls, 1, "cut on the way: it may have left, never sent again");
  calls = 0;
  const refused = retryingFetch(async () => { calls += 1; throw cut("ECONNREFUSED"); }, { delays: [1, 1], sleep, once });
  await assert.rejects(refused("https://graph.example/1/messages", { method: "POST" }));
  assert.equal(calls, 3, "the connection never opened: tried again");
  calls = 0;
  const gateway = retryingFetch(async () => { calls += 1; return { status: 504 }; }, { delays: [1, 1], sleep, once });
  assert.equal((await gateway("u", { method: "POST" })).status, 504);
  assert.equal(calls, 1, "a gateway timeout may have passed the message on");
  calls = 0;
  const busy = retryingFetch(async () => { calls += 1; return { status: calls < 3 ? 429 : 200 }; }, { delays: [1, 1], sleep, once });
  assert.equal((await busy("u", { method: "POST" })).status, 200);
  assert.equal(calls, 3, "« too many requests »: nothing was taken, tried again");
  calls = 0;
  const reading = retryingFetch(async () => { calls += 1; throw cut("ECONNRESET"); }, { delays: [1, 1], sleep });
  await assert.rejects(reading("u"));
  assert.equal(calls, 3, "a read is tried again as before");
  assert.equal(neverSent(cut("ENOTFOUND")), true);
  assert.equal(neverSent(new Error("no code")), false);
});

test("the WhatsApp client says when a message may have left", async () => {
  const config = loadWhatsAppCloudConfig(ENV);
  const throwing = (error) => createWhatsAppCloudClient({ config, fetchImpl: async () => { throw error; } });
  await assert.rejects(throwing(cut("ECONNRESET")).sendText("0600000009", "Bonjour"), (error) => error.code === "WHATSAPP_SEND_UNSURE" && /peut-être parti/.test(error.message));
  await assert.rejects(throwing(cut("ECONNREFUSED")).sendText("0600000009", "Bonjour"), (error) => error.code === "WHATSAPP_UNREACHABLE");
  const gateway = createWhatsAppCloudClient({ config, fetchImpl: async () => ({ ok: false, status: 504, json: async () => ({}) }) });
  await assert.rejects(gateway.sendText("0600000009", "Bonjour"), (error) => error.code === "WHATSAPP_SEND_UNSURE");
  const refusal = createWhatsAppCloudClient({ config, fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131026 } }) }) });
  await assert.rejects(refusal.sendText("0600000009", "Bonjour"), (error) => error.code === "WHATSAPP_RECIPIENT_REFUSED");
});

async function cockpit(t, { meta, role } = {}) {
  const repository = new InMemoryRepository();
  const options = {
    repository,
    clock,
    directorAgent: { isConfigured: () => true, chat: async () => ({ conversationId: "c1", reply: "Messages préparés.", messages: [RELANCE, SAV], documents: [], agentRuns: [] }) },
    whatsAppConfig: loadWhatsAppCloudConfig(ENV),
    whatsAppFetch: meta,
    whatsAppTranscriber: null
  };
  const { app, inject } = await buildAuthenticatedApi(options);
  t.after(() => app.close());
  const other = role ? await buildAuthenticatedApi({ ...options, role, userId: "autre" }) : null;
  if (other) {
    t.after(() => other.app.close());
  }
  const journal = async (query = "") => JSON.parse((await inject({ method: "GET", url: `/api/audit${query}` })).body);
  return { app, inject, other, journal };
}

test("each message sent, cut on the way or refused enters the journal with what was asked, prepared, sent, allowed and decided", async (t) => {
  let answer = { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.out.1" }] }) };
  let cutNext = false;
  const { inject, journal } = await cockpit(t, { meta: async () => {
    if (cutNext) {
      throw cut("ECONNRESET");
    }
    return answer;
  } });
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Relance le devis 172 et préviens l'atelier pour le SAV" } });
  const { waiting } = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).body);
  const relance = waiting.find((draft) => draft.kind === "relance_devis");
  const sav = waiting.find((draft) => draft.kind === "sav");

  // Modified then validated: both texts are kept.
  const sent = await inject({ method: "POST", url: `/api/whatsapp/drafts/${relance.number}/send`, payload: { message: "Bonjour Madame, votre devis 172 est prêt, je reste disponible." } });
  assert.equal(sent.statusCode, 201);
  const [event] = (await journal("?type=message_sent")).events;
  assert.equal(event.label, "Message envoyé");
  assert.equal(event.resource, `message ${relance.number}`);
  assert.deepEqual(
    [event.metadata.instruction, event.metadata.prepared, event.metadata.sent, event.metadata.edited, event.metadata.recipient, event.metadata.phone, event.metadata.agent, event.metadata.result, event.metadata.metaId],
    ["Relance le devis 172 et préviens l'atelier pour le SAV", RELANCE.message, "Bonjour Madame, votre devis 172 est prêt, je reste disponible.", true, "Client Exemple", "212600000009", "commercial", "envoye", "wamid.out.1"]
  );
  assert.match(event.metadata.permission, /^Compte du cockpit/, "the permission used is said (and not masked as a secret)");
  assert.ok(event.metadata.validator);
  assert.equal(event.metadata.changes.length, 1);

  // Cut on the way: written « incertain », the draft says it may have left,
  // and nothing was sent a second time.
  cutNext = true;
  const unsure = await inject({ method: "POST", url: `/api/whatsapp/drafts/${sav.number}/send`, payload: {} });
  assert.equal(unsure.statusCode, 502);
  assert.match(JSON.parse(unsure.body).error, /peut-être parti/);
  const again = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).body).waiting.find((draft) => draft.number === sav.number);
  assert.equal(again.unsure, true);
  const [failed] = (await journal("?type=message_send_failed")).events;
  assert.deepEqual([failed.metadata.result, failed.label], ["incertain", "Message non parti"]);

  // Refused: its reason, and no message sent.
  cutNext = false;
  await inject({ method: "PUT", url: `/api/whatsapp/drafts/${sav.number}`, payload: { action: "refuser", reason: "Le client a déjà été appelé" } });
  const [refused] = (await journal("?type=message_refused")).events;
  assert.deepEqual([refused.metadata.reason, refused.metadata.sent, refused.metadata.result], ["Le client a déjà été appelé", null, "refuse"]);

  // A message written in the cockpit is in the journal too.
  answer = { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.out.2" }] }) };
  assert.equal((await inject({ method: "POST", url: "/api/whatsapp/send", payload: { to: "0600000011", message: "Votre commande part demain.", recipient: "Client Deux", kind: "reponse" } })).statusCode, 201);
  const written = (await journal("?type=message_sent")).events.find((entry) => entry.metadata.sent === "Votre commande part demain.");
  assert.deepEqual([written.metadata.origin, written.metadata.result, written.metadata.metaId], ["cockpit (écrit par une personne)", "envoye", "wamid.out.2"]);
  assert.match(written.metadata.permission, /^Compte du cockpit/);
});

test("the direction exports the journal it filters; each line is fingerprinted to the one before; the export is journaled; nobody else exports it", async (t) => {
  const { inject, other, journal } = await cockpit(t, { meta: async () => ({ ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.out.1" }] }) }), role: "operator" });
  await inject({ method: "POST", url: "/api/agent/chat", payload: { message: "Prépare les messages" } });
  const { waiting } = JSON.parse((await inject({ method: "GET", url: "/api/whatsapp/drafts" })).body);
  for (const draft of waiting) {
    await inject({ method: "POST", url: `/api/whatsapp/drafts/${draft.number}/send`, payload: {} });
  }
  await inject({ method: "POST", url: "/api/whatsapp/lines", payload: { id: "9876543210", label: "Atelier" } });
  assert.equal((await journal("?type=whatsapp_line_changed")).events[0]?.metadata.label, "Atelier", "a number changed is journaled");

  assert.equal((await other.inject({ method: "GET", url: "/api/audit/export" })).statusCode, 403);
  const exported = await inject({ method: "GET", url: "/api/audit/export?type=message_sent" });
  assert.equal(exported.statusCode, 200);
  assert.match(exported.headers["content-type"], /^text\/csv/);
  assert.match(exported.headers["content-disposition"], /attachment; filename="journal-debut\.csv"/);
  const lines = exported.body.replace(/^﻿/, "").trim().split("\r\n");
  assert.match(lines[0], /^Date et heure;Événement;Initiateur;Agent;Objet;Instruction;Message préparé;Message envoyé;Destinataire;Autorisation utilisée;Validateur;Résultat;Erreur;Modifications;Détail;Empreinte$/);
  assert.equal(lines.length, 3, "the two messages sent, oldest first");
  assert.ok(lines.some((line) => line.includes("'=Atelier Exemple +212600000010")), "a cell that starts like a formula is written as text");
  // The chain: from the days asked, each line's fingerprint
  // covers the line and the fingerprint before.
  let chain = createHash("sha256").update("journal||").digest("hex");
  for (const line of lines.slice(1)) {
    const values = line.slice(0, line.lastIndexOf(";"));
    chain = createHash("sha256").update(`${chain}|${values}`).digest("hex");
    assert.equal(line.slice(line.lastIndexOf(";") + 1), chain);
  }
  assert.equal(exported.headers["x-audit-fingerprint"], chain);
  const [record] = (await journal("?type=audit_exported")).events;
  assert.deepEqual([record.metadata.rows, record.metadata.fingerprint, record.metadata.type], [2, chain, "message_sent"]);
  assert.equal((await inject({ method: "GET", url: "/api/audit/export?from=20-12-2026" })).statusCode, 400);
});

test("no route of the cockpit changes or removes a line of the journal", async () => {
  const { readFile } = await import("node:fs/promises");
  const server = await readFile(new URL("../src/api/server.js", import.meta.url), "utf8");
  assert.doesNotMatch(server, /(update|delete|remove|purge)AuditEvent/i);
  assert.doesNotMatch(server, /auditEvent\.(update|delete)/);
});
